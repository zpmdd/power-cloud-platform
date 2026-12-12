// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { render } from 'preact'
import { act } from 'preact/test-utils'
import { App } from '../src/App'
import { readDrafts } from '../src/drafts'
import type { Task } from '../src/tasks'

// 所有输入、任务与时间均为虚构样例。
function assigned(id = 'demo01', title = '逆变器巡检'): Task {
  return {
    id, stationId: 'S1', planId: 'S1-P1', title, status: 'assigned', result: '', version: 1,
    history: [{ action: 'assign', role: 'operator', at: '2026-11-20T08:10:00+08:00', note: title }],
  }
}

function transition(task: Task, action: 'submit' | 'return' | 'archive', note: string): Task {
  return {
    ...task,
    version: task.version + 1,
    status: action === 'submit' ? 'submitted' : action === 'return' ? 'returned' : 'archived',
    result: action === 'submit' ? note : task.result,
    history: [...task.history, {
      action, note, at: '2026-11-20T09:30:00+08:00', role: action === 'submit' ? 'operator' : 'reviewer',
    }],
  }
}

const root = document.createElement('div')
document.body.append(root)
const api = 'http://127.0.0.1:8100/api/stations'
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status })
const request = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()
const posts = () => request.mock.calls.filter(([, init]) => init.method === 'POST')
const text = () => root.textContent!
const editor = () => root.querySelector('textarea')!
const button = (label: string) => [...root.querySelectorAll('button')].find(btn => btn.textContent?.includes(label))!
const contains = (value: string) => vi.waitFor(() => expect(text()).toContain(value), { interval: 5 })
let tasks: Task[]

async function mount() {
  await act(() => { render(<App />, root) })
  await vi.waitFor(() => expect(root.querySelector('.connection')?.textContent).not.toBe('连接中'), { interval: 5 })
}
const unmount = () => act(() => { render(null, root) })
const click = (label: string) => act(() => { button(label).click() })
function type(value: string, field: HTMLInputElement | HTMLTextAreaElement = editor()) {
  return act(() => {
    field.value = value
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

beforeEach(() => {
  tasks = [assigned()]
  request.mockReset().mockImplementation(async (url, init) => {
    if (url === api) return json([{ id: 'S1', name: '晴川一站（虚构）' }])
    if (url === api + '/S1/tasks') return json(tasks)
    const i = tasks.findIndex(task => url === api + '/S1/tasks/' + task.id + '/actions')
    if (i < 0 || init.method !== 'POST') return json({ error: '未知请求' }, 404)
    const body = JSON.parse(String(init.body))
    if (body.version !== tasks[i].version) return json({ error: '记录已变更' }, 409)
    tasks[i] = transition(tasks[i], 'submit', body.note)
    return json(tasks[i])
  })
  vi.stubGlobal('fetch', request)
})

afterEach(async () => {
  await unmount()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  localStorage.clear()
})

it('直连 v1 固定使用 operator，空库等待派单，刷新、查找和筛选均不写服务', async () => {
  tasks = []
  await mount()
  expect(text()).toContain('暂无巡检任务')
  tasks = [assigned(), transition(assigned('demo02', '箱变巡检'), 'submit', '已记录')]
  await click('刷新任务')
  await contains('逆变器巡检')
  await type('#DEMO02', root.querySelector('input')!)
  expect(root.querySelector('h2')?.textContent).toBe('箱变巡检')
  await click('待处理')
  expect(text()).toContain('没有匹配的任务')
  await click('查看全部')
  expect(editor()).toBeTruthy()
  expect(posts()).toHaveLength(0)
  for (const [, init] of request.mock.calls) {
    expect(init.headers).toMatchObject({ 'X-Demo-Role': 'operator' })
  }
})

it('按任务恢复本机草稿，提交成功只清当前项，连续点击只提交一次', async () => {
  tasks.push(assigned('demo02', '箱变巡检'))
  await mount()
  await type('  A01 外观已检查  ')
  await click('箱变巡检')
  expect(editor().value).toBe('')
  await type('B02 已记录')
  await unmount()
  await mount()
  expect(editor().value).toBe('  A01 外观已检查  ')
  await act(() => { button('提交审核').click(); button('提交审核').click() })
  await contains('已提交，等待审核')
  expect(posts()).toHaveLength(1)
  const [url, init] = posts()[0]
  expect(url).toBe(api + '/S1/tasks/demo01/actions')
  expect(init.headers).toEqual({ 'X-Demo-Role': 'operator', 'Content-Type': 'application/json' })
  expect(JSON.parse(String(init.body))).toEqual({ action: 'submit', version: 1, note: 'A01 外观已检查' })
  expect([...readDrafts().drafts.keys()]).toEqual(['demo02'])
  await click('下一项待办')
  expect(editor().value).toBe('B02 已记录')
  await click('舍弃草稿')
  await click('确认舍弃')
  expect(editor().value).toBe('')
  expect(localStorage.length).toBe(0)
})

it('优先展示退回原因及上次结果，按新版本重填，空白及只含字段名不可提交', async () => {
  tasks.push(transition(transition(assigned('demo02'), 'submit', '初检'), 'return', '补充设备编号'))
  await mount()
  expect(text()).toContain('补充设备编号')
  expect(editor().value).toBe('初检')
  expect(editor().maxLength).toBe(1000)
  await type('   ')
  expect(button('重新提交').disabled).toBe(true)
  await click('设备编号')
  expect(button('重新提交').disabled).toBe(true)
  await type('初检，编号 A01')
  await click('重新提交')
  await contains('已提交，等待审核')
  expect(JSON.parse(String(posts()[0][1].body)).version).toBe(3)
  expect(editor()).toBeNull()
})

it('断网可以填写和重载草稿，联网不自动请求，手动重试只刷新，提交需另行点击', async () => {
  await mount()
  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
  await act(() => { window.dispatchEvent(new Event('offline')) })
  await type('离线记录')
  expect(text()).toContain('网络已断开')
  expect(button('提交审核').disabled).toBe(true)
  await unmount()
  await mount()
  expect(editor().value).toBe('离线记录')
  expect(text()).toContain('仅显示有本机草稿')
  online.mockReturnValue(true)
  await act(() => { window.dispatchEvent(new Event('online')) })
  expect(request).toHaveBeenCalledTimes(2)
  expect(button('提交审核').disabled).toBe(true)
  await click('手动重试')
  await contains('已连接')
  expect(posts()).toHaveLength(0)
  await click('提交审核')
  await contains('已提交，等待审核')
  expect(posts()).toHaveLength(1)
})

it('请求失败保留草稿，手动刷新后允许再次提交', async () => {
  await mount()
  await type('待核对的检查记录')
  request.mockRejectedValueOnce(new TypeError('offline'))
  await click('提交审核')
  await contains('提交结果尚未确认')
  expect(readDrafts().drafts.get('demo01')?.note).toBe('待核对的检查记录')
  expect(button('提交审核').disabled).toBe(true)
  await click('手动重试')
  await contains('已连接')
  expect(posts()).toHaveLength(1)
  await click('提交审核')
  await contains('已提交，等待审核')
  expect(posts()).toHaveLength(2)
  expect(localStorage.length).toBe(0)
})

it('服务实际写入、回执丢失时，只读取记录核对，不重发 POST', async () => {
  await mount()
  await type('设备 A03')
  request.mockImplementationOnce(async () => {
    tasks[0] = transition(tasks[0], 'submit', '设备 A03')
    throw new TypeError('offline')
  })
  await click('提交审核')
  await contains('提交结果尚未确认')
  expect(localStorage.length).toBe(1)
  await click('手动重试')
  await contains('已提交，等待审核')
  expect(localStorage.length).toBe(0)
  expect(posts()).toHaveLength(1)
})

it('冲突后保留不同的旧草稿，核对后可显式采用；归档记录只读', async () => {
  await mount()
  await type('本机记录')
  tasks[0] = transition(transition(tasks[0], 'submit', '其他记录'), 'return', '缺设备号')
  await click('提交审核')
  await contains('任务版本已变更')
  expect(editor().value).toBe('本机记录')
  await click('手动重试')
  await contains('旧版草稿')
  expect(editor().readOnly).toBe(true)
  expect(editor().value).toBe('其他记录')
  expect(button('重新提交').disabled).toBe(true)
  await click('采用草稿')
  expect(editor().value).toBe('本机记录')
  await type('本机记录，编号 B01')
  await click('重新提交')
  await contains('已提交，等待审核')
  tasks[0] = transition(tasks[0], 'archive', '确认')
  await click('刷新')
  await contains('审核通过，已归档')
  expect(editor()).toBeNull()
  expect(text()).toContain('本机记录，编号 B01')
  expect(posts()).toHaveLength(2)
})

it('刷新期间继续输入时，旧回执不应删除新草稿', async () => {
  await mount()
  await type('第一版')
  tasks[0] = transition(tasks[0], 'submit', '第一版')
  let finish!: (response: Response) => void
  request.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  await click('刷新')
  await type('第一版补记')
  finish(json([{ id: 'S1', name: '晴川一站（虚构）' }]))
  await contains('已提交，等待审核')
  expect(readDrafts().drafts.get('demo01')?.note).toBe('第一版补记')
  expect(text()).toContain('第一版补记')
})

it('存储写入失败时明确提示当前页暂存，仍可检查和提交', async () => {
  await mount()
  const storage = localStorage
  const setItem = vi.fn(() => { throw new DOMException('quota') })
  vi.stubGlobal('localStorage', { setItem, removeItem: vi.fn() })
  await type('临时记录')
  expect(setItem).toHaveBeenCalledOnce()
  expect(text()).toContain('仅暂存本页')
  expect(storage.length).toBe(0)
  await click('提交审核')
  await contains('已提交，等待审核')
  expect(tasks[0].result).toBe('临时记录')
})
