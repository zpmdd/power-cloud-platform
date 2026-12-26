// @vitest-environment happy-dom
/// <reference types="node" />

import { randomBytes, randomUUID } from 'node:crypto'
import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { PadRoot } from '../src/PadRoot'
import * as samplePhotos from '../src/sample-photos'
import type { Task } from '../src/tasks'
import { pauseDecode, pickFile, sampleFile } from './local-file'
import { jpeg, png } from './photo-samples'
import { items } from './samples'

// 仅使用运行时生成的虚构身份，两个操作人在同一站处理同一张单。
function profile() {
  return {
    username: randomUUID(),
    password: randomUUID(),
    actorId: randomBytes(16).toString('hex'),
    token: randomBytes(32).toString('base64url'),
  }
}

const base = 'http://127.0.0.1:8101/api'
const route = '/stations/S1/tasks'
const original: Task = {
  id: 'same-task',
  title: '虚构图卡巡检',
  stationId: 'S1',
  planId: 'S1-P1',
  status: 'assigned',
  version: 1,
  result: '',
  history: [{ action: 'assign', role: 'operator', note: '虚构派发', at: '2026-12-01T08:00:00+08:00' }],
}
const form: Task = { ...original, planVersion: 1, inspectionItems: [items[3]], answers: [] }
const first = profile()
const second = profile()
const root = document.body.appendChild(document.createElement('div'))
const send = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()
const text = () => root.textContent ?? ''
const field = <T extends HTMLElement>(selector: string) => {
  const el = root.querySelector<T>(selector)
  if (!el) throw new Error(`未找到 ${selector}`)
  return el
}
const editor = () => field<HTMLTextAreaElement>('#result')
const detail = () => field<HTMLTextAreaElement>('.text-field textarea')
const button = (caption: string) => {
  const el = [...root.querySelectorAll('button')].find(btn => btn.textContent?.trim() === caption)
  if (!el) throw new Error(`未找到按钮 ${caption}`)
  return el
}
const click = (caption: string) => act(() => button(caption).click())
const wait = (content: string) => vi.waitFor(() => expect(text()).toContain(content), { interval: 5 })
const mount = () => act(() => render(<PadRoot />, root))
const unmount = () => act(() => render(null, root))
const login = async (user = first) => {
  field<HTMLInputElement>('[name="username"]').value = user.username
  field<HTMLInputElement>('[name="password"]').value = user.password
  await click('登录')
}
const enter = async (user = first) => {
  await login(user)
  await wait(original.title)
}
const write = (el: HTMLTextAreaElement, value: string) =>
  act(() => {
    el.value = value
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
const reply = (value: unknown, status = 200) => Response.json(value, { status })
const ticket = (user = first, fields: Record<string, unknown> = {}) =>
  reply({
    username: user.username,
    actorId: user.actorId,
    token: user.token,
    expiresAt: new Date(Date.now() + 60000).toISOString(),
    role: 'operator',
    stations: ['S1'],
    ...fields,
  })
function pending() {
  let finish!: (r: Response) => void
  const result = new Promise<Response>(resolve => {
    finish = resolve
  })
  return { result, finish }
}
let tasks: Task[]

beforeEach(() => {
  tasks = [original]
  vi.stubEnv('VITE_IDENTITY_MODE', 'local')
  vi.stubEnv('VITE_API_BASE', base)
  send.mockReset().mockImplementation(async (url, init) => {
    const path = new URL(url).pathname.slice(4)
    if (path === '/login') {
      const body = JSON.parse(String(init.body))
      const user = [first, second].find(v => v.username === body.username && v.password === body.password)
      return user ? ticket(user) : reply({}, 401)
    }
    if (path === '/logout') return reply({ ok: true })
    if (path === '/stations') return reply([{ id: 'S1', name: '虚构一站' }])
    if (path === route) return reply(tasks)
    return reply({}, 404)
  })
  vi.stubGlobal('fetch', send)
})

afterEach(async () => {
  await unmount()
  localStorage.clear()
  sessionStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

it('默认演示直接载入原列表和本机草稿，非法账号配置不尝试演示', async () => {
  vi.stubEnv('VITE_IDENTITY_MODE', undefined)
  await mount()
  await wait(original.title)
  expect(root.querySelector('form, .logout')).toBeNull()
  await write(editor(), '仅演示虚构草稿')
  expect(localStorage.length).toBe(1)
  expect(sessionStorage.length).toBe(0)
  expect(send.mock.calls[0][1].headers).toMatchObject({ 'X-Demo-Role': 'operator' })
  await unmount()
  send.mockClear()
  vi.stubEnv('VITE_IDENTITY_MODE', 'local')
  vi.stubEnv('VITE_API_BASE', '')
  await mount()
  expect(text()).toContain('请配置本机账号服务地址')
  expect(root.querySelector('form, .row, #result')).toBeNull()
  expect(send).not.toHaveBeenCalled()
})

it('隔离演示显式选用本机端口，同号巡检草稿互不覆盖，返回旧端口仍可续填', async () => {
  vi.stubEnv('VITE_IDENTITY_MODE', 'demo')
  for (const [api, previous, next] of [
    [undefined, '', '原演示草稿'],
    [`${base}/`, '', '独立演示草稿'],
    [base, '独立演示草稿', ''],
    ['http://127.0.0.1:8100/api', '原演示草稿', ''],
  ] as const) {
    vi.stubEnv('VITE_API_BASE', api)
    send.mockClear()
    await mount()
    await wait(original.title)
    await vi.waitFor(() => expect(send.mock.calls.length).toBeGreaterThanOrEqual(2))
    for (const [url, init] of send.mock.calls) {
      expect(url.startsWith(`${api?.replace(/\/$/, '') ?? 'http://127.0.0.1:8100/api'}/stations`)).toBe(true)
      expect(init).toMatchObject({ credentials: 'omit', redirect: 'error', headers: { 'X-Demo-Role': 'operator' } })
    }
    expect(editor().value).toBe(previous)
    if (next) await write(editor(), next)
    await unmount()
  }
  expect(localStorage.length).toBe(2)
  expect(sessionStorage.length).toBe(0)
})

it('显式演示地址无效时停在配置提示，不请求其他服务', async () => {
  vi.stubEnv('VITE_IDENTITY_MODE', 'demo')
  for (const value of ['', '/api', 'http://127.0.0.1:65536/api', 'https://example.invalid/api', `${base}?q=1`]) {
    vi.stubEnv('VITE_API_BASE', value)
    await mount()
    expect(text()).toContain('请配置本机演示服务地址')
    await unmount()
  }
  expect(send).not.toHaveBeenCalled()
})

it('本机账号即使收到额外试建站与二站也只显示一站，巡检和生产不提供选站', async () => {
  const trial = { id: 'T0123456789ab', trial: true, name: '虚构试建站' }
  send
    .mockResolvedValueOnce(ticket(first, { stations: ['S1', trial.id] }))
    .mockResolvedValueOnce(reply([trial, { id: 'S2', name: '虚构二站' }, { id: 'S1', name: '虚构一站' }]))
  await mount()
  await enter()
  expect(root.querySelector('select[aria-label=作业站点]')).toBeNull()
  expect(text()).not.toContain(trial.name)
  send.mockResolvedValueOnce(reply([]))
  await click('生产待办')
  await wait('暂无已下达的生产任务')
  expect(root.querySelector('select[aria-label=作业站点]')).toBeNull()
  expect(send.mock.calls.filter(([url]) => url.includes('/stations/')).map(([url]) => url)).toEqual([
    base + route,
    `${base}/stations/S1/production/tasks`,
  ])
})

it.each(['巡检任务', '生产待办'])('账号%s开工检查只使用本次登录确认的站名，离线和换人不沿用', async mode => {
  await mount()
  await enter()
  if (mode === '生产待办') {
    send.mockResolvedValueOnce(reply([]))
    await click(mode)
    await wait('暂无已下达的生产任务')
  }
  await click('开工检查')
  const label = () => field('.start-summary strong').textContent
  expect(label()).toBe('虚构一站 · S1')
  await act(() => {
    window.dispatchEvent(new Event('offline'))
  })
  expect(label()).toBe('S1')
  await click('退出登录')
  expect(root.querySelector('.start-check')).toBeNull()
  await wait('已退出登录')
  send.mockResolvedValueOnce(ticket(second)).mockResolvedValueOnce(reply([{ id: 'S1', name: '虚构新站名' }]))
  await enter(second)
  await click('开工检查')
  expect(label()).toBe('虚构新站名 · S1')
  expect(text()).not.toContain('虚构一站')
  expect(root.querySelector('select[aria-label=作业站点]')).toBeNull()
})

it('登录失败、角色或站点受限均回到清空的表单，不能显示原始错误或任务', async () => {
  await mount()
  expect(send).not.toHaveBeenCalled()
  send.mockResolvedValueOnce(reply({ error: '不应显示的响应' }, 401))
  await login()
  await wait('账号或密码有误')
  expect(text()).not.toContain('不应显示的响应')
  for (const invalid of [{ role: 'reviewer' }, { stations: ['S2'] }]) {
    send.mockResolvedValueOnce(ticket(first, invalid))
    await login()
    await wait('现场巡检仅限')
    for (const input of root.querySelectorAll('input')) expect(input.value).toBe('')
    expect(root.querySelector('.row, #result')).toBeNull()
  }
  expect(send.mock.calls.some(([url]) => url.includes('/stations'))).toBe(false)
})

it('登录请求不可重复，取消后的迟到响应不能覆盖新登录，注销失败不恢复作业页', async () => {
  const early = pending()
  send.mockReturnValueOnce(early.result)
  await mount()
  await login()
  expect(button('正在登录…').disabled).toBe(true)
  await act(() => {
    field('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  })
  expect(send).toHaveBeenCalledTimes(1)
  await click('取消登录')
  expect(send.mock.calls[0][1].signal?.aborted).toBe(true)
  await enter(second)
  await act(async () => {
    early.finish(ticket())
    await early.result
  })
  expect(text().includes(second.username)).toBe(true)
  send.mockResolvedValueOnce(reply({}, 503))
  await click('退出登录')
  await wait('服务端注销未确认')
  expect(text()).not.toContain(original.title)
  expect(root.querySelector('.sheet')).toBeNull()
})

it('离开现场页时清理未提交的登录输入，未决登录不得在返回后打开任务', async () => {
  await mount()
  const password = field<HTMLInputElement>('[name="password"]')
  password.value = first.password
  const leave = () =>
    act(() => {
      window.dispatchEvent(new Event('pagehide'))
    })
  await leave()
  expect(password.value).toBe('')
  const opening = pending()
  send.mockReturnValueOnce(opening.result)
  await login()
  await leave()
  await act(async () => {
    opening.finish(ticket())
    await opening.result
  })
  expect(button('登录').disabled).toBe(false)
  expect(send.mock.calls.some(([url]) => url.includes('/stations'))).toBe(false)
  await enter()
  await leave()
  await wait('请重新登录')
  expect(root.querySelector('.sheet,.row')).toBeNull()
})

it('同一工单按本机服务和操作人隔离，未核实本次任务前不读草稿，照片只记重选数', async () => {
  vi.spyOn(samplePhotos, 'makeSample').mockReturnValue(jpeg)
  tasks = [{ ...form, ...{ username: first.username, token: first.token } }]
  await mount()
  await enter()
  await write(editor(), '虚构摘要甲')
  await write(detail(), '虚构摘录甲')
  await click('光伏阵列')
  expect(root.querySelector('.picture-open')).toBeTruthy()
  expect(localStorage.length).toBe(0)
  expect(sessionStorage.length).toBe(1)
  const stored = JSON.stringify(sessionStorage)
  expect(stored).toContain('虚构摘录甲')
  for (const value of [first.username, first.password, first.token, 'data:image/'])
    expect(stored.includes(value)).toBe(false)
  await click('退出登录')
  expect(root.querySelector('.sheet,.picture-open')).toBeNull()
  await enter(second)
  expect(editor().value).toBe('')
  expect(detail().value).toBe('')
  expect(root.querySelector('.needs-photos')).toBeNull()
  await write(editor(), '虚构摘要乙')
  await click('退出登录')
  vi.stubEnv('VITE_API_BASE', 'http://127.0.0.1:8102/api')
  await enter()
  expect(editor().value).toBe('')
  await click('退出登录')
  vi.stubEnv('VITE_API_BASE', base)
  const listing = pending()
  send
    .mockResolvedValueOnce(ticket())
    .mockResolvedValueOnce(reply([{ id: 'S1', name: '虚构一站' }]))
    .mockReturnValueOnce(listing.result)
  await login()
  await wait('正在读取巡检任务')
  expect(root.querySelector('.row,#result')).toBeNull()
  listing.finish(reply([], 503))
  await wait('手动重试')
  expect(root.querySelector('.row,#result')).toBeNull()
  tasks = []
  await click('手动重试')
  await wait('暂无巡检任务')
  expect(text()).not.toContain('草稿')
  tasks = [form]
  await click('刷新任务')
  await wait(original.title)
  expect(editor().value).toBe('虚构摘要甲')
  expect(detail().value).toBe('虚构摘录甲')
  expect(text()).toContain('1 张照片需要重新选择')
  expect(button('提交审核').disabled).toBe(true)
  await click('本次不补这 1 张')
  send.mockResolvedValueOnce(reply({}, 409))
  await click('提交审核')
  await click('确认提交')
  await wait('任务版本已变更')
  expect(editor().readOnly).toBe(true)
  await click('手动重试')
  await vi.waitFor(() => expect(editor().readOnly).toBe(false))
  expect(editor().value).toBe('虚构摘要甲')
  await click('舍弃草稿')
  await click('确认舍弃')
  expect(sessionStorage.length).toBe(1)
  await click('退出登录')
  await enter(second)
  expect(editor().value).toBe('虚构摘要乙')
})

it('账号重登保留原取单依据，同版换单只可核对，回到原单后按其依据提交', async () => {
  const task = { ...original, taskRevision: '0a'.repeat(32) }
  tasks = [task]
  await mount()
  await enter()
  await write(editor(), '虚构甲稿')
  await click('退出登录')
  tasks = [{ ...task, taskRevision: 'b'.repeat(64) }]
  await enter()
  await wait('取单依据')
  expect(field('.old-draft').textContent).toContain('虚构甲稿')
  expect(button('提交审核').disabled).toBe(true)
  tasks = [task]
  await click('刷新')
  await vi.waitFor(() => expect(editor().value).toBe('虚构甲稿'))
  send.mockResolvedValueOnce(
    reply({
      ...task,
      taskRevision: 'c'.repeat(64),
      version: 2,
      status: 'submitted',
      result: '虚构甲稿',
      history: [...task.history, { ...task.history[0], action: 'submit', note: '虚构甲稿' }],
    }),
  )
  await click('提交审核')
  await click('确认提交')
  await wait('已提交，等待审核')
  const writes = send.mock.calls.filter(([url]) => url.endsWith('/actions'))
  expect(writes).toHaveLength(1)
  expect(JSON.parse(String(writes[0][1].body)).taskRevision).toBe(task.taskRevision)
  expect(sessionStorage.length).toBe(0)
})

it('账号退回单的原派单提示和草稿仅在核实任务后显示，重提回执也保留提示', async () => {
  const notice = '请核对原派单项目'
  const note = '虚构图卡文字'
  const answers = [{ itemId: items[3].id, value: '虚构蓝色图例' }]
  const returned: Task = {
    ...form,
    status: 'returned',
    version: 3,
    itemsUnverified: true,
    result: note,
    answers,
    history: [
      ...form.history,
      { ...form.history[0], action: 'submit', note, answers },
      { ...form.history[0], action: 'return', role: 'reviewer', note: '虚构退回意见' },
    ],
  }
  tasks = [returned, { ...original, id: 'plain' }, { ...form, id: 'normal' }]
  await mount()
  await enter()
  expect(root.querySelectorAll('.row .original-items')).toHaveLength(1)
  expect(field('.sheet').textContent).toContain('无法确认巡检项目是否齐全')
  expect(detail().value).toBe(answers[0].value)
  await write(editor(), '虚构补正')
  expect(JSON.stringify(sessionStorage)).toContain('itemsUnverified')
  expect(localStorage.length).toBe(0)
  await unmount()
  await mount()
  expect(text()).not.toContain(notice)
  send.mockResolvedValueOnce(ticket()).mockRejectedValueOnce(new TypeError('offline'))
  await login()
  await wait('手动重试')
  expect(root.querySelector('.sheet, .row')).toBeNull()
  await click('手动重试')
  await wait('虚构退回意见')
  expect(field('.actions').textContent).toContain(notice)
  expect(editor().value).toBe('虚构补正')
  expect(button('重新提交').disabled).toBe(false)
  send.mockResolvedValueOnce(reply({}, 409))
  await click('重新提交')
  await click('确认提交')
  await wait('任务版本已变更')
  expect(field('.sheet').textContent).toContain(notice)
  expect(editor().readOnly).toBe(true)
  await click('手动重试')
  await vi.waitFor(() => expect(editor().readOnly).toBe(false))
  send.mockResolvedValueOnce(
    reply({
      ...returned,
      version: 4,
      status: 'submitted',
      result: '虚构补正',
      history: [...returned.history, { ...form.history[0], action: 'submit', note: '虚构补正', answers }],
    }),
  )
  await click('重新提交')
  await click('确认提交')
  await wait('已提交，等待审核')
  expect(field('.sheet').textContent).toContain(notice)
  expect(sessionStorage.length).toBe(0)
  await click('退出登录')
  expect(text()).not.toContain(notice)
})

it('提交在途或断网也可立即退出，旧提交和注销回执不能改写新会话', async () => {
  await mount()
  await enter()
  const posting = pending()
  const exiting = pending()
  await write(editor(), '虚构暂存')
  send.mockReturnValueOnce(posting.result).mockReturnValueOnce(exiting.result)
  await click('提交审核')
  await click('确认提交')
  expect(button('提交中…').disabled).toBe(true)
  const signal = send.mock.calls.at(-1)?.[1].signal
  await act(() => {
    window.dispatchEvent(new Event('offline'))
  })
  await click('退出登录')
  expect(signal?.aborted).toBe(true)
  expect(root.querySelector('.sheet,#result')).toBeNull()
  await enter()
  expect(editor().value).toBe('虚构暂存')
  await write(editor(), '重新登录后所填')
  await act(async () => {
    posting.finish(
      reply({
        ...original,
        status: 'submitted',
        version: 2,
        result: '虚构暂存',
        history: [...original.history, { ...original.history[0], action: 'submit', note: '虚构暂存' }],
      }),
    )
    exiting.finish(reply({}, 500))
    await Promise.all([posting.result, exiting.result])
  })
  expect(editor().value).toBe('重新登录后所填')
  expect(text()).not.toContain('注销未确认')
  expect(JSON.stringify(sessionStorage)).toContain('重新登录后所填')
  expect(send.mock.calls.filter(([url]) => url.endsWith('/actions'))).toHaveLength(1)
})

it.each(['主动退出', '过期', '退出后迟收冲突'])('生产提交期间%s，迟到回执不能清除原稿或带给下一位', async reason => {
  const task = {
    id: original.id,
    stationId: 'S1',
    planId: 'S1-PP1',
    title: '虚构生产工单',
    planName: '虚构资料整理',
    startDate: '2026-11-04',
    endDate: '2026-11-05',
    cycle: '每月',
    category: '资料',
    items: [{ id: 'text', label: '核对记录', type: 'text' }],
    version: 1,
    status: 'assigned',
    result: '',
    itemResults: {},
    history: [{ ...original.history[0], note: '虚构资料整理' }],
  }
  const path = `${base}/stations/S1/production/tasks`
  const itemResults = { text: '虚构甲核对' }
  const submitted = {
    ...task,
    status: 'submitted',
    version: 2,
    itemResults,
    result: '虚构生产原稿',
    history: [...task.history, { ...task.history[0], action: 'submit', note: '虚构生产原稿', itemResults }],
  }
  let latest: typeof task | typeof submitted = task
  const originalSend = send.getMockImplementation()
  if (!originalSend) throw new Error('未初始化请求')
  const slow = pending()
  let signal: AbortSignal | undefined
  send.mockImplementation(async (url, init) => {
    if (url === path) return reply([latest])
    if (url === `${path}/${task.id}`) return reply(latest)
    if (url === `${path}/${task.id}/actions`) {
      signal = init.signal ?? undefined
      return slow.result
    }
    return originalSend(url, init)
  })
  const open = async () => {
    await click('生产待办')
    await wait(task.title)
    await act(() => field<HTMLButtonElement>('.production .row').click())
    await wait('执行说明')
  }
  const note = () => field<HTMLTextAreaElement>('textarea[aria-label=执行说明]')
  await mount()
  await enter()
  await write(editor(), '巡检同编号原稿')
  await open()
  await write(field<HTMLTextAreaElement>('textarea[aria-label=核对记录]'), '虚构甲核对')
  await write(note(), '虚构生产原稿')
  await click('提交执行结果')
  await click('确认提交')
  expect(sessionStorage.length).toBe(2)
  if (reason !== '过期') await click('退出登录')
  else {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 120000)
    await act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    clock.mockRestore()
    await wait('登录已失效')
  }
  expect(signal?.aborted).toBe(true)
  const conflict = reason === '退出后迟收冲突'
  if (conflict) latest = submitted
  await enter(second)
  expect(editor().value).toBe('')
  await open()
  if (!conflict) {
    expect(note().value).toBe('')
    await write(note(), '虚构乙生产稿')
  }
  await act(async () => {
    slow.finish(conflict ? reply({}, 409) : reply(submitted))
    await slow.result
  })
  expect(root.querySelector('.old-draft')).toBeNull()
  if (!conflict) {
    expect(note().value).toBe('虚构乙生产稿')
    expect(text()).not.toContain('虚构生产原稿')
  }
  expect(localStorage.length).toBe(0)
  const saved = JSON.stringify(sessionStorage)
  for (const value of [first.username, first.password, first.token]) expect(saved.includes(value)).toBe(false)
  await click('退出登录')
  await enter()
  expect(editor().value).toBe('巡检同编号原稿')
  await open()
  if (conflict) {
    expect(field('.old-draft').textContent).toContain('已记录相同内容，无法确认提交人')
    expect(text()).not.toContain('已核对本次提交')
    expect(root.querySelector('.production-fields')).toBeNull()
    expect(sessionStorage.length).toBe(2)
    await click('清除对照稿')
    await click('确认清除')
    expect(sessionStorage.length).toBe(1)
    await click('巡检任务')
    expect(editor().value).toBe('巡检同编号原稿')
  } else expect(note().value).toBe('虚构生产原稿')
  expect(send.mock.calls.filter(([url]) => url.endsWith('/actions'))).toHaveLength(1)
})

it.each([401, 403])('刷新时收到 %i，撤下草稿、任务与站点并重新登录', async status => {
  await mount()
  await enter()
  await write(editor(), '失效时原稿')
  send.mockResolvedValueOnce(reply({}, status))
  await click('刷新')
  await wait(status === 401 ? '登录已失效' : '现场巡检仅限')
  expect(text()).not.toContain('虚构一站')
  expect(root.querySelector('.row,#result,.sheet')).toBeNull()
  tasks = [{ ...original, stationId: 'S2' }]
  await login()
  await wait('任务列表格式异常')
  expect(root.querySelector('.row,#result,.sheet')).toBeNull()
  await click('退出登录')
  tasks = [original]
  await enter()
  expect(editor().value).toBe('失效时原稿')
})

it.each(['退出', '过期', '离页'])('本机选图解码期间%s再换人，迟到结果和文件名均不进入同号工单', async reason => {
  tasks = [form]
  await mount()
  await enter()
  await write(editor(), '虚构甲的填报')
  await write(detail(), '虚构甲的答案')
  const input = () => field<HTMLInputElement>('input[type="file"]')
  const savedName = '虚构已选图片.jpeg'
  const lateName = '虚构未读完的图.png'
  await pickFile(input(), sampleFile(jpeg, savedName))
  await wait('已选 1 / 3')
  const saved = JSON.stringify(sessionStorage)
  expect(saved).toContain('虚构甲的答案')
  expect(saved).toContain('missingPhotos')
  const slow = pauseDecode()
  const decode = vi.spyOn(HTMLImageElement.prototype, 'decode').mockReturnValueOnce(slow.result)
  await pickFile(input(), sampleFile(png, lateName))
  await vi.waitFor(() => expect(decode).toHaveBeenCalledOnce())
  expect(field<HTMLButtonElement>('.actions .primary').disabled).toBe(true)
  if (reason === '退出') await click('退出登录')
  if (reason === '离页') {
    await act(() => {
      window.dispatchEvent(new Event('pagehide'))
    })
    await wait('请重新登录')
  }
  if (reason === '过期') {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 120000)
    await act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    clock.mockRestore()
    await wait('登录已失效')
  }
  expect(root.querySelector('.sheet, .picture-open, input[type="file"]')).toBeNull()
  await enter(second)
  expect(editor().value).toBe('')
  expect(detail().value).toBe('')
  await write(editor(), '虚构乙的填报')
  await act(async () => {
    slow.finish()
    await slow.result
  })
  expect(editor().value).toBe('虚构乙的填报')
  expect(text()).toContain('已选 0 / 3')
  expect(root.querySelector('.picture-open, .needs-photos')).toBeNull()
  expect(localStorage.length).toBe(0)
  expect(JSON.stringify(sessionStorage)).toContain('虚构甲的答案')
  for (const value of [savedName, lateName, 'data:image', 'blob:']) {
    expect(saved).not.toContain(value)
    expect(JSON.stringify(sessionStorage)).not.toContain(value)
  }
  await click('退出登录')
  await enter()
  expect(editor().value).toBe('虚构甲的填报')
  expect(detail().value).toBe('虚构甲的答案')
  expect(text()).toContain('还有 1 张照片需要重新选择')
  expect(send.mock.calls.some(([url]) => url.includes('/actions') || url.includes('/evidence/'))).toBe(false)
})

it.each(['直提', '恢复'])('账号%s核对新图时退出，迟到的读图结果不能清除原稿或影响下一位', async stage => {
  vi.spyOn(samplePhotos, 'makeSample').mockReturnValue(png)
  const data = Buffer.from(png.dataUrl.split(',')[1], 'base64')
  const photos = [{ id: 'sample', name: png.name, mime: 'image/png' as const, size: data.length }]
  const note = '虚构摘要甲'
  const submitted: Task = {
    ...original,
    status: 'submitted',
    version: 2,
    result: note,
    photos,
    history: [...original.history, { ...original.history[0], action: 'submit', note, photos }],
  }
  await mount()
  await enter()
  await write(editor(), note)
  await click('光伏阵列')
  const reading = pending()
  const fallback = send.getMockImplementation()
  if (!fallback) throw new Error('未初始化请求')
  const photoPath = `${base}/stations/S1/evidence/${original.id}/sample`
  send.mockImplementation(async (url, init) => {
    if (url === photoPath) return reading.result
    if (url.endsWith('/actions')) {
      if (stage === '恢复') throw new TypeError('offline')
      return reply(submitted)
    }
    return fallback(url, init)
  })
  await click('提交审核')
  await click('确认提交')
  if (stage === '恢复') {
    await wait('提交结果尚未确认')
    tasks = [submitted]
    await click('手动重试')
  }
  const reads = () => send.mock.calls.filter(([url]) => url === photoPath)
  await vi.waitFor(() => expect(reads()).toHaveLength(1))
  const init = reads()[0][1]
  expect(new Headers(init.headers).get('Authorization') === `Bearer ${first.token}`).toBe(true)
  expect(init.cache).toBe('no-store')
  await click('退出登录')
  expect(init.signal?.aborted).toBe(true)
  tasks = [original]
  await enter(second)
  expect(editor().value).toBe('')
  await write(editor(), '虚构摘要乙')
  await act(async () => {
    reading.finish(new Response(data, { headers: { 'Content-Type': 'image/png' } }))
    await reading.result
  })
  expect(editor().value).toBe('虚构摘要乙')
  expect(sessionStorage.length).toBe(2)
  expect(JSON.stringify(sessionStorage)).not.toContain('data:image')
  await click('退出登录')
  await enter()
  expect(editor().value).toBe(note)
  expect(text()).toContain('1 张照片需要重新选择')
  expect(send.mock.calls.filter(([url]) => url.endsWith('/actions'))).toHaveLength(1)
})

it('仅沿用时回读失权不清稿，换人不接管，原用户重新登录须先按号查验本机草稿', async () => {
  const data = Buffer.from(png.dataUrl.split(',')[1], 'base64')
  const photos = [{ id: 'retained', name: png.name, mime: 'image/png' as const, size: data.length }]
  const note = '虚构沿用'
  const submit = { ...original.history[0], action: 'submit' as const, note, photos }
  const before: Task = {
    ...original,
    version: 3,
    status: 'returned',
    result: note,
    photos,
    history: [...original.history, submit, { ...original.history[0], action: 'return', role: 'reviewer' }],
  }
  const saved: Task = { ...before, version: 4, status: 'submitted', history: [...before.history, submit] }
  tasks = [before]
  const fallback = send.getMockImplementation()
  if (!fallback) throw new Error('未初始化请求')
  const path = `${base}/stations/S1/evidence/${original.id}/retained`
  const reads = () => send.mock.calls.filter(([url]) => url === path)
  const image = () => new Response(data, { headers: { 'Content-Type': 'image/png' } })
  const delayed = pending()
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:sample')
  send.mockImplementation(async (url, init) => {
    if (url.endsWith('/actions')) {
      tasks = [saved]
      return reply(saved)
    }
    if (url === path) {
      if (reads().length === 2) return reply({}, 403)
      if (reads().length === 3) return delayed.result
      return image()
    }
    return fallback(url, init)
  })
  await mount()
  await enter()
  await wait('保留此图')
  await click('保留此图')
  await click('重新提交')
  await click('确认提交')
  await wait('现场巡检仅限')
  expect(sessionStorage.length).toBe(1)
  const draft = JSON.stringify(sessionStorage)
  expect(draft).not.toContain('data:image')
  expect(draft).not.toContain(first.token)
  expect(text()).not.toContain(note)
  tasks = [original]
  await enter(second)
  expect(editor().value).toBe('')
  expect(reads()).toHaveLength(2)
  await click('退出登录')
  tasks = [saved]
  await login()
  await wait('核对照片中')
  expect(reads()).toHaveLength(3)
  const { headers, signal } = reads()[2][1]
  expect(new Headers(headers).get('Authorization') === `Bearer ${first.token}`).toBe(true)
  expect(text()).not.toContain('已提交，等待审核')
  await click('退出登录')
  expect(signal?.aborted).toBe(true)
  delayed.finish(image())
  await delayed.result
  expect(JSON.stringify(sessionStorage)).toBe(draft)
  await enter()
  await wait('已提交，等待审核')
  expect(reads().length).toBeGreaterThanOrEqual(4)
  expect(sessionStorage.length).toBe(0)
  expect(send.mock.calls.filter(([url]) => url.endsWith('/actions'))).toHaveLength(1)
})

it('读图撤权时释放已打开的预览，慢响应不能在下一次登录后覆盖同编号照片', async () => {
  const image = Buffer.from(png.dataUrl.split(',')[1], 'base64')
  const ref = { id: 'first', name: png.name, mime: 'image/png' as const, size: image.byteLength }
  const photos = [ref, { ...ref, id: 'slow' }]
  tasks = [
    {
      ...original,
      version: 3,
      status: 'returned',
      result: '虚构初检',
      photos,
      history: [
        ...original.history,
        { ...original.history[0], action: 'submit', note: '虚构初检', photos },
        { ...original.history[0], action: 'return', role: 'reviewer', note: '虚构补正' },
      ],
    },
  ]
  const make = vi.spyOn(URL, 'createObjectURL').mockReturnValueOnce('blob:old').mockReturnValue('blob:current')
  const revoke = vi.spyOn(URL, 'revokeObjectURL')
  const picture = () => new Response(image, { headers: { 'Content-Type': ref.mime } })
  const fallback = send.getMockImplementation()
  if (!fallback) throw new Error('未初始化请求')
  const slow = pending()
  let denied = false
  let signal: AbortSignal | null | undefined
  send.mockImplementation(async (url, init) => {
    if (!url.includes('/evidence/')) return fallback(url, init)
    if (denied) return reply({}, 403)
    if (url.endsWith('/slow') && !signal) {
      signal = init.signal
      return slow.result
    }
    return picture()
  })
  await mount()
  await enter()
  await vi.waitFor(() => expect(make).toHaveBeenCalledOnce())
  await act(() => field<HTMLButtonElement>('.picture-open').click())
  expect(root.querySelector('dialog[open]')).toBeTruthy()
  denied = true
  await click('查看本次照片（2 张）')
  await wait('现场巡检仅限')
  expect(signal?.aborted).toBe(true)
  expect(revoke).toHaveBeenCalledWith('blob:old')
  expect(root.querySelector('dialog, .sheet')).toBeNull()
  denied = false
  await enter(second)
  await vi.waitFor(() => expect(make).toHaveBeenCalledTimes(3))
  await act(async () => {
    slow.finish(picture())
    await slow.result
  })
  expect(make).toHaveBeenCalledTimes(3)
  expect([...root.querySelectorAll('.picture-open img')].map(img => img.getAttribute('src'))).toEqual([
    'blob:current',
    'blob:current',
  ])
  await click('退出登录')
  expect(revoke).toHaveBeenCalledTimes(3)
})

it('退回旧图和历史预览均使用本次账号，失效时关闭大图、释放地址，拒绝后不再显示', async () => {
  const image = Buffer.from(png.dataUrl.split(',')[1], 'base64')
  const photo = { id: 'picture', name: png.name, mime: 'image/png' as const, size: image.byteLength }
  tasks = [
    {
      ...original,
      version: 3,
      status: 'returned',
      result: '虚构初次结果',
      photos: [photo],
      history: [
        ...original.history,
        { ...original.history[0], action: 'submit', note: '虚构初次结果', photos: [photo] },
        { ...original.history[0], action: 'return', role: 'reviewer', note: '虚构退回意见' },
      ],
    },
  ]
  const make = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:virtual')
  const revoke = vi.spyOn(URL, 'revokeObjectURL')
  const photoReply = () => new Response(image, { headers: { 'Content-Type': photo.mime } })
  const defaultSend = send.getMockImplementation()
  if (!defaultSend) throw new Error('未初始化请求')
  const path = `${base}/stations/S1/evidence/${original.id}/${photo.id}`
  send.mockImplementation(async (url, init) => (url === path ? photoReply() : defaultSend(url, init)))
  await mount()
  await enter()
  await wait('虚构退回意见')
  await click('保留此图')
  await click('查看本次照片（1 张）')
  await vi.waitFor(() => expect(make).toHaveBeenCalledTimes(2))
  for (const [, init] of send.mock.calls.filter(([url]) => url === path)) {
    expect(new Headers(init.headers).get('Authorization') === `Bearer ${first.token}`).toBe(true)
    expect(new Headers(init.headers).has('X-Demo-Role')).toBe(false)
  }
  await act(() => field<HTMLButtonElement>('.picture-open').click())
  expect(root.querySelector('dialog[open]')).toBeTruthy()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 120000)
  await act(() => {
    document.dispatchEvent(new Event('visibilitychange'))
  })
  clock.mockRestore()
  await wait('登录已失效')
  expect(root.querySelector('dialog,.row,.photo-grid,.sheet')).toBeNull()
  expect(revoke).toHaveBeenCalledTimes(2)
  send.mockImplementation(async (url, init) => (url === path ? reply({}, 403) : defaultSend(url, init)))
  await login(second)
  await wait('现场巡检仅限')
  expect(root.querySelector('.photo-grid,.row,#result')).toBeNull()
})

it('归档不再提供取单依据时，原稿新图只在当前登录页显示，换人不带入', async () => {
  const start = { ...original, taskRevision: 'a'.repeat(64) }
  tasks = [start]
  vi.spyOn(samplePhotos, 'makeSample').mockReturnValue(png)
  await mount()
  await enter()
  await write(editor(), '虚构甲未交的原稿')
  await click('光伏阵列')
  tasks = [
    {
      ...original,
      version: 3,
      status: 'archived',
      result: '虚构归档记录',
      history: [
        ...original.history,
        { ...original.history[0], action: 'submit', note: '虚构归档记录' },
        { ...original.history[0], action: 'archive', role: 'reviewer', note: '虚构通过' },
      ],
    },
  ]
  await click('刷新')
  await wait('归档记录未提供取单依据')
  expect(field('.old-draft img').getAttribute('src')).toBe(png.dataUrl)
  await click('退出登录')
  await enter(second)
  expect(text()).toContain('虚构归档记录')
  expect(text()).not.toContain('虚构甲未交的原稿')
  expect(root.querySelector('.old-draft, .picture-open, #result')).toBeNull()
  expect(sessionStorage.length).toBe(1)
  expect(JSON.stringify(sessionStorage)).not.toContain('data:image')
  expect(send.mock.calls.some(([url]) => url.endsWith('/actions'))).toBe(false)
})
