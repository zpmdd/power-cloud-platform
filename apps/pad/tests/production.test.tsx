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
function submitted(row = task()): ProductionTask {
  return {
    ...row,
    status: 'submitted',
    version: 2,
    result: entry.note,
    itemResults: result,
    history: [...row.history, { action: 'submit', role: 'operator', note: entry.note, at, itemResults: result }],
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
beforeEach(() => {
  rows = [task(), task('prod-identical-2')]
  requests.mockReset().mockImplementation(async url => {
    const endpoint = url.slice(base.length)
    if (endpoint === '/stations') return json([{ id: 'S1', name: '虚构一站' }])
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
  localStorage.clear()
  sessionStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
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

it('错站、错号、重复工单和错误流转均拦截，不能提交到巡检路径', async () => {
  const signal = new AbortController().signal
  for (const row of [
    { ...task(), stationId: 'S2' },
    { ...task(), history: null },
    { ...task(), version: 2 },
    { ...task(), items: [] },
  ]) {
    await expect(productionList(async () => [row], signal)).rejects.toThrow('不符')
  }
  await expect(productionList(async () => [task(), task()], signal)).rejects.toThrow('重复')
  await expect(productionDetail(async () => task('other'), task().id, signal)).rejects.toThrow('不符')
  const call = vi.fn<ProductionRequest>()
  await expect(submitExecution(call, { ...task(), stationId: 'S2' }, entry, signal)).rejects.toThrow('不符')
  expect(call).not.toHaveBeenCalled()
})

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
  const proposal = { ...snapshot, action: 'submit', role: 'operator', status: 'pending' }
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
    { history: [proposal, { ...decision, taskId: 'other' }] },
  ]) {
    await expect(read(patch)).rejects.toThrow('预审')
  }
})

it.each([403, 404])('生产列表响应 %i 清楚提示，旧服务和无权限均不影响巡检', async status => {
  await start()
  requests.mockResolvedValueOnce(json({}, status))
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

it.each(['超时', '错号', '结果错位', '冲突'])(
  '明确确认只写一次，%s 后只读回查，明确拒绝不因他人提交同内容清稿',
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
    else sending.finish(json({ ...rows[0], itemResults: { ...result, count: 3 } }))
    await wait('只读回查')
    expect(current().value).toBe(entry.note)
    expect(button('提交执行结果').disabled).toBe(true)
    await click('只读回查')
    await wait('执行结果已提交')
    expect(writes()).toHaveLength(1)
    expect(localStorage.length).toBe(kind === '冲突' ? 1 : 0)
    if (kind === '冲突') expect(q('.old-draft').textContent).toContain(entry.note)
    expect(root.querySelector('.production-fields')).toBeNull()
  },
)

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
  requests.mockResolvedValueOnce(json({}, 403))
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
