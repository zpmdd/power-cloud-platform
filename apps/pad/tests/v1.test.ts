/// <reference types="node" />
import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { expect, it, vi } from 'vitest'
import { openAccount } from '../src/account'
import {
  confirmedExecution,
  initialValues,
  productionDetail,
  productionList,
  submission,
  submitExecution,
  taskKey,
} from '../src/production'
import { lastPhotos, readOriginal } from '../src/production-photos'
import { filterTasks } from '../src/TaskList'
import {
  AccessDenied,
  demoClient,
  loadBoard,
  type Station,
  submitTask,
  type Task,
  taskClient,
  UnsupportedPhotos,
} from '../src/tasks'
import { colorBlocks, jpeg, png } from './photo-samples'

// 每个服务在本次测试容器内分配独立库。虚构身份和巡检记录只走标准输入。
const serve = `
import json, sys, threading
sys.path.insert(0, "../../services/api")
from server import create_server
from identity import create_account
from database import session
from testkit import fresh

profiles = json.loads(sys.stdin.readline())
db = fresh()
accounts = fresh() if profiles else None
for profile in profiles:
    create_account(accounts, **profile)
with create_server(db, accounts_path=accounts) as service:
    threading.Thread(target=service.serve_forever, daemon=True).start()
    print(service.server_port, flush=True)
    for line in sys.stdin:
        patch = json.loads(line)
        key = (patch["stationId"], patch["id"])
        with session(db, "business" if profiles else "demo", write=True) as conn:
            raw, = conn.execute("SELECT data FROM tasks WHERE station=? AND id=?", key).fetchone()
            task = json.loads(raw)
            if "value" in patch:
                task[patch["field"]] = patch["value"]
            else:
                task.pop(patch["field"], None)
            if patch["legacy"]:
                del task["inspectionSnapshot"]
                conn.execute("DELETE FROM task_item_snapshots WHERE station=? AND task=?", key)
            conn.execute("UPDATE tasks SET data=? WHERE station=? AND id=?", (json.dumps(task), *key))
        print("ok", flush=True)
`

type SetTaskField = <K extends 'history' | 'inspectionItems'>(
  task: Task,
  field: K,
  value: Task[K] | null | undefined,
  legacy?: boolean,
) => Promise<void>

async function withService(profiles: object[], run: (host: string, setTaskField: SetTaskField) => Promise<void>) {
  if (!process.env.POWER_TEST_MYSQL_PORT || !process.env.POWER_TEST_MYSQL_PASSWORD) {
    throw new Error('请通过 scripts/database/isolated.py 在隔离容器内运行 PAD 测试。')
  }
  const child = spawn('python3', ['-B', '-c', serve])
  const output = createInterface({ input: child.stdout })
  const lines = output[Symbol.asyncIterator]()
  const stopped = once(child, 'exit')
  child.stderr.resume()
  async function send(message: object) {
    child.stdin.write(JSON.stringify(message) + '\n')
    const line = await lines.next()
    if (line.done) throw new Error('临时 API 已退出，请检查测试容器及服务依赖。')
    return line.value
  }
  const setTaskField: SetTaskField = async (task, field, value, legacy = false) => {
    // 收到确认时事务已提交，后续 HTTP 查询才能看到本轮虚构记录。
    expect(await send({ stationId: task.stationId, id: task.id, field, value, legacy })).toBe('ok')
  }
  try {
    const port = await send(profiles)
    expect(port).toMatch(/^\d+$/)
    await run(`http://127.0.0.1:${port}`, setTaskField)
  } finally {
    vi.unstubAllGlobals()
    output.close()
    child.kill()
    await stopped
  }
}

it('账号现场端与后台独立登录，巡检提交、照片回看和注销均走本人账号', async () => {
  const profiles = ['operator', 'reviewer'].map(role => ({
    username: randomUUID(),
    password: randomUUID(),
    role,
    stations: ['S1'],
  }))
  await withService(profiles, async host => {
    const base = `${host}/api`
    vi.stubEnv('VITE_IDENTITY_MODE', 'local')
    vi.stubEnv('VITE_API_BASE', base)
    const http = globalThis.fetch
    const origin = 'http://127.0.0.1:3101'
    const [operator, reviewer] = profiles
    const ended = vi.fn()
    try {
      const preflight = await http(`${base}/login`, { method: 'OPTIONS', headers: { Origin: origin } })
      expect(preflight.status).toBe(204)
      expect(preflight.headers.get('Access-Control-Allow-Origin')).toBe(origin)
      const response = await http(`${base}/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: operator.username, password: operator.password }),
      })
      const admin = await response.json()
      const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${admin.token}` }
      const tasks = `${base}/stations/S1/tasks`
      const assigned = await http(tasks, { method: 'POST', headers, body: JSON.stringify({ planId: 'S1-P1' }) })
      expect(assigned.status).toBe(200)
      vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
        const request = new Headers(init.headers)
        expect(request.has('X-Demo-Role')).toBe(false)
        expect(request.has('Authorization')).toBe(!url.endsWith('/login'))
        expect(init.redirect).toBe('error')
        expect(init.credentials).toBe('omit')
        request.set('Origin', origin)
        return http(url, { ...init, headers: request })
      })
      await expect(openAccount(reviewer.username, reviewer.password, ended)).rejects.toBeInstanceOf(AccessDenied)
      const operatorPad = await openAccount(operator.username, operator.password, ended)
      try {
        expect(operatorPad.actorId).toBe(admin.actorId)
        const inspection = await operatorPad.client.loadBoard()
        expect(await operatorPad.client.loadStation()).toEqual({ id: 'S1', name: inspection.station })
        const [task] = inspection.tasks
        expect(task.id).toEqual((await assigned.json()).id)
        const submitted = await operatorPad.client.submitTask(task, '本机虚构填报', [], [png])
        expect(submitted.status).toBe('submitted')
        const [photo] = submitted.photos ?? []
        expect((await operatorPad.client.readPhoto(submitted, photo)).size).toBe(photo.size)
        expect(await operatorPad.logout()).toBe(true)
        await expect(operatorPad.client.loadStation()).rejects.toThrow()
        await expect(operatorPad.client.loadBoard()).rejects.toThrow()
        const board = await http(tasks, { headers })
        expect((await board.json())[0].result).toBe('本机虚构填报')
        expect(ended).not.toHaveBeenCalled()
      } finally {
        await operatorPad.logout()
      }
    } finally {
      vi.unstubAllEnvs()
    }
  })
})

it('v1 实际服务支持 PAD 来源、旧任务派发、填报、退回重填和归档', async () => {
  await withService([], async host => {
    const http = globalThis.fetch
    const origin = 'http://127.0.0.1:5180'
    const tasks = `${host}/api/stations/S1/tasks`
    for (const from of [origin, 'http://localhost:5180']) {
      const preflight = await http(tasks, {
        method: 'OPTIONS',
        headers: {
          Origin: from,
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'Content-Type, X-Demo-Role',
        },
      })
      expect(preflight.status).toBe(204)
      expect(preflight.headers.get('Access-Control-Allow-Origin')).toBe(from)
    }
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      expect(new URL(url).origin).toBe('http://127.0.0.1:8100')
      expect(init.headers).toMatchObject({ 'X-Demo-Role': 'operator' })
      const response = await http(host + new URL(url).pathname, {
        ...init,
        headers: { ...init.headers, Origin: origin },
      })
      expect(response.headers.get('Access-Control-Allow-Origin')).toBe(origin)
      return response
    })
    // 从测试夹具模拟后台派发、审核，PAD 只执行填报与重提。
    async function backOffice(path: string, body: object) {
      const result = await http(tasks + path, {
        method: 'POST',
        body: JSON.stringify(body),
        headers: { 'X-Demo-Role': path ? 'reviewer' : 'operator', 'Content-Type': 'application/json' },
      })
      expect(result.status).toBe(200)
      return result.json()
    }
    expect((await loadBoard()).tasks).toEqual([])
    await backOffice('', { planId: 'S1-P1' })
    const [assigned] = (await loadBoard()).tasks
    expect(assigned.status).toBe('assigned')
    const submitted = await submitTask(assigned, '虚构初检记录')
    await expect(submitTask(assigned, '旧版')).rejects.toThrow('任务版本已变更')
    const path = `/${assigned.id}/actions`
    await backOffice(path, { action: 'return', version: submitted.version, note: '补充设备编号' })
    const [returned] = (await loadBoard()).tasks
    expect(returned.history.at(-1)?.note).toBe('补充设备编号')
    const revised = await submitTask(returned, '虚构设备 乙 已记录')
    await backOffice(path, { action: 'archive', version: revised.version })
    const [archived] = (await loadBoard()).tasks
    expect(archived.status).toBe('archived')
    expect(archived.result).toBe('虚构设备 乙 已记录')
    expect(archived.history.map(event => event.action)).toEqual(['assign', 'submit', 'return', 'submit', 'archive'])
    await backOffice('', { planId: 'S1-P2' })
    const [plain] = (await loadBoard()).tasks
    const withPhoto = await submitTask(plain, '虚构文字工单附图', [], [jpeg])
    expect(withPhoto.photos?.[0].mime).toBe('image/jpeg')
    expect(withPhoto.answers).toBeUndefined()
  })
})

it('演示试建站跨站下达后独立巡检和生产附图、退回补交、停复用和归档回查', async () => {
  await withService([], async host => {
    const base = `${host}/api`
    const http = globalThis.fetch
    const catalog = '/stations/S1/sites/trials'
    async function office(path: string, body?: object, method = body ? 'POST' : 'GET', role = 'operator') {
      const response = await http(base + path, {
        method,
        headers: { 'X-Demo-Role': role, 'Content-Type': 'application/json' },
        body: body && JSON.stringify(body),
      })
      expect(response.status, path).toBe(200)
      return response.json()
    }
    const trial = await office(catalog, {
      name: '晨露样例',
      capacityMW: 2,
      projectMode: 'shared',
      requestId: randomUUID(),
    })
    const id = trial.stationId
    expect(id).toMatch(/^T[0-9a-f]{12}$/)
    const site = `/stations/${id}`
    const tasks = `${site}/tasks`
    const jobs = `${site}/production/tasks`
    const change = (status: string, version: number) =>
      office(`${catalog}/${id}`, { status, version, ownerAlias: '虚构业主', description: '虚构演练' }, 'PUT')
    const draft = {
      preview: true,
      projectId: trial.projectId,
      items: ['S1', id].map(stationId => ({
        stationId,
        planId: `${stationId}-PP1`,
        planVersion: 1,
        startDate: '2027-05-01',
        endDate: '2027-05-02',
      })),
    }
    const dispatch = '/production/dispatch'
    const { snapshot } = await office(dispatch, draft)
    const {
      tasks: [one, job],
    } = await office(dispatch, { ...draft, preview: false, snapshot, requestId: randomUUID() })
    for (const task of [one, job]) expect(task).not.toHaveProperty('taskRevision')
    const inspection = await office(tasks, { planId: `${id}-P1` })
    const signal = new AbortController().signal
    const sent: string[] = []
    vi.stubEnv('VITE_API_BASE', base)
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      expect(url.startsWith(`${base}/stations`)).toBe(true)
      expect(init.headers).toMatchObject({ 'X-Demo-Role': 'operator' })
      sent.push(url.slice(base.length))
      return http(url, init)
    })
    try {
      let choices: Station[] = []
      const home = demoClient('S1', list => {
        choices = list
      })
      expect((await home.loadBoard()).tasks).toEqual([])
      expect(choices.map(row => row.id)).toEqual(['S1', id])
      const api = demoClient(choices[1].id, list => {
        choices = list
      })
      const request = api.productionRequest
      const [original] = (await api.loadBoard()).tasks
      expect(original).toEqual(inspection)
      const current = await productionList(request, signal)
      expect(current).toEqual([{ ...job, taskRevision: expect.stringMatching(/^[a-f0-9]{64}$/) }])
      const marked = await api.submitTask(original, '虚构巡检初报', [], [png])
      const fields = { note: '虚构生产初报', values: { summary: '虚构记录' }, photos: [jpeg] }
      const saved = await submitExecution(request, current[0], fields, signal)
      expect([marked.version, saved.version]).toEqual([2, 2])
      const inspectPhoto = marked.photos?.[0]
      const photo = lastPhotos(saved)[0]
      if (!inspectPhoto || !photo) throw Error('临时站附图缺失')
      expect(sent).toContain(`${site}/evidence/${marked.id}/${inspectPhoto.id}`)
      expect(sent).toContain(`${jobs}/${job.id}/photos/${photo.id}`)
      const before = sent.length
      await expect(home.submitTask(original, '虚构错误站点')).rejects.toThrow('其他站点')
      await expect(home.readPhoto(marked, inspectPhoto)).rejects.toThrow('其他站点')
      await expect(readOriginal(home.productionRequest, saved, photo, signal)).rejects.toThrow('其他站点')
      await expect(submitExecution(request, one, fields, signal)).rejects.toThrow('不符')
      expect(sent).toHaveLength(before)
      await expect(submitExecution(request, current[0], fields, signal)).rejects.toThrow('版本已变更')
      const review = async (action: 'return' | 'archive', version: number) => {
        for (const path of [`${tasks}/${marked.id}`, `${jobs}/${job.id}`]) {
          await office(`${path}/actions`, { action, version, note: '虚构审核意见' }, 'POST', 'reviewer')
        }
      }
      await review('return', 2)
      const [returned] = (await api.loadBoard()).tasks
      const revise = await productionDetail(request, job.id, signal)
      expect([returned.status, revise.status]).toEqual(['returned', 'returned'])
      await change('inactive', 1)
      const count = sent.length
      await expect(api.loadBoard()).rejects.toThrow('停用')
      expect(choices).toEqual([])
      await expect(productionList(request, signal)).rejects.toThrow('停用')
      await expect(api.submitTask(returned, '虚构停用填报')).rejects.toThrow('停用')
      await expect(submitExecution(request, revise, fields, signal)).rejects.toThrow('停用')
      expect(sent.slice(count)).toEqual(Array(4).fill('/stations'))
      // 一站只刷新生产待办，两次均应先重读站点，无需回到巡检或重建客户端。
      const homeRefresh = sent.length
      const homeJobs = await productionList(home.productionRequest, signal)
      expect(homeJobs).toEqual([{ ...one, taskRevision: expect.stringMatching(/^[a-f0-9]{64}$/) }])
      expect(choices.map(site => site.id)).toEqual(['S1'])
      await change('active', 2)
      expect(await productionList(home.productionRequest, signal)).toEqual(homeJobs)
      expect(choices.map(site => site.id)).toEqual(['S1', id])
      const requests = ['/stations', '/stations/S1/production/tasks']
      expect(sent.slice(homeRefresh)).toEqual([...requests, ...requests])
      expect((await api.loadBoard()).tasks).toEqual([returned])
      expect(await productionList(request, signal)).toEqual([revise])
      const second = await api.submitTask(returned, '虚构巡检补报', [], [{ id: inspectPhoto.id }])
      const resubmitted = await submitExecution(
        request,
        revise,
        { ...fields, note: '虚构生产补报', photos: [{ id: photo.id }] },
        signal,
      )
      expect(second.photos).toEqual([inspectPhoto])
      expect(lastPhotos(resubmitted)).toEqual([photo])
      await review('archive', 4)
      const [archived] = (await api.loadBoard()).tasks
      const closed = await productionDetail(request, job.id, signal)
      for (const row of [archived, closed]) expect(row).toMatchObject({ stationId: id, version: 5, status: 'archived' })
      expect((await api.readPhoto(archived, inspectPhoto)).size).toBe(inspectPhoto.size)
      expect((await readOriginal(request, closed, photo, signal)).size).toBe(photo.size)
      expect(await office('/stations/S1/production/tasks')).toEqual(homeJobs)
      expect(await office('/stations/S1/tasks')).toEqual([])
    } finally {
      vi.unstubAllEnvs()
    }
  })
}, 15000)

const roles = ['operator', 'reviewer', 'manager'] as const
type Role = (typeof roles)[number]

type StationCall = (role: Role, path: string, body?: object) => Promise<Response>
const path = '/stations/S1/tasks'

async function withStation(
  mode: string,
  run: (api: ReturnType<typeof taskClient>, call: StationCall, setTaskField: SetTaskField) => Promise<void>,
) {
  const local = mode === 'local'
  const profiles = local
    ? roles.map(role => ({
        username: randomUUID(),
        password: randomUUID(),
        role,
        stations: role === 'manager' ? ['S2'] : ['S1'],
      }))
    : []

  await withService(profiles, async (host, setTaskField) => {
    const base = `${host}/api`
    const tokens = new Map<Role, string>()
    for (const { username, password, role } of profiles) {
      const login = await fetch(`${base}/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      })
      expect(login.status).toBe(200)
      tokens.set(role, (await login.json()).token)
    }

    function call(role: Role, path: string, body?: object) {
      const auth: Record<string, string> = local
        ? { Authorization: `Bearer ${tokens.get(role)}` }
        : { 'X-Demo-Role': role }
      return fetch(base + path, {
        method: body ? 'POST' : 'GET',
        headers: { ...auth, 'Content-Type': 'application/json' },
        body: body && JSON.stringify(body),
      })
    }

    const api = taskClient(base, tokens.get('operator'))
    expect((await call('operator', '/stations/S2/tasks')).status).toBe(403)
    expect((await call('reviewer', path, { planId: 'S1-P1' })).status).toBe(403)
    if (local) {
      await expect(taskClient(base, tokens.get('manager')).loadBoard()).rejects.toBeInstanceOf(AccessDenied)
    }

    await run(api, call, setTaskField)
    if (local) {
      for (const role of roles) expect((await call(role, '/logout', {})).status).toBe(200)
      await expect(api.loadBoard()).rejects.toThrow('登录已失效')
    }
  })
}

it.each(['demo', 'local'])(
  '生产执行 %s 按原轮次逐张核对，旧服务拒绝新路径后仍可明确选择无图办理',
  async mode => {
    await withStation(mode, async (api, call) => {
      const request = api.productionRequest
      const signal = new AbortController().signal
      const root = '/stations/S1/production/tasks'
      const assignment = { planId: 'S1-PP1', startDate: '2026-11-26', endDate: '2026-11-27' }
      const { id } = await (await call('operator', root, assignment)).json()
      const task = await productionDetail(request, id, signal)
      const fields = { note: '虚构生产记录', values: { summary: '虚构填报' } }
      const [a, b] = await colorBlocks(8, 12)
      const files = [a, { ...b, name: a.name }, jpeg]
      const send = () => submitExecution(request, task, { ...fields, photos: files }, signal)
      const result = await send().catch(error => {
        if (error instanceof UnsupportedPhotos) return undefined
        throw error
      })
      if (!result) {
        expect((await productionDetail(request, id, signal)).version).toBe(1)
        const text = await submitExecution(request, task, fields, signal)
        expect(text.status).toBe('submitted')
        expect(lastPhotos(text)).toEqual([])
        return
      }
      const originals = lastPhotos(result)
      expect(originals).toHaveLength(3)
      const detail = `${root}/${id}`
      const picture = `${detail}/photos/${originals[0].id}`
      const downloaded = await call('reviewer', picture)
      expect(downloaded.status).toBe(200)
      const bytes = Buffer.from(a.dataUrl.split(',')[1], 'base64')
      expect(downloaded.headers.get('Content-Digest')).toBe(
        `sha-256=:${createHash('sha256').update(bytes).digest('base64')}:`,
      )
      expect(Buffer.from(await downloaded.arrayBuffer())).toEqual(bytes)
      expect((await call('operator', picture.replace('/S1/', '/S2/'))).status).toBe(403)
      await expect(send()).rejects.toThrow('版本')
      const review = (action: string, version: number) =>
        call('reviewer', `${detail}/actions`, { action, version, note: '虚构复核' })
      expect((await review('return', 2)).status).toBe(200)
      const returned = await productionDetail(request, id, signal)
      const revised = await submitExecution(
        request,
        returned,
        { ...fields, photos: [{ id: originals[2].id }, png, { id: originals[0].id }] },
        signal,
      )
      expect(lastPhotos(revised)[0]).toEqual(originals[2])
      expect(lastPhotos(revised)[2]).toEqual(originals[0])
      expect((await review('archive', 4)).status).toBe(200)
      const archived = await productionDetail(request, id, signal)
      expect(archived.history[1].photos).toEqual(originals)
      const removed = await readOriginal(request, archived, originals[1], signal)
      expect(Buffer.from(await removed.arrayBuffer())).toEqual(Buffer.from(b.dataUrl.split(',')[1], 'base64'))
    })
  },
  15000,
)

it.each(['demo', 'local'])(
  '生产执行 %s 预审下达、退回重填及归档，直接下达的任务仍可独立办理',
  async mode => {
    await withStation(mode, async (api, call) => {
      const request = api.productionRequest
      const signal = new AbortController().signal
      const root = '/stations/S1/production'
      const period = { startDate: '2026-11-26', endDate: '2026-12-02' }
      const pending = await (
        await call('operator', `${root}/requests`, {
          ...period,
          planId: 'S1-PP2',
          planVersion: 1,
          note: '虚构班次',
          requestId: randomUUID(),
        })
      ).json()
      expect(pending.status).toBe('pending')
      expect(await productionList(request, signal)).toEqual([])
      const approved = await (
        await call('reviewer', `${root}/requests/${pending.id}/actions`, {
          action: 'approve',
          version: 1,
          note: '同意虚构演练',
        })
      ).json()
      const [row] = await productionList(request, signal)
      expect(row.id).toBe(approved.taskId)
      const task = await productionDetail(request, row.id, signal)
      expect(task.approvalRequestId).toBe(pending.id)
      expect((await call('operator', `/stations/S2/production/tasks/${task.id}`)).status).toBe(403)
      const input = { note: ' 虚构初报 ', values: { attendees: '0', record: '待补齐' } }
      const actions = `${root}/tasks/${task.id}/actions`
      expect((await call('reviewer', actions, submission(task, input))).status).toBe(403)
      const sent = await submitExecution(request, task, input, signal)
      expect(sent.itemResults).toEqual({ attendees: 0, record: '待补齐' })
      await expect(submitExecution(request, task, input, signal)).rejects.toThrow('版本')
      expect((await call('reviewer', actions, { action: 'return', version: 2, note: '虚构补充' })).status).toBe(200)
      const returned = await productionDetail(request, task.id, signal)
      expect(initialValues(returned)).toEqual({ ...input, note: '虚构初报' })
      // 同一号、同一版，错用首报前的合法依据。无图和带图均不得写入或降级。
      expect(task.taskRevision).toMatch(/^[a-f0-9]{64}$/)
      expect(returned.taskRevision).toMatch(/^[a-f0-9]{64}$/)
      expect(task.taskRevision).not.toBe(returned.taskRevision)
      const stale = { ...returned, taskRevision: task.taskRevision }
      for (const photos of [[], [png]]) {
        await expect(submitExecution(request, stale, { ...input, photos }, signal)).rejects.toThrow('版本已变更')
        expect(await productionDetail(request, task.id, signal)).toEqual(returned)
      }
      const fixed = await submitExecution(
        request,
        returned,
        { note: '虚构补报', values: { attendees: '10000', record: '已整理' } },
        signal,
      )
      expect((await call('reviewer', actions, { action: 'archive', version: fixed.version })).status).toBe(200)
      const archived = await productionDetail(request, task.id, signal)
      expect(archived).toMatchObject({
        version: 5,
        status: 'archived',
        itemResults: { attendees: 10000, record: '已整理' },
      })
      expect(archived.history.map(row => row.action)).toEqual(['assign', 'submit', 'return', 'submit', 'archive'])
      expect(submission(archived, input)).toBeUndefined()
      const direct = await (await call('operator', `${root}/tasks`, { planId: 'S1-PP1', ...period })).json()
      const text = await productionDetail(request, direct.id, signal)
      expect(text.approvalRequestId).toBeUndefined()
      const result = await submitExecution(
        request,
        text,
        { note: '虚构直接填报', values: { summary: ' 图例 ' } },
        signal,
      )
      expect(result.itemResults).toEqual({ summary: '图例' })
      expect((await api.loadBoard()).tasks).toHaveLength(0)
    })
  },
  15000,
)

it.each(['demo', 'local'])(
  '生产文字 %s 特殊首尾空白和字节序标记均与真实服务回执、历史和重读一致',
  async mode => {
    await withStation(mode, async (api, call) => {
      const space = '\u0085\u001c\u001d\u001e\u001f\u3000 '
      const mark = '\ufeff'
      const root = '/stations/S1/production/tasks'
      const create = async () =>
        (await call('operator', root, { planId: 'S1-PP1', startDate: '2026-11-04', endDate: '2026-11-05' })).json()
      const signal = new AbortController().signal
      for (const [raw, expected] of [
        [`${space}虚构记录${space}`, '虚构记录'],
        [`${space + mark} 虚构 ${mark}${space}`, `${mark} 虚构 ${mark}`],
        [mark, mark],
        [String.fromCodePoint(0x20000).repeat(1000), String.fromCodePoint(0x20000).repeat(1000)],
      ]) {
        const task = await create()
        const input = { note: raw, values: { summary: raw } }
        const saved = await submitExecution(api.productionRequest, task, input, signal)
        expect(saved.result).toBe(expected)
        expect(saved.itemResults).toEqual({ summary: expected })
        const detail = await productionDetail(api.productionRequest, task.id, signal)
        expect(detail.history[1]).toMatchObject({ note: expected, itemResults: { summary: expected } })
        expect(confirmedExecution(detail, task.version, taskKey(task), input)).toBe(true)
      }
      const untouched = await create()
      for (const invalid of [space, ` ${'甲'.repeat(1000)}`]) {
        for (const [note, summary] of [
          [invalid, '虚构'],
          ['虚构', invalid],
        ]) {
          const input = { note, values: { summary } }
          expect(submission(untouched, input)).toBeUndefined()
          const rejected = await call('operator', `${root}/${untouched.id}/actions`, {
            action: 'submit',
            version: 1,
            note,
            itemResults: { summary },
          })
          expect(rejected.status).toBe(400)
        }
      }
      expect((await productionDetail(api.productionRequest, untouched.id, signal)).version).toBe(1)
    })
  },
  15000,
)

it.each(['demo', 'local'])(
  '实际服务 %s 隔离流转不全的单据，完整旧单仍可提交，刷新可恢复原任务',
  async mode => {
    await withStation(mode, async (api, call, setTaskField) => {
      const damaged: Task[] = []
      for (const history of [undefined, null, []]) {
        const task: Task = await (await call('operator', path, { planId: 'S1-P1' })).json()
        damaged.push(task)
        await setTaskField(task, 'history', history)
      }
      const normal: Task = await (await call('operator', path, { planId: 'S1-P1' })).json()
      const raw: Task[] = await (await call('operator', path)).json()
      expect(raw.filter(task => task.historyIncomplete)).toHaveLength(3)
      for (const task of damaged) {
        expect(raw.find(row => row.id === task.id)).toMatchObject({ historyIncomplete: true, history: [], version: 1 })
      }
      expect(await api.loadBoard()).toMatchObject({ tasks: [normal], incompleteCount: 3 })
      await expect(api.submitTask(damaged[0], '虚构旧版记录')).rejects.toThrow('流转记录不完整')
      const submitted = await api.submitTask(normal, '虚构正常记录')
      expect(await api.loadBoard()).toMatchObject({ tasks: [submitted], incompleteCount: 3 })
      for (const task of damaged) await setTaskField(task, 'history', task.history)
      const recovered = await api.loadBoard()
      expect(recovered.incompleteCount).toBe(0)
      expect(recovered.tasks).toHaveLength(4)
      expect(recovered.tasks.find(row => row.id === damaged[0].id)).toEqual(damaged[0])
      const updated = await api.submitTask(damaged[0], '虚构恢复记录')
      expect(updated).toMatchObject({ id: damaged[0].id, status: 'submitted', version: 2 })
      await expect(api.submitTask(damaged[0], '虚构冲突')).rejects.toThrow('任务版本已变更')
    })
  },
  15000,
)

it.each(['demo', 'local'])(
  '实际服务 %s 逐项单丢失巡检项目时不降为文字单，保留可核实的历史和正常邻单',
  async mode => {
    await withStation(mode, async (api, call, setTaskField) => {
      const plan = { planId: 'S1-P1', planVersion: 1, plannedDate: '2026-12-31' }
      const create = async (body: object): Promise<Task> => {
        const result = await call('operator', path, body)
        expect(result.status).toBe(200)
        return result.json()
      }
      const assigned = await create(plan)
      const second = await create(plan)
      const sent = await api.submitTask(second, '虚构已填结果', sampleAnswers(second), [png])
      const normal = await create(plan)
      const old = await create({ planId: plan.planId })
      expect(old).not.toHaveProperty('planVersion')
      expect(old).not.toHaveProperty('inspectionItems')
      expect(sent.answers).toHaveLength(3)
      await setTaskField(sent, 'inspectionItems', sent.inspectionItems?.slice(0, 2))
      const partial: Task[] = await (await call('operator', path)).json()
      const { taskRevision, ...original } = sent
      expect(taskRevision).toMatch(/^[a-f0-9]{64}$/)
      expect(partial.find(row => row.id === sent.id)).toStrictEqual({ ...original, itemsIncomplete: true, inspectionItems: [] })
      const isolated = await api.loadBoard()
      expect(isolated.itemIssues).toEqual([{ id: sent.id, title: sent.title, history: sent.history }])
      expect(isolated.incompleteCount).toBe(1)
      expect(isolated.tasks).toEqual(expect.arrayContaining([assigned, normal, old]))
      await setTaskField(assigned, 'inspectionItems', undefined)
      await setTaskField(sent, 'inspectionItems', [])
      const board = await api.loadBoard()
      expect(board.tasks).toHaveLength(2)
      expect(board.tasks).toEqual(expect.arrayContaining([normal, old]))
      expect(board.incompleteCount).toBe(2)
      const records: Task[] = await (await call('operator', path)).json()
      for (const task of [assigned, sent]) {
        expect(records.find(row => row.id === task.id)).not.toHaveProperty('taskRevision')
        expect(records.find(row => row.id === task.id)).toMatchObject({
          itemsIncomplete: true,
          inspectionItems: [],
          version: task.version,
          history: task.history,
        })
        expect(board.itemIssues.find(row => row.id === task.id)?.history).toEqual(task.history)
      }
      const textOnly = { action: 'submit', note: '虚构文字', version: assigned.version }
      expect((await call('operator', `${path}/${assigned.id}/actions`, textOnly)).status).toBe(409)
      await expect(api.submitTask(assigned, '虚构逐项', sampleAnswers(assigned))).rejects.toThrow('巡检项目不完整')
      const review = { action: 'archive', items: [{ id: sent.id, version: sent.version }] }
      expect((await call('reviewer', `${path}/review`, review)).status).toBe(409)
      expect((await api.submitTask(old, '虚构旧单结果')).status).toBe('submitted')
      expect((await api.submitTask(normal, '虚构新单结果', sampleAnswers(normal))).status).toBe('submitted')
      for (const task of [assigned, sent]) await setTaskField(task, 'inspectionItems', task.inspectionItems)
      const recovered = await api.loadBoard()
      expect(recovered.incompleteCount).toBe(0)
      expect(recovered.tasks).toEqual(expect.arrayContaining([assigned, sent]))
    })
  },
  15000,
)

it.each(['demo', 'local'])(
  '实际服务 %s 缺派单依据的旧单按留存项目提交、退回和归档，确证破损的邻单仍隔离',
  async mode => {
    await withStation(mode, async (api, call, setTaskField) => {
      const plan = { planId: 'S1-P1', planVersion: 1 }
      const issue = async (body: object): Promise<Task> => {
        const response = await call('operator', path, body)
        expect(response.status).toBe(200)
        return response.json()
      }
      const normal = await issue(plan)
      const plain = await issue({ planId: plan.planId })
      const old = await issue(plan)
      const broken = await issue(plan)
      // 两张虚构单都只留两项。仅在本次临时库模拟一张没有派单摘要的早期直派单。
      const retained = old.inspectionItems?.slice(0, 2)
      expect(retained).toHaveLength(2)
      await setTaskField(old, 'inspectionItems', retained, true)
      await setTaskField(broken, 'inspectionItems', retained)
      const board = await api.loadBoard()
      expect(board.incompleteCount).toBe(1)
      expect(board.itemIssues.map(issue => issue.id)).toEqual([broken.id])
      expect(board.tasks).toEqual(expect.arrayContaining([normal, plain]))
      const [task] = board.tasks.filter(row => row.itemsUnverified)
      expect(task).toMatchObject({ id: old.id, inspectionItems: retained, version: 1 })
      const answers = sampleAnswers(task)
      const sent = await api.submitTask(task, '虚构初次填报', answers, [png])
      expect(sent).toMatchObject({ itemsUnverified: true, version: 2, answers })
      await expect(api.submitTask(task, '虚构旧稿', answers)).rejects.toThrow('任务版本已变更')
      const actions = `${path}/${task.id}/actions`
      const back = await call('reviewer', actions, { action: 'return', version: 2, note: '虚构退回' })
      expect(back.status).toBe(200)
      const [returned] = filterTasks((await api.loadBoard()).tasks, '待处理', task.id)
      expect(returned).toMatchObject({ itemsUnverified: true, version: 3, answers, photos: sent.photos })
      const photo = returned.photos?.[0]
      if (!photo) throw new Error('未返回虚构图卡')
      const revised = await api.submitTask(returned, '虚构补正', answers, [{ id: photo.id }])
      expect(revised).toMatchObject({ itemsUnverified: true, version: 4, photos: sent.photos })
      expect((await call('reviewer', actions, { action: 'archive', version: 4 })).status).toBe(200)
      const [archived] = filterTasks((await api.loadBoard()).tasks, '已归档', task.id)
      expect(archived).toMatchObject({ itemsUnverified: true, version: 5, inspectionItems: retained })
      await expect(api.submitTask(archived, '虚构重提', answers)).rejects.toThrow('只读')
    })
  },
  15000,
)

it.each(['demo', 'local'])(
  '实际服务 %s 模式可逐项重填，校验版本、权限和跨站限制',
  async mode => {
    await withStation(mode, async (api, call) => {
      const types = new Set<string>()
      let otherPhoto = ''
      for (const planId of ['S1-P1', 'S1-P2']) {
        const created = await call('operator', path, { planId, planVersion: 1, plannedDate: '2026-11-30' })
        expect(created.status).toBe(200)
        const [task] = (await api.loadBoard()).tasks
        expect(task.plannedDate).toBe('2026-11-30')
        expect(task.planVersion).toBe(1)
        for (const item of task.inspectionItems ?? []) types.add(item.inputType)
        const answers = sampleAnswers(task)
        const actions = `${path}/${task.id}/actions`
        const missing = await call('operator', actions, { action: 'submit', version: 1, note: '虚构记录' })
        expect(missing.status).toBe(400)
        const submitted = await api.submitTask(task, '虚构记录', answers, [png, jpeg])
        expect(submitted.answers).toEqual(answers)
        const [first, second] = submitted.photos ?? []
        expect(first.mime).toBe('image/png')
        expect(second.mime).toBe('image/jpeg')
        expect(submitted.history[1].photos).toEqual(submitted.photos)
        const evidencePath = `/stations/S1/evidence/${task.id}/`
        expect((await call('reviewer', evidencePath + first.id)).status).toBe(200)
        expect((await call('operator', `/stations/S2/evidence/${task.id}/${first.id}`)).status).toBe(403)
        if (mode === 'local') expect((await call('manager', evidencePath + first.id)).status).toBe(403)
        if (otherPhoto) expect((await call('operator', evidencePath + otherPhoto)).status).toBe(404)
        await expect(api.submitTask(task, '旧版本', answers)).rejects.toThrow('任务版本已变更')
        expect(
          (
            await call('reviewer', actions, {
              action: 'return',
              version: submitted.version,
              note: '补充图例',
            })
          ).status,
        ).toBe(200)
        const [returned] = (await api.loadBoard()).tasks
        expect(returned.answers).toEqual(answers)
        const changed = answers.map(answer => (answer.value === '初次摘录' ? { ...answer, value: '补正摘录' } : answer))
        if (otherPhoto) {
          await expect(api.submitTask(returned, '已补正', changed, [{ id: otherPhoto }])).rejects.toThrow('不属于')
          const wrongTask = await call('operator', actions, {
            action: 'submit',
            version: returned.version,
            note: '虚构记录',
            answers: changed,
            photos: [{ id: otherPhoto }],
          })
          expect(wrongTask.status).toBe(400)
        }
        const photos = otherPhoto ? [] : [{ id: first.id }, jpeg]
        const updated = await api.submitTask(returned, '已补正', changed, photos)
        expect(updated.photos ?? []).toHaveLength(photos.length)
        if (photos.length) {
          expect(updated.photos?.[0].id).toBe(first.id)
          expect(updated.photos?.[1].id).not.toBe(second.id)
        }
        otherPhoto = first.id
        expect((await call('reviewer', actions, { action: 'archive', version: updated.version })).status).toBe(200)
        const [archived] = (await api.loadBoard()).tasks
        expect(archived.status).toBe('archived')
        expect(archived.inspectionItems).toEqual(task.inspectionItems)
        expect(archived.answers).toEqual(changed)
        expect(archived.history[1].photos).toEqual(submitted.photos)
        expect(archived.history[3].photos ?? []).toEqual(updated.photos ?? [])
        const blob = await api.readPhoto(archived, second)
        expect(Buffer.from(await blob.arrayBuffer()).toString('base64')).toBe(jpeg.dataUrl.split(',')[1])
        expect(archived.history.filter(entry => entry.action === 'submit').map(entry => entry.answers)).toEqual([
          answers,
          changed,
        ])
        await expect(api.submitTask(archived, '虚构记录', answers)).rejects.toThrow('只读')
      }
      expect(types).toEqual(new Set(['choice', 'multiChoice', 'number', 'text']))
    })
  },
  15000,
)

function sampleAnswers(task: Task, text = '初次摘录') {
  return (task.inspectionItems ?? []).map(item => {
    const samples = {
      choice: item.options[0],
      multiChoice: item.options.slice(0, 2),
      number: '-123456789012.123456',
      text,
    }
    return { itemId: item.id, value: samples[item.inputType] }
  })
}

it.each(['demo', 'local'])(
  '实际服务 %s 同一方案跨年派两张单，按计划日和任务号分别补交自己的照片和答案',
  async mode => {
    await withStation(mode, async (api, call) => {
      const days = ['2026-12-31', '2027-01-01']
      const csv = [
        '电站编号,巡检方案编号,方案版本,计划开始日期,计划结束日期',
        ...days.map(day => `S1,S1-P1,1,${day},${day}`),
      ].join('\n')
      const preview = { csv, preview: true }
      const imports = `${path}/import`
      expect((await call('reviewer', imports, preview)).status).toBe(403)
      expect((await call('operator', '/stations/S2/tasks/import', preview)).status).toBe(403)
      const report = await call('operator', imports, preview)
      expect(report.status).toBe(200)
      const { valid, previewId } = await report.json()
      expect(valid).toBe(2)
      expect((await api.loadBoard()).tasks).toEqual([])
      const imported = await call('operator', imports, { csv, preview: false, previewId, requestId: randomUUID() })
      expect(imported.status).toBe(200)
      const created: Task[] = (await imported.json()).tasks
      const board = (await api.loadBoard()).tasks
      expect(board).toHaveLength(2)
      expect(created[0].title).toBe(created[1].title)
      expect(created[0].id).not.toBe(created[1].id)
      const sent: Task[] = []
      for (const [i, day] of days.entries()) {
        const matches = filterTasks(board, '待处理', day)
        expect(matches).toEqual([created[i]])
        const answers = sampleAnswers(matches[0], `虚构摘录 ${day}`)
        sent.push(await api.submitTask(matches[0], `虚构记录 ${day}`, answers, [i === 0 ? png : jpeg]))
      }
      const items = sent.map(({ id, version }) => ({ id, version }))
      const review = { action: 'return', note: '补充虚构图例', items }
      const reviews = `${path}/review`
      expect((await call('operator', reviews, review)).status).toBe(403)
      const stale = { ...review, items: [items[0], { ...items[1], version: 1 }] }
      expect((await call('reviewer', reviews, stale)).status).toBe(409)
      expect(filterTasks((await api.loadBoard()).tasks, '待审核', '')).toHaveLength(2)
      expect((await call('reviewer', reviews, review)).status).toBe(200)
      const returned = (await api.loadBoard()).tasks
      for (const [i, task] of sent.entries()) {
        const matches = filterTasks(returned, '待处理', `#${task.id.toUpperCase()}`)
        expect(matches).toHaveLength(1)
        const [current] = matches
        expect(current).toMatchObject({
          status: 'returned',
          plannedDate: days[i],
          result: task.result,
          answers: task.answers,
          photos: task.photos,
        })
        const other = sent[1 - i].photos?.[0]
        const own = current.photos?.[0]
        if (!own || !other) throw new Error('未返回两张单各自的照片')
        await expect(api.readPhoto(current, other)).rejects.toThrow('不属于本任务')
        await expect(api.submitTask(current, '虚构补正', current.answers, [{ id: other.id }])).rejects.toThrow('不属于')
        const revised = sampleAnswers(current, `虚构补正 ${days[i]}`)
        await api.submitTask(current, task.result, revised, [{ id: own.id }])
        await expect(api.submitTask(current, task.result, revised)).rejects.toThrow('任务版本已变更')
        const reloaded = (await api.loadBoard()).tasks
        const [updated] = filterTasks(reloaded, '待审核', days[i])
        expect(updated).toMatchObject({ id: task.id, photos: task.photos, answers: revised })
        expect(updated.history[1].answers).toEqual(task.answers)
        expect(filterTasks(reloaded, '待处理', '')).toHaveLength(1 - i)
      }
    })
  },
  15000,
)

it.each(['demo', 'local'])(
  '实际服务 %s 的跨年单与跨月导入单重叠，选择不同日期只填报同一工单',
  async mode => {
    await withStation(mode, async (api, call) => {
      const period = { planId: 'S1-P1', planVersion: 1, plannedDate: '2026-12-31', plannedEndDate: '2027-01-02' }
      expect((await call('operator', path, { ...period, plannedEndDate: '2026-12-30' })).status).toBe(400)
      expect((await call('operator', '/stations/S2/tasks', period)).status).toBe(403)
      expect((await call('reviewer', path, period)).status).toBe(403)
      expect((await api.loadBoard()).tasks).toHaveLength(0)
      const single = await call('operator', path, period)
      expect(single.status).toBe(200)
      const task: Task = await single.json()
      expect(task).toMatchObject(period)
      const csv = [
        '电站编号,巡检方案编号,方案版本,计划开始日期,计划结束日期',
        'S1,S1-P1,1,2027-01-01,2027-02-01',
        'S1,S1-P1,1,2027-01-01,2027-01-01',
      ].join('\n')
      const imports = `${path}/import`
      const report = await call('operator', imports, { csv, preview: true })
      expect(report.status).toBe(200)
      const { valid, previewId } = await report.json()
      expect(valid).toBe(2)
      expect((await api.loadBoard()).tasks).toEqual([task])
      const batch = await call('operator', imports, { csv, preview: false, previewId, requestId: randomUUID() })
      expect(batch.status).toBe(200)
      const [month, day]: Task[] = (await batch.json()).tasks
      expect(month.plannedEndDate).toBe('2027-02-01')
      expect(day).not.toHaveProperty('plannedEndDate')
      const board = (await api.loadBoard()).tasks
      expect(board).toHaveLength(3)
      expect(filterTasks(board, '待处理', '', '2027-01-01')).toHaveLength(3)
      expect(filterTasks(board, '待处理', '', '2027-01-02')).toHaveLength(2)
      expect(filterTasks(board, '待处理', '', '2027-02-01')).toEqual([month])
      expect(filterTasks(board, '待处理', '', '2027-02-02')).toEqual([])
      const [current] = filterTasks(board, '待处理', task.id, '2027-01-01')
      const answers = sampleAnswers(current)
      const submitted = await api.submitTask(current, '虚构跨年记录', answers, [png])
      expect(submitted).toMatchObject({ ...period, id: task.id, version: 2 })
      const actions = `${path}/${task.id}/actions`
      const back = await call('reviewer', actions, { action: 'return', version: 2, note: '补充图例' })
      expect(back.status).toBe(200)
      const [returned] = filterTasks((await api.loadBoard()).tasks, '待处理', task.id, '2027-01-02')
      expect(returned).toMatchObject({ ...period, version: 3, answers, photos: submitted.photos })
      await expect(api.submitTask(current, '虚构旧稿', answers)).rejects.toThrow('任务版本已变更')
      const photo = returned.photos?.[0]
      if (!photo) throw new Error('未返回原照片')
      const revised = await api.submitTask(returned, '已补充图例', answers, [{ id: photo.id }])
      expect(revised).toMatchObject({ ...period, version: 4, photos: submitted.photos })
      const latest = (await api.loadBoard()).tasks
      expect(latest).toHaveLength(3)
      for (const date of [period.plannedDate, '2027-01-01', period.plannedEndDate]) {
        expect(filterTasks(latest, '待审核', '', date)).toEqual([revised])
      }
    })
  },
  15000,
)

it.each(['demo', 'local'])(
  '实际服务 %s 同名等长图按字节核对，替换正文拒绝展示，退回重排后原轮仍可读取',
  async mode => {
    await withStation(mode, async (api, call) => {
      const task = await (await call('operator', path, { planId: 'S1-P1' })).json()
      const photos = (await colorBlocks(4, 3)).map(photo => ({ ...photo, name: '虚构色块.png' }))
      const sent = await api.submitTask(task, '虚构等长图', [], photos)
      const [a, b, c] = sent.photos ?? []
      expect(new Set(sent.photos?.map(photo => photo.id)).size).toBe(3)
      expect(a.size).toBe(b.size)
      const bytes = photos.map(photo => Buffer.from(photo.dataUrl.split(',')[1], 'base64'))
      expect(bytes[0]).not.toEqual(bytes[1])
      const response = await call('reviewer', `/stations/S1/evidence/${sent.id}/${a.id}`)
      const digest = createHash('sha256').update(bytes[0]).digest('base64')
      expect(response.headers.get('Content-Digest')).toBe(`sha-256=:${digest}:`)
      expect(Buffer.from(await response.arrayBuffer())).toEqual(bytes[0])
      const http = globalThis.fetch
      // 只替换本次测试请求的响应体，保留实际服务的摘要和类型。
      vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
        const real = await http(url, init)
        expect(real.status).toBe(200)
        await real.arrayBuffer()
        return new Response(bytes[1], { headers: real.headers })
      })
      try {
        await expect(api.readPhoto(sent, a)).rejects.toThrow('照片摘要')
      } finally {
        vi.unstubAllGlobals()
      }
      const back = await call('reviewer', `${path}/${sent.id}/actions`, {
        action: 'return',
        version: 2,
        note: '虚构补正',
      })
      expect(back.status).toBe(200)
      const revised = await api.submitTask(await back.json(), '虚构重排', [], [{ id: c.id }, { id: a.id }])
      expect(revised.photos).toEqual([c, a])
      expect(revised.history[1].photos).toEqual([a, b, c])
      for (const [index, photo] of [a, b, c].entries()) {
        expect(Buffer.from(await (await api.readPhoto(revised, photo)).arrayBuffer())).toEqual(bytes[index])
      }
    })
  },
  15000,
)

it.each(['demo', 'local'])(
  '实际服务 %s 只沿用同名等长图，原件与摘要一起错换也须保稿，归档后只读核对原轮次',
  async mode => {
    await withStation(mode, async (api, call) => {
      const task = await (await call('operator', path, { planId: 'S1-P1' })).json()
      const images = (await colorBlocks(4, 3)).map(photo => ({ ...photo, name: '虚构同名图.png' }))
      const initial = await api.submitTask(task, '虚构初检', [], images)
      const [a, b, c] = initial.photos ?? []
      const actions = `${path}/${task.id}/actions`
      const back = await call('reviewer', actions, { action: 'return', version: 2, note: '虚构补正' })
      const before: Task = await back.json()
      const chosen = [{ id: c.id }, { id: a.id }]
      const http = globalThis.fetch
      const reads: string[] = []
      let swap = true
      let writes = 0
      vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
        if (init.method === 'POST') writes++
        if (url.includes('/evidence/')) {
          expect(init.cache).toBe('no-store')
          reads.push(new URL(url).pathname)
          // 同任务的另一张真图，下载摘要与该响应完全一致。
          if (swap && url.endsWith(c.id)) return http(url.replace(c.id, b.id), init)
        }
        return http(url, init)
      })
      try {
        await expect(api.submitTask(before, '虚构重提', [], chosen)).rejects.toThrow('沿用照片未核实')
        const paths = chosen.map(photo => `/api/stations/S1/evidence/${task.id}/${photo.id}`)
        expect(reads).toEqual(paths)
        expect(writes).toBe(1)
        swap = false
        expect((await call('reviewer', actions, { action: 'archive', version: 4 })).status).toBe(200)
        const [closed] = (await api.loadBoard()).tasks
        expect(closed.history[3].photos).toEqual([c, a])
        await api.verifyNewPhotos(before, chosen, closed)
        expect(reads.slice(2)).toEqual(paths)
        expect(writes).toBe(2) // 重交、审核归档各一次
      } finally {
        vi.unstubAllGlobals()
      }
    })
  },
  15000,
)

it.each(['demo', 'local'])(
  '实际服务 %s 仅互换同名等长新图编号时拒绝确认，按正确轮次重读不再提交',
  async mode => {
    await withStation(mode, async (api, call) => {
      const task: Task = await (await call('operator', path, { planId: 'S1-P1' })).json()
      const images = (await colorBlocks(4, 3)).map(photo => ({ ...photo, name: '虚构同名图.png' }))
      const initial = await api.submitTask(task, '虚构初检', [], [images[0]])
      const old = initial.photos?.[0]
      if (!old) throw new Error('缺少初检图')
      const actions = `${path}/${task.id}/actions`
      const back = await call('reviewer', actions, { action: 'return', version: 2, note: '虚构补正' })
      const before: Task = await back.json()
      const chosen = [images[1], { id: old.id }, images[2]]
      const http = globalThis.fetch
      const reads: string[] = []
      let writes = 0
      vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
        if (url.includes('/evidence/')) reads.push(new URL(url).pathname)
        const response = await http(url, init)
        if (init.method !== 'POST') return response
        writes++
        const result: Task = await response.json()
        // 只改测试收到的两处新编号。服务器原有照片、顺序和摘要均不动。
        const refs = result.photos ?? []
        const swapped = [{ ...refs[0], id: refs[2].id }, refs[1], { ...refs[2], id: refs[0].id }]
        result.photos = swapped
        result.history[before.version].photos = swapped
        return Response.json(result)
      })
      try {
        await expect(api.submitTask(before, '虚构重提', [], chosen)).rejects.toThrow('新照片未核实')
        const [saved] = (await api.loadBoard()).tasks
        expect(saved.version).toBe(4)
        expect(saved.photos?.[1]).toEqual(old)
        const route = `/api/stations/S1/evidence/${task.id}/`
        const paths = [route + saved.photos?.[0].id, route + old.id, route + saved.photos?.[2].id]
        expect(reads).toEqual([...paths].reverse())
        await api.verifyNewPhotos(before.version, chosen, saved)
        expect(reads.slice(3)).toEqual(paths)
        expect(writes).toBe(1)
      } finally {
        vi.unstubAllGlobals()
      }
      const archived = await call('reviewer', actions, { action: 'archive', version: 4 })
      expect(archived.status).toBe(200)
      const [closed] = (await api.loadBoard()).tasks
      await api.verifyNewPhotos(before, chosen, closed)
      expect(closed.version).toBe(5)
    })
  },
  15000,
)

it('实际服务接受超过 1 MiB 的三张照片请求', async () => {
  const photos = await colorBlocks(500, 320)
  expect(JSON.stringify(photos).length).toBeGreaterThan(1024 * 1024)
  await withService([], async host => {
    const base = `${host}/api`
    const result = await fetch(`${base}/stations/S1/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Demo-Role': 'operator' },
      body: JSON.stringify({ planId: 'S1-P1' }),
    })
    const submitted = await taskClient(base).submitTask(await result.json(), '虚构色块', [], photos)
    expect(submitted.photos).toHaveLength(3)
  })
})
