/// <reference types="node" />
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import { expect, it, vi } from 'vitest'
import { AccessDenied, loadBoard, submitTask, type Task, taskClient } from '../src/tasks'

// 独立随机端口和一次性虚构数据，测试不连接开发库。
const serve = `
import sys, json
from pathlib import Path
sys.path.insert(0, "../../services/api")
from server import create_server
from identity import create_account
db = Path(sys.argv[1])
profiles = json.load(sys.stdin)
accounts = db.parent / ".secrets" / "identity.sqlite" if profiles else None
for profile in profiles:
    create_account(accounts, **profile)
with create_server(db, accounts_path=accounts) as service:
    print(service.server_port, flush=True)
    service.serve_forever()
`

async function withService(profiles: object[], run: (host: string) => Promise<void>) {
  const temp = await mkdtemp('node_modules/pad-v1-')
  const child = spawn('python3', ['-B', '-c', serve, `${temp}/sample.sqlite`])
  const output = createInterface({ input: child.stdout })
  const stopped = once(child, 'exit')
  child.stdin.end(JSON.stringify(profiles))
  try {
    const [port] = await Promise.race([
      once(output, 'line'),
      stopped.then(() => {
        throw new Error('临时 API 未能启动。')
      }),
    ])
    expect(port).toMatch(/^\d+$/)
    await run(`http://127.0.0.1:${port}`)
  } finally {
    vi.unstubAllGlobals()
    output.close()
    child.kill()
    await stopped
    await rm(temp, { recursive: true })
  }
}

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
  })
})

const roles = ['operator', 'reviewer', 'manager'] as const
type Role = (typeof roles)[number]

it.each(['demo', 'local'])(
  '实际服务 %s 模式可逐项重填，校验版本、权限和跨站限制',
  async mode => {
    const local = mode === 'local'
    const profiles = local
      ? roles.map(role => ({
          username: randomUUID(),
          password: randomUUID(),
          role,
          stations: role === 'manager' ? ['S2'] : ['S1'],
        }))
      : []

    await withService(profiles, async host => {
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
      const path = '/stations/S1/tasks'
      expect((await call('operator', '/stations/S2/tasks')).status).toBe(403)
      expect((await call('reviewer', path, { planId: 'S1-P1' })).status).toBe(403)
      if (local) {
        await expect(taskClient(base, tokens.get('manager')).loadBoard()).rejects.toBeInstanceOf(AccessDenied)
      }

      const types = new Set<string>()
      for (const planId of ['S1-P1', 'S1-P2']) {
        const created = await call('operator', path, { planId, planVersion: 1, plannedDate: '2026-11-30' })
        expect(created.status).toBe(200)
        const [task] = (await api.loadBoard()).tasks
        expect(task.plannedDate).toBe('2026-11-30')
        expect(task.planVersion).toBe(1)
        const answers = sampleAnswers(task, types)
        const actions = `${path}/${task.id}/actions`
        const missing = await call('operator', actions, { action: 'submit', version: 1, note: '虚构记录' })
        expect(missing.status).toBe(400)
        const submitted = await api.submitTask(task, '虚构记录', answers)
        expect(submitted.answers).toEqual(answers)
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
        const updated = await api.submitTask(returned, '已补正', changed)
        expect((await call('reviewer', actions, { action: 'archive', version: updated.version })).status).toBe(200)
        const [archived] = (await api.loadBoard()).tasks
        expect(archived.status).toBe('archived')
        expect(archived.inspectionItems).toEqual(task.inspectionItems)
        expect(archived.answers).toEqual(changed)
        expect(archived.history.filter(entry => entry.action === 'submit').map(entry => entry.answers)).toEqual([
          answers,
          changed,
        ])
        await expect(api.submitTask(archived, '虚构记录', answers)).rejects.toThrow('只读')
      }
      expect(types).toEqual(new Set(['choice', 'multiChoice', 'number', 'text']))
      if (local) {
        for (const role of roles) expect((await call(role, '/logout', {})).status).toBe(200)
        await expect(api.loadBoard()).rejects.toThrow('登录已失效')
      }
    })
  },
  15000,
)

function sampleAnswers(task: Task, types: Set<string>) {
  return (task.inspectionItems ?? []).map(item => {
    types.add(item.inputType)
    const samples = {
      choice: item.options[0],
      multiChoice: item.options.slice(0, 2),
      number: '-123456789012.123456',
      text: '初次摘录',
    }
    return { itemId: item.id, value: samples[item.inputType] }
  })
}
