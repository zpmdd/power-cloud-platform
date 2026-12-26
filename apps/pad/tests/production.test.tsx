// @vitest-environment happy-dom

import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { App } from '../src/App'
import {
  type ProductionRequest,
  type ProductionTask,
  productionDetail,
  productionList,
  submission,
  submitExecution,
} from '../src/production'
import { ProductionDrafts } from '../src/production-drafts'

// 仅使用虚构任务，工单号的前缀和标题有意相同。
const base = 'http://127.0.0.1:8100/api'
const path = '/stations/S1/production/tasks'
const at = '2026-11-02T12:00:00+08:00'
function task(id = 'prod-identical-1'): ProductionTask {
  return {
    id,
    stationId: 'S1',
    title: '虚构班组记录',
    planId: 'S1-PP1',
    planName: '虚构生产方案',
    category: '记录',
    cycle: '每月',
    startDate: '2026-11-02',
    endDate: '2026-11-03',
    version: 1,
    status: 'assigned',
    result: '',
    itemResults: {},
    items: [
      { id: 'note', type: 'text', label: '虚构摘录' },
      { id: 'count', type: 'integer', label: '虚构份数', min: 2, max: 5 },
      { id: 'check', type: 'choice', label: '虚构结论', options: ['齐全', '待补'] },
    ],
    history: [{ at, role: 'operator', action: 'assign', note: '虚构生产方案' }],
  }
}
const entry = { note: '虚构说明', values: { note: '虚构摘录甲', count: '2', check: '齐全' } }
const result = { note: '虚构摘录甲', count: 2, check: '齐全' }
function submitted(row = task(), note = entry.note): ProductionTask {
  return {
    ...row,
    status: 'submitted',
    version: row.version + 1,
    result: note,
    itemResults: result,
    history: [...row.history, { action: 'submit', role: 'operator', note, at, itemResults: result }],
  }
}
function reviewed(row: ProductionTask, action: 'archive' | 'return'): ProductionTask {
  return {
    ...row,
    version: row.version + 1,
    status: action === 'archive' ? 'archived' : 'returned',
    history: [...row.history, { action, role: 'reviewer', at, note: '虚构审核意见' }],
  }
}
function pending() {
  let finish!: (value: Response) => void
  let fail!: (error: Error) => void
  const result = new Promise<Response>((resolve, reject) => {
    finish = resolve
    fail = reject
  })
  return { result, finish, fail }
}
const root = document.body.appendChild(document.createElement('div'))
const q = <T extends HTMLElement = HTMLElement>(selector: string) => {
  const el = root.querySelector<T>(selector)
  if (!el) throw Error(`未找到 ${selector}`)
  return el
}
const current = () => q<HTMLTextAreaElement>('textarea[aria-label=执行说明]')
const button = (name: string) => {
  const el = [...root.querySelectorAll('button')].find(el => el.textContent?.trim() === name)
  if (!el) throw Error(`未找到 ${name}`)
  return el
}
const click = (name: string) => act(() => button(name).click())
const wait = (value: string) => vi.waitFor(() => expect(root.textContent).toContain(value), { interval: 5 })
const fill = (selector: string, value: string) =>
  act(() => {
    const el = q<HTMLInputElement>(selector)
    el.value = value
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
const requests = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()
const writes = () => requests.mock.calls.filter(([, init]) => init.method === 'POST')
let rows: ProductionTask[]
const json = (data: unknown, status = 200) => Response.json(data, { status })
const sites = () => json([{ id: 'S1', name: '虚构一站' }])
function nextProductionList(response: Response | Promise<Response>) {
  requests.mockResolvedValueOnce(sites()).mockReturnValueOnce(Promise.resolve(response))
}
beforeEach(() => {
  rows = [task(), task('prod-identical-2')]
  requests.mockReset().mockImplementation(async url => {
    const endpoint = url.slice(base.length)
    if (endpoint === '/stations') return sites()
    if (endpoint === '/stations/S1/tasks') return json([])
    if (endpoint === path) return json(rows)
    for (const row of rows) if (endpoint === `${path}/${row.id}`) return json(row)
    return json({}, 404)
  })
  vi.stubGlobal('fetch', requests)
})
const unmount = () => act(() => render(null, root))
afterEach(async () => {
  await unmount()
  vi.unstubAllGlobals()
  localStorage.clear()
  sessionStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})
async function start() {
  const previous = requests.mock.calls.length
  await act(() => render(<App />, root))
  await wait('暂无巡检任务')
  expect(requests.mock.calls.slice(previous).some(([url]) => url.includes('/production'))).toBe(false)
}
async function list() {
  await start()
  await click('生产待办')
  await wait('prod-identical-1')
}
async function open(index = 0) {
  await act(() => {
    root.querySelectorAll<HTMLButtonElement>('.production .row')[index].click()
  })
  await vi.waitFor(() => expect(q('.task-head code').textContent).toBe(`#${rows[index].id}`), { interval: 5 })
}
async function typeReport() {
  await fill('textarea[aria-label=执行说明]', entry.note)
  await fill('textarea[aria-label=虚构摘录]', entry.values.note)
  await fill('input[aria-label=虚构份数]', entry.values.count)
  await act(() => q<HTMLInputElement>('input[value=齐全]').click())
}

it.each([2, undefined])('同题同日工单在列表、详情与提交确认区分方案版号 %s', async planVersion => {
  rows[0].planVersion = 1
  rows[0].history[0].planVersion = 1
  if (planVersion !== undefined) {
    rows[1].planVersion = planVersion
    rows[1].history[0].planVersion = planVersion
  }
  const label = planVersion === undefined ? '工单第 1 版 · 方案版本未记录' : '工单第 1 版 · 方案第 2 版'
  await list()
  const cards = root.querySelectorAll('.production .row')
  expect(cards[0].textContent).toContain('工单第 1 版 · 方案第 1 版')
  expect(cards[1].textContent).toContain(label)
  expect(cards[1].querySelector('code')?.textContent).toBe(`#${rows[1].id}`)
  await open(1)
  expect(q('.task-head').textContent).toContain(label)
  await typeReport()
  await click('提交执行结果')
  expect(q('dialog.execution-confirm').textContent).toContain(label)
  expect(q('dialog.execution-confirm code').textContent).toBe(`#${rows[1].id}`)
  await click('取消')
  expect(writes()).toHaveLength(0)
})

it('演示生产与巡检始终请求同一配置，原服务同号生产草稿不会串到独立库', async () => {
  vi.stubEnv('VITE_IDENTITY_MODE', 'demo')
  vi.stubEnv('VITE_API_BASE', base)
  new ProductionDrafts().save(rows[0], entry)
  const isolated = 'http://127.0.0.1:8101/api'
  vi.stubEnv('VITE_API_BASE', `${isolated}/`)
  await list()
  expect(requests.mock.calls.map(([url]) => url)).toContain(isolated + path)
  expect(requests.mock.calls.every(([url]) => url.startsWith(`${isolated}/stations`))).toBe(true)
  expect(new ProductionDrafts().read(rows[0])).toBeUndefined()
  new ProductionDrafts().save(rows[0], { ...entry, note: '虚构异端口' })
  await unmount()
  vi.stubEnv('VITE_API_BASE', isolated)
  expect(new ProductionDrafts().read(rows[0])?.note).toBe('虚构异端口')
  vi.stubEnv('VITE_API_BASE', undefined)
  expect(new ProductionDrafts().read(rows[0])?.note).toBe(entry.note)
})

it('执行项以工单快照为准，整数字符串按闭区间转换，不以说明代填文本', () => {
  for (const count of ['', ' ', '-2', '1', '6', '2.0', '2e0', '2元', '2\n3']) {
    expect(submission(task(), { ...entry, values: { ...entry.values, count } })).toBeUndefined()
  }
  expect(submission(task(), entry)?.itemResults).toEqual(result)
  expect(submission(task(), { ...entry, values: { ...entry.values, count: '5' } })?.itemResults.count).toBe(5)
  for (const fields of [{ note: ' ' }, { note: '甲'.repeat(1001) }, { check: '其他' }])
    expect(submission(task(), { ...entry, values: { ...entry.values, ...fields } })).toBeUndefined()
  expect(submission(task(), { ...entry, note: ' ' })).toBeUndefined()
})

it('执行说明和文本项按服务空白规则处理，保留首尾字节序标记，按去空白前的码点数限长', async () => {
  const space = '\u0085\u001c\u001d\u001e\u001f\u3000 '
  const mark = '\ufeff'
  const padded = `${space + mark} 虚构记录 ${mark}${space}`
  const expected = `${mark} 虚构记录 ${mark}`
  const build = (note: string, value: string) => submission(task(), { note, values: { ...entry.values, note: value } })
  expect(build(padded, padded)).toMatchObject({ note: expected, itemResults: { note: expected } })
  expect(build(mark, mark)).toMatchObject({ note: mark, itemResults: { note: mark } })
  const full = String.fromCodePoint(0x20000).repeat(1000)
  expect(build(full, full)).toMatchObject({ note: full, itemResults: { note: full } })
  for (const invalid of [space, `\u0085${full}`, `${full} `, mark + full]) {
    expect(build(invalid, entry.note)).toBeUndefined()
    expect(build(entry.note, invalid)).toBeUndefined()
  }
  await list()
  await open()
  await typeReport()
  await fill('textarea[aria-label=执行说明]', space)
  expect(button('提交执行结果').disabled).toBe(true)
  await fill('textarea[aria-label=执行说明]', full)
  await fill('textarea[aria-label=虚构摘录]', space)
  expect(button('提交执行结果').disabled).toBe(true)
  await fill('textarea[aria-label=虚构摘录]', full)
  expect(button('提交执行结果').disabled).toBe(false)
  expect(root.textContent).toContain('1000 / 1000')
  await fill('textarea[aria-label=执行说明]', `${full} `)
  expect(button('提交执行结果').disabled).toBe(true)
})

it('无法唯一定位的工单整批拒收，详情和提交严格核对当前单', async () => {
  const signal = new AbortController().signal
  const bad = { ...task('bad'), items: [] }
  for (const row of [null, {}, { ...bad, stationId: 'S2' }, { ...bad, id: '' }, { ...bad, id: '../wrong' }]) {
    await expect(productionList(async () => [task(), row], signal)).rejects.toThrow('不符')
  }
  await expect(productionList(async () => [task(), task()], signal)).rejects.toThrow('重复')
  await expect(productionList(async () => [bad, task(bad.id)], signal)).rejects.toThrow('重复')
  await expect(productionList(async () => [bad, bad], signal)).rejects.toThrow('重复')
  await expect(productionDetail(async () => task('other'), task().id, signal)).rejects.toThrow('不符')
  const call = vi.fn<ProductionRequest>()
  await expect(submitExecution(call, { ...task(), stationId: 'S2' }, entry, signal)).rejects.toThrow('不符')
  await expect(submitExecution(call, bad, entry, signal)).rejects.toThrow('不符')
  expect(call).not.toHaveBeenCalled()
})

it('本站逐条核对执行项、流转和逐轮结果，旧单不依赖新字段，详情仍拒绝坏单', async () => {
  const signal = new AbortController().signal
  const old = task('old')
  const sent = submitted()
  const again = submitted(reviewed(sent, 'return'))
  for (const bad of [
    { ...task(), history: null },
    { ...task(), version: 2 },
    { ...task(), itemsIncomplete: true },
    { ...task(), itemsIncomplete: 'false' },
    { ...task(), items: [] },
    { ...task(), startDate: '2026-11-31' },
    { ...task(), items: [{ ...task().items[0], min: 0 }] },
    { ...task(), items: [{ ...task().items[0], label: ' 虚构摘录 ' }] },
    { ...task(), history: [{ ...task().history[0], itemResults: {} }] },
    { ...sent, itemResults: { ...result, count: false } },
    { ...sent, itemResults: { ...result, count: 4 } },
    { ...sent, result: '虚构矛盾' },
    {
      ...again,
      history: again.history.map((e, i) => (i === 1 ? { ...e, itemResults: { ...result, note: ' 多余空白' } } : e)),
    },
  ]) {
    expect(await productionList(async () => [bad, old], signal)).toEqual([old])
    await expect(productionDetail(async () => bad, bad.id, signal)).rejects.toThrow('不符')
  }
  expect(submission({ ...old, itemsIncomplete: true }, entry)).toBeUndefined()
})

it('刷新遇到当前单异常或消失，撤下表单，保留对应草稿，恢复后须重选', async () => {
  await list()
  await open()
  await typeReport()
  const [first, second] = rows
  const saved = new ProductionDrafts().read(first)
  const before = requests.mock.calls.length
  rows = [{ ...first, items: [] }, second]
  await click('刷新')
  await wait('已隔离 1 张异常工单')
  expect(root.querySelector('.sheet, [aria-current=true]')).toBeNull()
  expect(requests.mock.calls.slice(before).map(([url]) => url)).toEqual([`${base}/stations`, base + path])
  expect(new ProductionDrafts().read(first)).toEqual(saved)
  await click('待执行')
  await fill('input[type=search]', first.id)
  expect(root.querySelector('.row')).toBeNull()
  await act(() => q<HTMLButtonElement>('[aria-label=清空生产搜索]').click())
  await act(() => q<HTMLButtonElement>('.row').click())
  await wait('执行说明')
  expect(current().value).toBe('')
  await fill('textarea[aria-label=执行说明]', '虚构乙稿')
  rows = [first]
  await click('刷新')
  await wait('原稿仍保留')
  expect(root.querySelector('.sheet, [aria-current=true], .production-issues')).toBeNull()
  await open()
  expect(current().value).toBe(entry.note)
  expect(new ProductionDrafts().read(second)?.note).toBe('虚构乙稿')
  expect(writes()).toHaveLength(0)
})

it('全是异常单时展示实际数量与原因，重新读取恢复正常', async () => {
  const healthy = rows
  rows = rows.map(t => ({ ...t, history: [] }))
  await list()
  await wait('已隔离 2 张异常工单')
  expect(root.textContent).toContain('流转')
  expect(root.textContent).not.toContain('暂无已下达')
  expect(root.querySelector('.row, .sheet')).toBeNull()
  rows = healthy
  await click('刷新')
  await wait(healthy[0].title)
  expect(root.querySelector('.production-issues')).toBeNull()
  await open()
})

it('清单慢刷新时改选，须重新核对目标，迟到的旧清单不能恢复失效选择', async () => {
  await list()
  await open()
  await typeReport()
  const slow = pending()
  nextProductionList(slow.result)
  await click('刷新')
  await vi.waitFor(() => expect(requests.mock.calls.at(-1)?.[0]).toBe(base + path), { interval: 5 })
  const signal = requests.mock.calls.at(-1)?.[1].signal
  const before = requests.mock.calls.length
  const previous = rows
  rows = [rows[0], { ...rows[1], itemsIncomplete: true }]
  await act(() => root.querySelectorAll<HTMLButtonElement>('.row')[1].click())
  await wait('已隔离 1 张异常工单')
  expect(signal?.aborted).toBe(true)
  await act(async () => {
    slow.finish(json(previous))
    await slow.result
  })
  expect(requests.mock.calls.slice(before).map(([url]) => url)).toEqual([`${base}/stations`, base + path])
  expect(root.querySelectorAll('.row')).toHaveLength(1)
  expect(root.querySelector('.sheet, [aria-current=true]')).toBeNull()
  expect(q('.production-issues').textContent).toContain(rows[1].id)
  await open()
  expect(current().value).toBe(entry.note)
  expect(button('提交执行结果').disabled).toBe(false)
  expect(writes()).toHaveLength(0)
})

it.each(['跨站', '重复', '缺号', '错误格式', '无法解析'])(
  '清单刷新%s时整批撤下，不留可选行，重新核实后可续填',
  async kind => {
    await list()
    await open()
    await typeReport()
    const damaged = { ...task('bad'), items: [] }
    const invalid =
      kind === '跨站' ? { ...damaged, stationId: 'S2' } : { ...damaged, id: kind === '重复' ? rows[0].id : '' }
    nextProductionList(kind === '无法解析' ? new Response('[') : json(kind === '错误格式' ? {} : [...rows, invalid]))
    await click('刷新')
    await wait('重新读取')
    expect(root.querySelector('.sheet, .row, .production-issues')).toBeNull()
    expect(root.textContent).not.toContain(rows[0].title)
    await click('重新读取')
    await wait(rows[0].title)
    expect(root.querySelector('.sheet, [aria-current=true]')).toBeNull()
    await open()
    expect(current().value).toBe(entry.note)
    expect(writes()).toHaveLength(0)
  },
)

it('预审核实申请、工单与原日期，调期后仍能对应，待批及互换关联号均拒绝', async () => {
  const signal = new AbortController().signal
  const snapshot = { ...task(), planVersion: 1 }
  const row: ProductionTask = {
    ...snapshot,
    approvalRequestId: 'req',
    version: 2,
    endDate: '2026-11-09',
    history: [
      { ...snapshot.history[0], role: 'reviewer', approvalRequestId: 'req', planVersion: 1 },
      {
        action: 'reschedule',
        role: 'operator',
        note: '虚构调期',
        at,
        before: { startDate: snapshot.startDate, endDate: snapshot.endDate },
        after: { startDate: snapshot.startDate, endDate: '2026-11-09' },
      },
    ],
  }
  const proposal = { ...snapshot, action: 'submit', role: 'operator', status: 'pending', taskId: null }
  const decision = { ...snapshot, action: 'approve', status: 'approved', role: 'reviewer', taskId: row.id, version: 2 }
  const approved = { ...decision, id: 'req', history: [proposal, decision] }
  const read = (changes: object) =>
    productionDetail(async route => (route.startsWith('tasks/') ? row : { ...approved, ...changes }), row.id, signal)
  await expect(read({})).resolves.toEqual(row)
  for (const patch of [
    { status: 'pending' },
    { taskId: 'other' },
    { stationId: 'S2' },
    { id: 'other' },
    { items: [] },
    { endDate: row.endDate },
    { history: [{ ...proposal, taskId: row.id }, decision] },
    { history: [{ ...proposal, taskId: 'other' }, decision] },
    { history: [{ ...proposal, taskId: undefined }, decision] },
    { history: [proposal, { ...decision, taskId: 'other' }] },
  ]) {
    await expect(read(patch)).rejects.toThrow('预审')
  }
  const first = { ...proposal, planId: 'earlier', endDate: '2026-11-04' }
  const history = [
    first,
    { ...first, version: 2, role: 'reviewer', action: 'return', status: 'returned' },
    { ...proposal, version: 3, action: 'resubmit' },
    { ...decision, version: 4 },
  ]
  const reread = (index: number, changes: object) =>
    read({ version: 4, history: history.map((event, i) => (i === index ? { ...event, ...changes } : event)) })
  await expect(reread(0, {})).resolves.toEqual(row)
  for (const index of [0, 1, 2, 3]) {
    for (const mismatch of [
      { taskId: 'other' },
      { version: index + 2 },
      { role: index % 2 ? 'operator' : 'reviewer' },
      { status: index % 2 ? 'pending' : 'approved' },
      { action: index === 0 ? 'resubmit' : 'submit' },
    ])
      await expect(reread(index, mismatch)).rejects.toThrow('预审')
  }
  await expect(read({ version: 3, history: [first, history[2], history[3]] })).rejects.toThrow('预审')
})

it.each([403, 404])('生产列表响应 %i 清楚提示，旧服务和无权限均不影响巡检', async status => {
  await start()
  nextProductionList(json({}, status))
  await click('生产待办')
  await wait(status === 403 ? '无本站生产任务权限' : '未提供生产任务')
  expect(root.querySelector('.row')).toBeNull()
  await click('巡检任务')
  await wait('暂无巡检任务')
  expect(writes()).toHaveLength(0)
})

it('清单实际显示完整号，慢读被更晚的选单中止，筛选、离开与重打开不混用', async () => {
  await list()
  const slow = pending()
  requests.mockReturnValueOnce(slow.result)
  await act(() => q<HTMLButtonElement>('.production .row').click())
  const signal = requests.mock.calls.at(-1)?.[1].signal
  await open(1)
  expect(signal?.aborted).toBe(true)
  await fill('textarea[aria-label=执行说明]', '虚构乙稿')
  await act(async () => {
    slow.finish(json(rows[0]))
    await slow.result
  })
  expect(current().value).toBe('虚构乙稿')
  await fill('input[type=search]', 'prod-identical-1')
  expect(root.querySelector('.sheet')).toBeNull()
  await open()
  expect(current().value).toBe('')
  await fill('textarea[aria-label=执行说明]', '虚构甲稿')
  await click('巡检任务')
  await click('生产待办')
  await wait('prod-identical-2')
  await open(1)
  expect(current().value).toBe('虚构乙稿')
  expect(writes()).toHaveLength(0)
})

it.each(['超时', '错号', '结果错位', '时间错位', '冲突'])(
  '明确确认只写一次，%s 后只读回查，同内容不足以确认本人提交或清稿',
  async kind => {
    await list()
    await open()
    await typeReport()
    await click('提交执行结果')
    expect(writes()).toHaveLength(0)
    expect(q('dialog').textContent).toContain(rows[0].id)
    await click('取消')
    await click('提交执行结果')
    const sending = pending()
    requests.mockReturnValueOnce(sending.result)
    const confirm = button('确认提交')
    await act(() => {
      confirm.click()
      confirm.click()
    })
    expect(writes()).toHaveLength(1)
    expect(writes()[0][0]).toBe(`${base}${path}/${rows[0].id}/actions`)
    expect(JSON.parse(String(writes()[0][1].body))).toEqual({
      action: 'submit',
      note: entry.note,
      itemResults: result,
      version: 1,
    })
    expect(button('巡检任务').disabled).toBe(true)
    rows[0] = submitted()
    if (kind === '超时') sending.fail(new DOMException('模拟超时', 'TimeoutError'))
    else if (kind === '冲突') sending.finish(json({}, 409))
    else if (kind === '错号') sending.finish(json({ ...rows[0], id: rows[1].id }))
    else if (kind === '时间错位') {
      const other = submitted()
      other.history[1].at = '2026-11-02T12:00:01+08:00'
      sending.finish(json(other))
    } else sending.finish(json({ ...rows[0], itemResults: { ...result, count: 3 } }))
    await wait('只读回查')
    expect(current().value).toBe(entry.note)
    expect(button('提交执行结果').disabled).toBe(true)
    await click('只读回查')
    await wait('执行结果已提交')
    expect(writes()).toHaveLength(1)
    const drafts = new ProductionDrafts()
    const held = drafts.read(rows[0])
    expect(held).toMatchObject({ ...entry, version: 1, pending: kind !== '冲突' })
    expect(q('.old-draft').textContent).toContain(entry.note)
    expect(q('.old-draft').textContent).toContain(entry.values.note)
    expect(root.textContent).not.toContain('已核对本次提交')
    expect(q('.old-draft').textContent).toContain('第 2 版已记录相同内容，无法确认提交人')
    expect(root.querySelector('.production-fields')).toBeNull()
    await click('清除对照稿')
    await click('取消')
    expect(drafts.read(rows[0])).toEqual(held)
    await click('清除对照稿')
    expect(q('dialog').textContent).toContain('第 1 版')
    await click('确认清除')
    expect(drafts.read(rows[0])).toBeUndefined()
    expect(root.querySelector('.old-draft')).toBeNull()
    expect(writes()).toHaveLength(1)
  },
)

it('未收回执的原稿跨退回和归档独立保留，本轮正常回执只清本轮', async () => {
  rows = [task()]
  await list()
  await open()
  await typeReport()
  await fill('textarea[aria-label=执行说明]', '  虚构说明  ')
  await fill('input[aria-label=虚构份数]', '002')
  await click('提交执行结果')
  requests.mockRejectedValueOnce(new TypeError('虚构回执未送达'))
  await click('确认提交')
  await wait('只读回查')
  rows[0] = reviewed(submitted(), 'return')
  await click('只读回查')
  await wait('无法确认提交人')
  expect(q('.old-draft').textContent).toContain('002')
  expect(q<HTMLInputElement>('input[aria-label=虚构份数]').value).toBe('2')
  expect(current().value).toBe(entry.note)
  expect(button('重新提交').disabled).toBe(false)
  await fill('textarea[aria-label=执行说明]', '虚构修订')
  const drafts = new ProductionDrafts()
  expect(drafts.read(rows[0])).toMatchObject({
    version: 3,
    note: '虚构修订',
    retained: [{ version: 1, note: '  虚构说明  ', pending: true }],
  })
  await unmount()
  await list()
  await open()
  expect(current().value).toBe('虚构修订')
  expect(q('.old-draft').textContent).toContain('无法确认提交人')
  await click('重新提交')
  rows[0] = submitted(rows[0], '虚构修订')
  requests.mockResolvedValueOnce(json(rows[0]))
  await click('确认提交')
  await wait('执行结果已提交')
  expect(drafts.read(rows[0])).toMatchObject({ version: 1, pending: true })
  expect(q('.readback').textContent).toContain('虚构修订')
  rows[0] = reviewed(rows[0], 'archive')
  await click('刷新工单')
  await wait('执行结果已归档')
  expect(q('.old-draft').textContent).toContain('第 2 版已记录相同内容，无法确认提交人')
  expect(q('.readback').textContent).toContain('虚构修订')
  expect(writes()).toHaveLength(2)
  await click('清除对照稿')
  await click('确认清除')
  expect(localStorage.length).toBe(0)
  expect(writes()).toHaveLength(2)
})

it('多轮未收回执互相独立，清除指定原稿保留在填稿和另一轮原稿', () => {
  const a = new ProductionDrafts('虚构甲')
  const b = new ProductionDrafts('虚构乙')
  const first = a.save(task(), entry, undefined, true)
  const second = reviewed(submitted(), 'return')
  const again = a.save(second, { ...entry, note: '虚构第二轮' }, first, true)
  const third = reviewed(submitted(second, '虚构第二轮'), 'return')
  const saved = a.save(third, { ...entry, note: '虚构第三轮' }, again)
  expect(a.read(third)?.retained?.map(copy => copy.version)).toEqual([1, 3])
  expect(a.remove(saved, 3)).toBe(true)
  expect(a.read(third)).toMatchObject({ note: '虚构第三轮', version: 5, retained: [{ version: 1, note: entry.note }] })
  expect(a.remove(saved, 1)).toBe(false)
  expect(b.read(third)).toBeUndefined()
})

it('保存成功但详情返回不同号时保稿，重开只读核实原轮次，不发第二次提交', async () => {
  await list()
  await open()
  await typeReport()
  await click('提交执行结果')
  const saved = submitted()
  requests.mockResolvedValueOnce(json(saved)).mockResolvedValueOnce(json(rows[1]))
  await click('确认提交')
  await wait('只读回查')
  expect(localStorage.length).toBe(1)
  await unmount()
  rows[0] = {
    ...saved,
    version: 3,
    status: 'returned',
    history: [...saved.history, { action: 'return', role: 'reviewer', at, note: '虚构退回' }],
  }
  await list()
  await open()
  expect(current().value).toBe(entry.note)
  expect(localStorage.length).toBe(0)
  expect(button('重新提交').disabled).toBe(false)
  expect(writes()).toHaveLength(1)
})

it('异站无权限时撤下工单，重新核准后可按站和完整工单号恢复', async () => {
  await list()
  await open()
  await typeReport()
  nextProductionList(json({}, 403))
  await click('刷新')
  await wait('无本站生产任务权限')
  expect(root.querySelector('.sheet, .row')).toBeNull()
  await click('重新读取')
  await wait('prod-identical-1')
  await open()
  expect(current().value).toBe(entry.note)
})

it('生产存储按操作人隔离，迟到的确认不能清除同单后写入的草稿', () => {
  const a = new ProductionDrafts('虚构甲')
  const b = new ProductionDrafts('虚构乙')
  const original = a.save(task(), entry)
  expect(b.read(task())).toBeUndefined()
  const next = a.save(task(), { ...entry, note: '虚构甲补稿' }, original)
  expect(a.remove(original)).toBe(false)
  expect(a.read(task())).toEqual(next)
  expect(localStorage.length).toBe(0)
  expect(sessionStorage.length).toBe(1)
})

it('舍弃时对方已有新稿，回查前不再标记旧内容已保存', async () => {
  await list()
  await open()
  await typeReport()
  await click('舍弃草稿')
  const other = new ProductionDrafts()
  const fresh = other.save(rows[0], { ...entry, note: '虚构已变更' }, other.read(rows[0]))
  await click('确认舍弃')
  expect(root.textContent).not.toContain('已保存本机草稿')
  expect(other.read(rows[0])).toEqual(fresh)
  await click('只读回查')
  await wait('已连接')
  expect(current().value).toBe('虚构已变更')
  expect(writes()).toHaveLength(0)
})

it.each(['getItem', 'setItem'] as const)('生产稿 %s 失败后恢复，仍能续写未被改动的原稿', async method => {
  await list()
  await open()
  await typeReport()
  const store = localStorage
  vi.stubGlobal('localStorage', {
    getItem: store.getItem.bind(store),
    setItem: store.setItem.bind(store),
    [method]: () => { throw new DOMException('denied') },
  })
  await fill('textarea[aria-label=执行说明]', '虚构暂存')
  vi.stubGlobal('localStorage', store)
  expect(root.textContent).toContain('仅暂存本页，请勿关闭')
  expect(root.textContent).not.toContain('其他页面')
  expect(new ProductionDrafts().read(rows[0])?.note).toBe(entry.note)
  await fill('textarea[aria-label=执行说明]', '虚构恢复保存')
  expect(new ProductionDrafts().read(rows[0])?.note).toBe('虚构恢复保存')
  expect(writes()).toHaveLength(0)
})

it('同一页面连续输入不误判为其他页面改稿', async () => {
  await list()
  await open()
  await act(() => {
    for (const text of ['虚构初记', '虚构续记']) {
      current().value = text
      current().dispatchEvent(new Event('input', { bubbles: true }))
    }
  })
  expect(root.textContent).not.toContain('其他页面')
  expect(new ProductionDrafts().read(rows[0])?.note).toBe('虚构续记')
})

it('他页修改退回稿后，本页解除冲突仍能读到他页新稿和待核的持久旧轮', async () => {
  const other = new ProductionDrafts()
  const first = other.save(rows[0], entry, undefined, true)
  rows[0] = reviewed(submitted(), 'return')
  const next = other.save(rows[0], { ...entry, note: '虚构退回稿' }, first)
  await list()
  await open()
  await click('重新提交')
  const changed = other.save(rows[0], { ...entry, note: '虚构另一页新版' }, next)
  await click('确认提交')
  expect(writes()).toHaveLength(0)
  await click('舍弃本页修改')
  await click('确认舍弃')
  await click('只读回查')
  await wait('已连接')
  expect(current().value).toBe(changed.note)
  expect(q('.old-draft').textContent).toContain('保留了第 1 版草稿')
  expect(new ProductionDrafts().read(rows[0])?.retained?.[0]).toMatchObject({ note: entry.note, pending: true })
  expect(writes()).toHaveLength(0)
})

it('确认时无法读取原存稿不发送旧值，恢复后回查能识别已被清除', async () => {
  await list()
  await open()
  await typeReport()
  await click('提交执行结果')
  const store = localStorage
  const other = new ProductionDrafts()
  expect(other.remove(other.read(rows[0])!)).toBe(true)
  vi.stubGlobal('localStorage', { getItem: () => { throw new DOMException('denied') } })
  await click('确认提交')
  vi.stubGlobal('localStorage', store)
  expect(writes()).toHaveLength(0)
  expect(root.textContent).toContain('无法核对原存稿')
  expect(current().value).toBe(entry.note)
  await click('只读回查')
  await wait('其他页面')
  expect(localStorage.length).toBe(0)
  expect(writes()).toHaveLength(0)
})

function denyProductionRead() {
  const storage = localStorage
  vi.stubGlobal('localStorage', {
    getItem: () => { throw new DOMException('denied') },
    setItem: storage.setItem.bind(storage),
    removeItem: storage.removeItem.bind(storage),
  })
  return () => vi.stubGlobal('localStorage', storage)
}

function savedRounds() {
  const drafts = new ProductionDrafts()
  const first = drafts.save(rows[0], entry, undefined, true)
  rows[0] = reviewed(submitted(), 'return')
  drafts.save(rows[0], { ...entry, note: '虚构本轮修改' }, first)
  return JSON.stringify(localStorage)
}

it.each(['首次打开', '已读后刷新'])('%s生产存稿读取失败，不能回落至上轮结果，恢复后只读回查', async phase => {
  const before = savedRounds()
  await list()
  if (phase === '已读后刷新') await open()
  const restore = denyProductionRead()
  if (phase === '首次打开') await act(() => q<HTMLButtonElement>('.production .row').click())
  else await click('刷新')
  await wait('无法读取本机生产草稿')
  if (phase === '已读后刷新') {
    expect(current().value).toBe('虚构本轮修改')
    expect(button('重新提交').disabled).toBe(true)
    expect(current().disabled).toBe(true)
  } else expect(root.querySelector('.production-fields')).toBeNull()
  restore()
  await click('只读回查')
  await wait('已连接')
  expect(current().value).toBe('虚构本轮修改')
  expect(q('.old-draft').textContent).toContain('保留了第 1 版草稿')
  expect(button('重新提交').disabled).toBe(false)
  expect(JSON.stringify(localStorage)).toBe(before)
  expect(writes()).toHaveLength(0)
})

it('生产退回单原先无稿，最后确认时读失败不发请求，恢复后可手动提交', async () => {
  rows[0] = reviewed(submitted(), 'return')
  await list()
  await open()
  await click('重新提交')
  const restore = denyProductionRead()
  await click('确认提交')
  restore()
  expect(writes()).toHaveLength(0)
  expect(root.textContent).toContain('无法核对原存稿')
  expect(current().value).toBe(entry.note)
  expect(localStorage.length).toBe(0)
  await click('只读回查')
  await wait('已连接')
  expect(writes()).toHaveLength(0)
  await click('重新提交')
  rows[0] = submitted(rows[0])
  requests.mockResolvedValueOnce(json(rows[0]))
  await click('确认提交')
  await wait('已核对本次提交')
  expect(writes()).toHaveLength(1)
})

it.each(['读失败再确认', '他页清空后续写'])('清除本页一份对照稿，%s仍保护存稿', async mode => {
  const before = savedRounds()
  await list()
  await open()
  const restore = denyProductionRead()
  await fill('textarea[aria-label=执行说明]', '虚构继续填写')
  await click('清除对照稿')
  await click('确认清除')
  expect(root.querySelector('.old-draft')).toBeNull()
  expect(root.textContent).toContain('未改动本机存稿')
  expect(current().value).toBe('虚构继续填写')
  if (mode === '读失败再确认') {
    await click('重新提交')
    await click('确认提交')
    restore()
    expect(root.textContent).toContain('无法核对原存稿')
    expect(JSON.stringify(localStorage)).toBe(before)
    await click('只读回查')
    await wait('已连接')
    expect(current().value).toBe('虚构继续填写')
    expect(button('重新提交').disabled).toBe(false)
  } else {
    restore()
    const other = new ProductionDrafts()
    expect(other.remove(other.read(rows[0])!, 1)).toBe(true)
    expect(other.remove(other.read(rows[0])!, 3)).toBe(true)
    await fill('textarea[aria-label=执行说明]', '虚构再次填写')
    expect(localStorage.length).toBe(0)
    expect(root.textContent).toContain('其他页面')
    expect(button('重新提交').disabled).toBe(true)
  }
  expect(writes()).toHaveLength(0)
})
