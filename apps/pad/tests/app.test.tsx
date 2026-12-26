// @vitest-environment happy-dom

import { createHash } from 'node:crypto'
import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { App } from '../src/App'
import { checkDraft, compatibleDraft, confirmed, readDrafts, writeDraft } from '../src/drafts'
import type { Answer } from '../src/inspection'
import * as samplePhotos from '../src/sample-photos'
import type { Task } from '../src/tasks'
import { pauseDecode, pickFile, sampleFile } from './local-file'
import { colorBlocks, jpeg, png } from './photo-samples'
import { answers, items } from './samples'

// 所有输入、任务与时间均为虚构样例。
function assigned(id = 'demo01', title = '逆变器巡检'): Task {
  return {
    id,
    stationId: 'S1',
    planId: 'S1-P1',
    title,
    status: 'assigned',
    result: '',
    version: 1,
    history: [{ action: 'assign', role: 'operator', at: '2026-11-20T08:10:00+08:00', note: title }],
  }
}

function structured(): Task {
  return { ...assigned(), planVersion: 5, plannedDate: '2026-11-25', inspectionItems: items, answers: [] }
}

function dailyTask(letter: string, plannedDate: string): Task {
  return { ...structured(), id: `abcde123${letter.repeat(24)}`, plannedDate }
}

function transition(task: Task, action: 'submit' | 'return' | 'archive', note: string, entries?: Answer[]): Task {
  return {
    ...task,
    ...(entries && { answers: entries }),
    ...(action === 'submit' && task.photos && { photos: [] }),
    version: task.version + 1,
    status: action === 'submit' ? 'submitted' : action === 'return' ? 'returned' : 'archived',
    result: action === 'submit' ? note : task.result,
    history: [
      ...task.history,
      {
        action,
        note,
        at: '2026-11-20T09:30:00+08:00',
        role: action === 'submit' ? 'operator' : 'reviewer',
        ...(entries && { answers: entries }),
      },
    ],
  }
}

const root = document.createElement('div')
document.body.append(root)
const api = 'http://127.0.0.1:8100/api/stations'
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status })
const request = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()
const posts = () => request.mock.calls.filter(([, init]) => init.method === 'POST')
const text = () => root.textContent ?? ''
function field<T extends HTMLElement>(selector: string) {
  const target = root.querySelector<T>(selector)
  if (!target) throw new Error(`找不到控件 ${selector}`)
  return target
}
const editor = () => root.querySelector<HTMLTextAreaElement>('#result')
const planDay = () => field<HTMLInputElement>('.plan-day input')
const option = (name: string) => field<HTMLInputElement>(`input[value="${name}"]`)
const number = () => field<HTMLInputElement>('.number-field input')
const remark = () => field<HTMLTextAreaElement>('.text-field textarea')
const button = (label: string) => {
  const target = [...root.querySelectorAll('button')].find(btn => btn.textContent?.includes(label))
  if (!target) throw new Error(`找不到按钮 ${label}`)
  return target
}
const contains = (value: string) => vi.waitFor(() => expect(text()).toContain(value), { interval: 5 })
let tasks: Task[]

async function mount() {
  await act(() => {
    render(<App />, root)
  })
  await vi.waitFor(() => expect(root.querySelector('.connection')?.textContent).not.toBe('连接中'), { interval: 5 })
}
const unmount = () =>
  act(() => {
    render(null, root)
  })
const click = (label: string) =>
  act(() => {
    button(label).click()
  })
function type(value: string, field: HTMLInputElement | HTMLTextAreaElement | null = editor()) {
  if (!field) throw new Error('当前没有输入框')
  return act(() => {
    field.value = value
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

function delayStations() {
  let finish!: (response: Response) => void
  request.mockImplementationOnce(
    () =>
      new Promise(resolve => {
        finish = resolve
      }),
  )
  return () => finish(json([{ id: 'S1', name: '晴川一站（虚构）' }]))
}

beforeEach(() => {
  tasks = [assigned()]
  request.mockReset().mockImplementation(async (url, init) => {
    if (url === api) return json([{ id: 'S1', name: '晴川一站（虚构）' }])
    if (url === `${api}/S1/tasks`) return json(tasks)
    const i = tasks.findIndex(task => url === `${api}/S1/tasks/${task.id}/actions`)
    if (i < 0 || init.method !== 'POST') return json({ error: '未知请求' }, 404)
    const body = JSON.parse(String(init.body))
    if (body.version !== tasks[i].version) return json({ error: '记录已变更' }, 409)
    tasks[i] = transition(tasks[i], 'submit', body.note, body.answers)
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
  await type('#DEMO02', root.querySelector('input'))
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

it('同方案按计划日或完整任务号查找，清空筛选、回列表和刷新仍指向原任务', async () => {
  const first = { ...structured(), id: 'abcde123aaaa' }
  const second = { ...first, id: 'abcde123bbbb', plannedDate: '2026-11-26' }
  tasks = [first, second]
  await mount()
  const search = (value: string) => type(value, field<HTMLInputElement>('.search input'))
  const current = () => field('.task-head code').textContent
  await click('待处理')
  await search('派发 2026-11-20')
  expect(root.querySelectorAll('.row')).toHaveLength(2)
  await search('2026-11-26')
  expect(root.querySelectorAll('.row')).toHaveLength(1)
  await click('计划 2026-11-26')
  expect(current()).toBe(`#${second.id}`)
  expect(field('.issued').textContent).toContain('2026-11-20')
  await click('任务列表')
  await search(`#${first.id.toUpperCase()}`)
  expect(current()).toBe(`#${first.id}`)
  await search('2026-11-27')
  expect(text()).toContain('没有匹配的任务')
  expect(editor()).toBeNull()
  await click('查看全部')
  expect(current()).toBe(`#${second.id}`)
  expect(field('.row[aria-current="true"]').textContent).toContain('计划 2026-11-26')
  tasks.reverse()
  await click('刷新')
  await contains('已连接')
  expect(current()).toBe(`#${second.id}`)
  expect(posts()).toHaveLength(0)
})

it('旧单按上海派发日查找，退回时间不改变日期归属', async () => {
  const old = assigned('legacy')
  old.history[0].at = '2026-11-18T16:05:00Z'
  tasks = [transition(transition(old, 'submit', '虚构记录'), 'return', '补充说明'), structured()]
  await mount()
  await type('2026-11-19', field<HTMLInputElement>('.search input'))
  expect(root.querySelectorAll('.row')).toHaveLength(1)
  expect(field('.row').textContent).toContain('派发 2026-11-19')
  expect(field('.schedule').textContent).toContain('计划日期未记录')
  expect(editor()?.value).toBe('虚构记录')
  await type('2026-11-19', planDay())
  expect(text()).toContain('没有匹配的任务')
  await click('查看全部')
  expect(planDay().value).toBe('')
  expect(field<HTMLInputElement>('.search input').value).toBe('')
  expect(root.querySelectorAll('.row')).toHaveLength(2)
})

it('跨年单切到多单重叠的中间日和结束日，刷新插单仍复用表单、草稿和图片', async () => {
  const span = { ...dailyTask('a', '2026-12-31'), plannedEndDate: '2027-01-02' }
  tasks = [dailyTask('b', '2027-01-01'), span]
  virtualCanvas()
  await mount()
  await type('2026-12-31', planDay())
  expect(field('.task-head code').textContent).toBe(`#${span.id}`)
  expect(field('.row').textContent).toContain('至 2027-01-02')
  expect(field('.schedule').textContent).toContain('至 2027-01-02')
  const form = editor()
  await type('2027-01-01', planDay())
  expect(root.querySelectorAll('.row')).toHaveLength(2)
  expect(editor()).toBe(form)
  await type('跨年单草稿')
  await type('虚构摘录', remark())
  await click('箱变外观')
  const picture = field('.picture-open img')
  const finish = delayStations()
  await click('刷新')
  await type('2027-01-02', planDay())
  tasks.unshift(dailyTask('c', '2027-01-02'))
  finish()
  await contains('已连接')
  expect(root.querySelectorAll('.row')).toHaveLength(2)
  expect(field('.task-head code').textContent).toBe(`#${span.id}`)
  expect(editor()).toBe(form)
  expect(editor()?.value).toBe('跨年单草稿')
  expect(remark().value).toBe('虚构摘录')
  expect(field('.picture-open img')).toBe(picture)
  expect([...readDrafts().drafts.keys()]).toEqual([span.id])
  await act(() => field<HTMLButtonElement>('[aria-label="清除计划日期"]').click())
  expect(root.querySelectorAll('.row')).toHaveLength(3)
  expect(editor()).toBe(form)
  expect(posts()).toHaveLength(0)
})

it('结束日提前使原单移出所选日，重选后旧草稿与旧图不能套用', async () => {
  const span = { ...dailyTask('a', '2027-01-31'), plannedEndDate: '2027-02-02' }
  tasks = [span]
  virtualCanvas()
  await mount()
  await type('2027-02-02', planDay())
  await type('虚构延期记录')
  await click('设备铭牌')
  tasks = [{ ...span, plannedEndDate: '2027-02-01' }, dailyTask('b', '2027-02-02')]
  await click('刷新')
  await contains('请重新选择任务')
  expect(editor()).toBeNull()
  await type('2027-02-01', planDay())
  await click('计划 2027-01-31')
  expect(field('.old-draft').textContent).toContain('计划日期已变更')
  expect(text()).not.toContain('采用草稿')
  expect(field('.old-draft').textContent).toContain('草稿已选 1 张')
  expect(root.querySelector('.photo-picker .picture-open')).toBeNull()
  expect(button('提交审核').disabled).toBe(true)
  expect(posts()).toHaveLength(0)
})

it('同日只显示一次，跨日提交回执丢失结束日时不清草稿', async () => {
  const first = dailyTask('a', '2026-12-31')
  const single = { ...first, plannedEndDate: first.plannedDate, inspectionItems: [items[3]] }
  tasks = [single]
  await mount()
  expect(root.querySelectorAll('.schedule time')).toHaveLength(1)
  expect(root.querySelectorAll('.row-time time')).toHaveLength(1)
  tasks = [{ ...single, plannedEndDate: '2027-01-02' }]
  await click('刷新')
  await contains('至 2027-01-02')
  await type('跨年结果')
  await type('蓝色图例', remark())
  request.mockResolvedValueOnce(json(transition(single, 'submit', '跨年结果', [answers[3]])))
  await click('提交审核')
  await click('确认提交')
  await contains('未能确认提交结果')
  expect(readDrafts().drafts.get(single.id)?.task.plannedEndDate).toBe('2027-01-02')
  expect(posts()).toHaveLength(1)
})

it('从已提交任务进入下一项待办时沿用所选计划日，跳过日期外的工单', async () => {
  const sent = transition(dailyTask('a', '2027-01-01'), 'submit', '虚构记录', answers)
  const span = { ...dailyTask('b', '2026-12-31'), plannedEndDate: '2027-01-02' }
  tasks = [dailyTask('c', '2027-01-03'), span, sent]
  await mount()
  await type('2027-01-01', planDay())
  await click('计划 2027-01-01')
  await click('下一项待办')
  expect(planDay().value).toBe('2027-01-01')
  expect(field('.task-head code').textContent).toBe(`#${span.id}`)
  expect(root.querySelectorAll('.row')).toHaveLength(1)
  expect(posts()).toHaveLength(0)
})

it('退回跨日单切日期保留旧图，版本变化后采用旧稿仍须重选当前版本的图', async () => {
  const span = { ...dailyTask('a', '2026-12-31'), plannedEndDate: '2027-01-02' }
  function submitWithPhoto(task: Task, id: string) {
    const submitted = transition(task, 'submit', '虚构照片', answers)
    submitted.photos = [{ id, name: png.name, mime: 'image/png', size: 102 }]
    submitted.history[task.version].photos = submitted.photos
    return submitted
  }
  const first = transition(submitWithPhoto(span, 'old'), 'return', '补正图例')
  tasks = [first]
  await mount()
  await type('2027-01-01', planDay())
  await click('保留此图')
  await type('跨年补正')
  await type('2027-01-02', planDay())
  await click('刷新')
  await contains('已连接')
  expect(button('已保留 · 移除').getAttribute('aria-pressed')).toBe('true')
  expect(readDrafts().drafts.get(span.id)?.photos).toEqual([{ id: 'old' }])
  const latest = transition(submitWithPhoto(first, 'latest'), 'return', '再次补正图例')
  tasks = [latest]
  await click('刷新')
  await contains('再次补正图例')
  expect(editor()?.readOnly).toBe(true)
  await click('采用草稿')
  expect(button('重新提交').disabled).toBe(true)
  expect(readDrafts().drafts.get(span.id)).toMatchObject({ photos: [], missingPhotos: 1 })
  await click('保留此图')
  expect(readDrafts().drafts.get(span.id)).toMatchObject({
    task: { id: span.id, version: latest.version, plannedEndDate: span.plannedEndDate },
    photos: [{ id: 'latest' }],
    missingPhotos: 0,
  })
  expect(button('重新提交').disabled).toBe(false)
  expect(posts()).toHaveLength(0)
})

it('未主动点选时刷新收到同名新单，当前详情不跟随首行切换', async () => {
  tasks = [structured()]
  await mount()
  tasks.unshift({ ...structured(), id: 'demo02', plannedDate: '2026-11-26' })
  await click('刷新')
  await contains('计划 2026-11-26')
  expect(field('.schedule').textContent).toContain('计划日期 2026-11-25')
})

it('计划日筛选隐藏已选单后，刷新插入同日同短号任务仍显示筛选出的原单', async () => {
  const shown = dailyTask('b', '2027-01-01')
  tasks = [shown, dailyTask('a', '2026-12-31')]
  await mount()
  await click('计划 2026-12-31')
  await type('2027-01-01', field<HTMLInputElement>('.search input'))
  expect(field('.task-head code').textContent).toBe(`#${shown.id}`)
  tasks.unshift(dailyTask('c', '2027-01-01'))
  await click('刷新')
  await contains('已连接')
  expect(root.querySelectorAll('.row')).toHaveLength(2)
  expect(field('.task-head code').textContent).toBe(`#${shown.id}`)
  expect(posts()).toHaveLength(0)
})

it('待处理页签隐藏已选待审单后，刷新插入次日待办仍显示原先看到的待办', async () => {
  const shown = dailyTask('b', '2026-12-31')
  tasks = [shown, transition(dailyTask('a', '2026-12-30'), 'submit', '虚构记录', answers)]
  await mount()
  await click('计划 2026-12-30')
  await click('待处理')
  expect(field('.task-head code').textContent).toBe(`#${shown.id}`)
  tasks.unshift(dailyTask('c', '2027-01-01'))
  await click('刷新')
  await contains('计划 2027-01-01')
  expect(field('.task-head code').textContent).toBe(`#${shown.id}`)
  expect(button('待处理').getAttribute('aria-pressed')).toBe('true')
  expect(posts()).toHaveLength(0)
})

it('刷新等待时改用日期筛选，保留刚显示的完整任务号和该单的草稿、照片', async () => {
  const shown = dailyTask('b', '2027-01-01')
  tasks = [shown, dailyTask('a', '2026-12-31')]
  virtualCanvas()
  await mount()
  await type('乙单摘录', remark())
  await click('设备铭牌')
  await click('计划 2026-12-31')
  await type('甲单摘录', remark())
  await click('光伏阵列')
  const finish = delayStations()
  await click('刷新')
  await type('2027-01-01', field<HTMLInputElement>('.search input'))
  tasks.unshift(dailyTask('c', '2027-01-01'))
  finish()
  await contains('已连接')
  expect(field('.task-head code').textContent).toBe(`#${shown.id}`)
  expect(remark().value).toBe('乙单摘录')
  expect(field('.photo-name').textContent).toContain('设备铭牌')
  expect(posts()).toHaveLength(0)
})

it('刷新后原单缺失时提示重选，不能自动打开另一张单，原稿及图片保留', async () => {
  const original = dailyTask('a', '2026-12-31')
  tasks = [original, dailyTask('b', '2027-01-01')]
  virtualCanvas()
  await mount()
  await type('甲单草稿')
  await click('设备铭牌')
  tasks.shift()
  await click('刷新')
  await contains('已连接')
  expect(field('[role="alert"]').textContent).toContain(original.id)
  expect(text()).toContain('请重新选择任务')
  expect(root.querySelector('.sheet, .row[aria-current="true"]')).toBeNull()
  expect(readDrafts().drafts.get(original.id)?.note).toBe('甲单草稿')
  await click('计划 2027-01-01')
  expect(editor()?.value).toBe('')
  expect(root.querySelector('.photo-name, [role="alert"]')).toBeNull()
  tasks.unshift(original)
  await click('刷新')
  await contains('计划 2026-12-31')
  await click('计划 2026-12-31')
  expect(editor()?.value).toBe('甲单草稿')
  expect(field('.photo-name').textContent).toContain('设备铭牌')
  expect(posts()).toHaveLength(0)
})

it('刷新后同号改期不再匹配，清空搜索后须重选，旧日期的草稿仅可核对', async () => {
  const original = dailyTask('a', '2026-12-31')
  tasks = [original]
  await mount()
  await type('2026-12-31', field<HTMLInputElement>('.search input'))
  await type('旧日期的虚构摘要')
  tasks = [{ ...original, plannedDate: '2027-01-01' }, dailyTask('b', '2026-12-31')]
  await click('刷新')
  await contains('已连接')
  expect(text()).toContain('请重新选择任务')
  expect(editor()).toBeNull()
  await type('', field<HTMLInputElement>('.search input'))
  expect(editor()).toBeNull()
  await click('计划 2027-01-01')
  expect(field('.old-draft').textContent).toContain('计划日期已变更')
  expect(text()).not.toContain('采用草稿')
  expect(editor()?.readOnly).toBe(true)
  expect(button('提交审核').disabled).toBe(true)
  expect(posts()).toHaveLength(0)
})

it('刷新至空列表后保留本机草稿，失去权限隐藏任务号，恢复列表仍须重选', async () => {
  const original = dailyTask('a', '2026-12-31')
  tasks = [original]
  await mount()
  await type('虚构待核对摘要')
  tasks = []
  await click('刷新')
  await contains('暂无巡检任务')
  expect(text()).toContain('草稿已保留')
  expect(editor()).toBeNull()
  request.mockResolvedValueOnce(json({}, 403))
  await click('刷新任务')
  await contains('当前身份无本站巡检权限')
  expect(text()).not.toContain(original.id)
  expect(text()).not.toContain('虚构待核对摘要')
  tasks = [original]
  await click('手动重试')
  await contains('计划 2026-12-31')
  expect(editor()).toBeNull()
  await click('计划 2026-12-31')
  expect(editor()?.value).toBe('虚构待核对摘要')
  expect(posts()).toHaveLength(0)
})

it('待处理的当前单发生版本冲突，刷新后核对原单和草稿，不跳到同名待办', async () => {
  const first = { ...structured(), inspectionItems: [items[3]] }
  tasks = [first, { ...first, id: 'demo02', plannedDate: '2026-11-26' }]
  await mount()
  await click('待处理')
  await click('计划 2026-11-26')
  await type('本机待核对')
  await type('图例乙', remark())
  tasks[1] = transition(tasks[1], 'submit', '另一份虚构记录', [answers[3]])
  await click('提交审核')
  await click('确认提交')
  await contains('任务版本已变更')
  await click('手动重试')
  await contains('已连接')
  expect(button('全部').getAttribute('aria-pressed')).toBe('true')
  expect(field('.task-head code').textContent).toBe('#demo02')
  expect(field('.old-draft').textContent).toContain('本机待核对')
  expect(field('.readback').textContent).toContain('另一份虚构记录')
  expect(editor()).toBeNull()
  await click('待处理')
  expect(field('.task-head code').textContent).toBe('#demo01')
  expect(editor()?.value).toBe('')
  expect(posts().map(([url]) => url)).toEqual([`${api}/S1/tasks/demo02/actions`])
})

it('刷新期间切到另一张同名待办，原单的状态变化不抢回详情或清除当前筛选', async () => {
  tasks = [structured(), { ...structured(), id: 'demo02', plannedDate: '2026-11-26' }]
  await mount()
  await click('待处理')
  await click('计划 2026-11-25')
  const finish = delayStations()
  await click('刷新')
  await click('计划 2026-11-26')
  tasks[0] = transition(tasks[0], 'submit', '虚构记录', answers)
  finish()
  await contains('已连接')
  expect(button('待处理').getAttribute('aria-pressed')).toBe('true')
  expect(root.querySelectorAll('.row')).toHaveLength(1)
  expect(field('.task-head code').textContent).toBe('#demo02')
})

it('巡检首报核对本站、完整单号、日期和填报，确认后才提交', async () => {
  const task = { ...dailyTask('a', '2026-11-25'), plannedEndDate: '2026-11-26', inspectionItems: [items[3]] }
  tasks = [task]
  await mount()
  await type('虚构图卡初检')
  await type('  蓝色图例  ', remark())
  await click('提交审核')
  const dialog = field('dialog.inspection-review[open]')
  expect(dialog.textContent).toContain('核对首次填报')
  expect(dialog.textContent).toContain('晴川一站（虚构） · S1')
  expect(dialog.querySelector('code')?.textContent).toBe(`#${task.id}`)
  expect(dialog.textContent).toContain('派发 2026-11-20')
  expect(dialog.textContent).toMatch(/计划日期 2026-11-25.*至 2026-11-26/)
  expect(dialog.textContent).toContain('工单第 1 版')
  expect(dialog.querySelector('dd')?.textContent).toBe('蓝色图例')
  expect(dialog.textContent).toContain('虚构图卡初检')
  expect(dialog.textContent).toContain('本次照片 · 0 张')
  expect(posts()).toHaveLength(0)
  await click('确认提交')
  await contains('已提交，等待审核')
  expect(posts()).toHaveLength(1)
  expect(JSON.parse(String(posts()[0][1].body))).toEqual({
    action: 'submit',
    version: 1,
    note: '虚构图卡初检',
    answers: [answers[3]],
  })
})

it('按任务恢复本机草稿，提交成功只清当前项，连续点击只提交一次', async () => {
  tasks.push(assigned('demo02', '箱变巡检'))
  await mount()
  await type('  样机甲 外观已检查  ')
  await click('箱变巡检')
  expect(editor()?.value).toBe('')
  await type('样机乙 已记录')
  await unmount()
  await mount()
  expect(editor()?.value).toBe('  样机甲 外观已检查  ')
  await click('提交审核')
  await act(() => {
    button('确认提交').click()
    button('确认提交').click()
  })
  await contains('已提交，等待审核')
  expect(posts()).toHaveLength(1)
  const [url, init] = posts()[0]
  expect(url).toBe(`${api}/S1/tasks/demo01/actions`)
  expect(init.headers).toEqual({ 'X-Demo-Role': 'operator', 'Content-Type': 'application/json' })
  expect(JSON.parse(String(init.body))).toEqual({ action: 'submit', version: 1, note: '样机甲 外观已检查' })
  expect([...readDrafts().drafts.keys()]).toEqual(['demo02'])
  await click('下一项待办')
  expect(editor()?.value).toBe('样机乙 已记录')
  await click('舍弃草稿')
  await click('确认舍弃')
  expect(editor()?.value).toBe('')
  expect(localStorage.length).toBe(0)
})

it('优先展示退回原因及上次结果，按新版本重填，空白及只含字段名不可提交', async () => {
  tasks.push(transition(transition(assigned('demo02'), 'submit', '初检'), 'return', '补充设备编号'))
  await mount()
  expect(text()).toContain('补充设备编号')
  expect(editor()?.value).toBe('初检')
  expect(editor()?.maxLength).toBe(1000)
  await type('   ')
  expect(button('重新提交').disabled).toBe(true)
  await click('设备编号')
  expect(button('重新提交').disabled).toBe(true)
  await type('初检，编号 样机甲')
  await click('重新提交')
  await click('确认提交')
  await contains('已提交，等待审核')
  expect(JSON.parse(String(posts()[0][1].body)).version).toBe(3)
  expect(editor()).toBeNull()
})

it('断网可以填写和重载草稿，联网不自动请求，手动重试只刷新，提交需另行点击', async () => {
  await mount()
  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
  await act(() => {
    window.dispatchEvent(new Event('offline'))
  })
  await type('离线记录')
  expect(text()).toContain('网络已断开')
  expect(button('提交审核').disabled).toBe(true)
  await unmount()
  await mount()
  expect(editor()?.value).toBe('离线记录')
  expect(text()).toContain('仅显示有本机草稿')
  online.mockReturnValue(true)
  await act(() => {
    window.dispatchEvent(new Event('online'))
  })
  expect(request).toHaveBeenCalledTimes(2)
  expect(button('提交审核').disabled).toBe(true)
  await click('手动重试')
  await contains('已连接')
  expect(posts()).toHaveLength(0)
  await click('提交审核')
  await click('确认提交')
  await contains('已提交，等待审核')
  expect(posts()).toHaveLength(1)
})

it('请求失败保留草稿，手动刷新后允许再次提交', async () => {
  await mount()
  await type('待核对的检查记录')
  request.mockRejectedValueOnce(new TypeError('offline'))
  await click('提交审核')
  await click('确认提交')
  await contains('提交结果尚未确认')
  expect(readDrafts().drafts.get('demo01')?.note).toBe('待核对的检查记录')
  expect(button('提交审核').disabled).toBe(true)
  await click('手动重试')
  await contains('已连接')
  expect(posts()).toHaveLength(1)
  await click('提交审核')
  await click('确认提交')
  await contains('已提交，等待审核')
  expect(posts()).toHaveLength(2)
  expect(localStorage.length).toBe(0)
})

it('服务实际写入、回执丢失时，只读取记录核对，不重发 POST', async () => {
  await mount()
  await type('设备 丙')
  request.mockImplementationOnce(async () => {
    tasks[0] = transition(tasks[0], 'submit', '设备 丙')
    throw new TypeError('offline')
  })
  await click('提交审核')
  await click('确认提交')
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
  await click('确认提交')
  await contains('任务版本已变更')
  expect(editor()?.value).toBe('本机记录')
  await click('手动重试')
  await contains('旧版草稿')
  expect(editor()?.readOnly).toBe(true)
  expect(editor()?.value).toBe('其他记录')
  expect(button('重新提交').disabled).toBe(true)
  await click('采用草稿')
  expect(editor()?.value).toBe('本机记录')
  await type('本机记录，编号 样机丁')
  await click('重新提交')
  await click('确认提交')
  await contains('已提交，等待审核')
  tasks[0] = transition(tasks[0], 'archive', '确认')
  await click('刷新')
  await contains('审核通过，已归档')
  expect(editor()).toBeNull()
  expect(text()).toContain('本机记录，编号 样机丁')
  expect(posts()).toHaveLength(2)
})

it('刷新期间继续输入时，旧回执不应删除新草稿', async () => {
  await mount()
  await type('第一版')
  tasks[0] = transition(tasks[0], 'submit', '第一版')
  const finish = delayStations()
  await click('刷新')
  await type('第一版补记')
  finish()
  await contains('已提交，等待审核')
  expect(readDrafts().drafts.get('demo01')?.note).toBe('第一版补记')
  expect(text()).toContain('第一版补记')
})

it('存储写入失败时明确提示当前页暂存，仍可检查和提交', async () => {
  await mount()
  const storage = localStorage
  const setItem = vi.fn(() => {
    throw new DOMException('quota')
  })
  vi.stubGlobal('localStorage', { getItem: storage.getItem.bind(storage), setItem, removeItem: vi.fn() })
  await type('临时记录')
  expect(setItem).toHaveBeenCalledOnce()
  expect(text()).toContain('仅暂存本页')
  expect(storage.length).toBe(0)
  await click('提交审核')
  await click('确认提交')
  await contains('已提交，等待审核')
  expect(tasks[0].result).toBe('临时记录')
})

it('四种控件保留部分输入、待填进度、退回修正与每次提交的答案，归档只读', async () => {
  tasks = [structured()]
  await mount()
  expect(text()).toContain('计划日期 2026-11-25')
  expect(text()).toContain('方案第 5 版')
  expect(text()).toContain('图卡核对（虚构） · 第 2 版')
  for (const label of [items[0].target, items[0].standard, items[0].method]) {
    expect(text()).toContain(label)
  }
  await type('虚构图卡初检')
  expect(button('提交审核').disabled).toBe(true)
  await act(() => {
    option('相符').click()
  })
  await act(() => {
    option('型号').click()
  })
  await act(() => {
    option('编号').click()
  })
  await type('0.120000', number())
  await click('±')
  await type('   ', remark())
  expect(number().value).toBe('-0.120000')
  expect(field<HTMLProgressElement>('progress').value).toBe(3)
  await unmount()
  await mount()
  expect(editor()?.value).toBe('虚构图卡初检')
  expect(option('相符').checked).toBe(true)
  expect(option('型号').checked).toBe(true)
  expect(number().value).toBe('-0.120000')
  await type('1e5', number())
  expect(text()).toContain('请输入普通十进制数')
  await type('  蓝色图例  ', remark())
  expect(button('提交审核').disabled).toBe(true)
  await type('-0.120000', number())
  expect(field<HTMLProgressElement>('progress').value).toBe(4)
  await click('提交审核')
  await click('确认提交')
  await contains('已提交，等待审核')
  expect(JSON.parse(String(posts()[0][1].body))).toEqual({
    action: 'submit',
    note: '虚构图卡初检',
    version: 1,
    answers,
  })
  expect(localStorage.length).toBe(0)
  expect(root.querySelector('.checklist input')).toBeNull()
  tasks[0] = transition(tasks[0], 'return', '请补正图例')
  await click('刷新')
  await contains('请补正图例')
  expect(remark().value).toBe('蓝色图例')
  expect(option('编号').checked).toBe(true)
  expect(option('型号').checked).toBe(true)
  await act(() => {
    option('编号').click()
  })
  await type('绿色图例', remark())
  await click('重新提交')
  await click('确认提交')
  await contains('已提交，等待审核')
  expect(JSON.parse(String(posts()[1][1].body))).toMatchObject({
    version: 3,
    answers: [
      answers[0],
      { itemId: 'card:labels', value: ['型号'] },
      answers[2],
      { itemId: 'remark', value: '绿色图例' },
    ],
  })
  tasks[0] = transition(tasks[0], 'archive', '同意')
  await click('刷新')
  await contains('审核通过，已归档')
  expect(root.querySelector('.sheet input, .sheet textarea')).toBeNull()
  const history = [...root.querySelectorAll('.timeline .answer-summary')].map(list => list.textContent)
  expect(history[0]).toContain('绿色图例')
  expect(history[1]).toContain('蓝色图例')
})

function returnedForm(color: string, reason: string) {
  const entries = answers.map(answer => (answer.itemId === 'remark' ? { ...answer, value: color } : answer))
  return transition(transition(structured(), 'submit', '虚构初报', entries), 'return', reason)
}

it('取单依据随退回补图原样提交，冲突只读回查，同版异依据不带旧稿或自动重试', async () => {
  const first = { ...returnedForm('蓝色图例', '虚构补正'), taskRevision: '01abcdef'.repeat(8) }
  tasks = [first]
  vi.spyOn(samplePhotos, 'makeSample').mockReturnValue(png)
  await mount()
  await type('虚构甲补正')
  await click('光伏阵列')
  await contains('已选 1 / 3')
  const saved = JSON.stringify(localStorage)
  expect(saved).not.toContain('dataUrl')
  const other = { ...first, taskRevision: 'b'.repeat(64) }
  tasks = [other]
  request.mockResolvedValueOnce(json({ error: '任务依据不符' }, 409))
  await click('重新提交')
  await click('确认提交')
  await contains('取单依据')
  expect(JSON.parse(String(posts()[0][1].body))).toEqual({
    action: 'submit',
    version: 3,
    taskRevision: first.taskRevision,
    note: '虚构甲补正',
    answers,
    photos: [png],
  })
  expect(editor()?.readOnly).toBe(true)
  expect(text()).toContain('已选 1 / 3')
  await click('手动重试')
  await contains('旧版草稿')
  expect(field('.old-draft').textContent).toContain('取单依据')
  expect(field('.old-draft').textContent).toContain('虚构甲补正')
  expect(editor()?.value).toBe('虚构初报')
  expect(button('重新提交').disabled).toBe(true)
  expect(text()).not.toContain('采用草稿')
  expect(JSON.stringify(localStorage)).toBe(saved)
  tasks = [first]
  await click('刷新')
  await contains('已选 1 / 3')
  expect(editor()?.value).toBe('虚构甲补正')
  await unmount()
  await mount()
  await contains('还有 1 张照片需要重新选择')
  expect(button('重新提交').disabled).toBe(true)
  expect(posts()).toHaveLength(1)
})

it.each(['沿用旧值', '缺失', '格式错误'])('首报回执取单依据%s不清稿，恢复正常回执后才清稿', async fault => {
  const first = { ...assigned(), taskRevision: 'a'.repeat(64) }
  tasks = [first]
  await mount()
  await type('虚构初报')
  const sent = transition(first, 'submit', '虚构初报')
  if (fault === '缺失') delete sent.taskRevision
  if (fault === '格式错误') sent.taskRevision = 'A'.repeat(64)
  tasks = [sent]
  request.mockResolvedValueOnce(json(sent))
  await click('提交审核')
  await click('确认提交')
  await contains('未能确认提交结果')
  expect(JSON.parse(String(posts()[0][1].body)).taskRevision).toBe(first.taskRevision)
  await click('手动重试')
  if (fault === '格式错误') {
    await contains('任务列表格式异常')
    expect(root.querySelector('.sheet')).toBeNull()
  } else {
    await contains('旧版草稿')
  }
  expect(readDrafts().drafts.get(first.id)?.note).toBe('虚构初报')
  tasks = [{ ...sent, taskRevision: 'c'.repeat(64) }]
  await click(fault === '格式错误' ? '手动重试' : '刷新')
  await vi.waitFor(() => expect(localStorage.length).toBe(0))
  expect(posts()).toHaveLength(1)
})

it('旧稿首次提交携带取单依据，冲突后不降级，回到原单可手动重交', async () => {
  const old = returnedForm('蓝色图例', '虚构补正')
  writeDraft(old, { note: '虚构旧稿', answers })
  const current = { ...old, taskRevision: 'd'.repeat(64) }
  tasks = [current]
  await mount()
  expect(editor()?.value).toBe('虚构旧稿')
  request.mockResolvedValueOnce(json({}, 409))
  await click('重新提交')
  await click('确认提交')
  await contains('取单依据')
  expect(readDrafts().drafts.get(old.id)?.task.taskRevision).toBe(current.taskRevision)
  tasks = [old]
  await click('手动重试')
  await contains('旧版草稿')
  expect(button('重新提交').disabled).toBe(true)
  expect(posts()).toHaveLength(1)
  tasks = [current]
  await click('刷新')
  await vi.waitFor(() => expect(button('重新提交').disabled).toBe(false))
  const sent = transition(current, 'submit', '虚构旧稿', answers)
  request.mockResolvedValueOnce(json({ ...sent, taskRevision: 'e'.repeat(64) }))
  await click('重新提交')
  await click('确认提交')
  await contains('已提交，等待审核')
  expect(posts().map(([, init]) => JSON.parse(String(init.body)).taskRevision)).toEqual([
    current.taskRevision,
    current.taskRevision,
  ])
  expect(localStorage.length).toBe(0)
})

it.each(['刷新', '重开'])('%s同号同版异历史，展示本次原答并保留旧稿，不能采用或重交', async path => {
  const first = returnedForm('蓝色图例', '虚构补编号')
  tasks = [first]
  await mount()
  await type('虚构甲编号补正')
  const saved = JSON.stringify(localStorage)
  tasks = [returnedForm('红色图例', '虚构补颜色')]
  if (path === '刷新') await click('刷新')
  else {
    await unmount()
    await mount()
  }
  await contains('虚构补颜色')
  expect(remark().value).toBe('红色图例')
  expect(editor()?.value).toBe('虚构初报')
  expect(editor()?.readOnly).toBe(true)
  expect(field('.old-draft').textContent).toMatch(/虚构甲编号补正.*蓝色图例/)
  expect(text()).toContain('办理记录已变更')
  expect(text()).not.toMatch(/采用草稿|巡检项目已变更|计划日期已变更/)
  expect(button('重新提交').disabled).toBe(true)
  await click('重新提交')
  expect(posts()).toHaveLength(0)
  expect(JSON.stringify(localStorage)).toBe(saved)
  tasks = [first]
  await click('刷新')
  await contains('虚构补编号')
  expect(editor()?.value).toBe('虚构甲编号补正')
  expect(button('重新提交').disabled).toBe(false)
})

it('异历史继续退回后仍不能采用旧稿，明确舍弃后按当前答案重交', async () => {
  tasks = [returnedForm('蓝色图例', '虚构补编号')]
  await mount()
  await type('虚构旧稿')
  const other = returnedForm('红色图例', '虚构补颜色')
  tasks = [transition(transition(other, 'submit', '虚构再次填报', other.answers), 'return', '虚构再次补充')]
  await click('刷新')
  await contains('虚构再次补充')
  expect(text()).toContain('办理记录已变更')
  expect(text()).not.toContain('采用草稿')
  expect(button('重新提交').disabled).toBe(true)
  await click('舍弃草稿')
  expect(readDrafts().drafts.get(other.id)?.note).toBe('虚构旧稿')
  await click('确认舍弃')
  expect(editor()?.value).toBe('虚构再次填报')
  expect(remark().value).toBe('红色图例')
  await type('虚构本次补充')
  await click('重新提交')
  await click('确认提交')
  await contains('已提交，等待审核')
  expect(posts()).toHaveLength(1)
  expect(tasks[0]).toMatchObject({ result: '虚构本次补充', answers: other.answers, version: 6 })
})

it('账号重读草稿依据仍能识别同号不同历史，答案顺序不影响核对', () => {
  const first = returnedForm('蓝色图例', '虚构补正')
  const scope = '虚构会话'
  try {
    writeDraft(first, { note: '虚构补正', answers }, undefined, scope)
    const other = returnedForm('红色图例', '虚构补正')
    const saved = readDrafts({ scope, tasks: [other] }).drafts.get(first.id)!
    expect(checkDraft(other, saved, scope)).toBe('changed')
    expect(confirmed(transition(other, 'submit', saved.note, answers), saved)).toBe(false)
    const reordered = structuredClone(first)
    reordered.answers!.reverse()
    expect(checkDraft(reordered, saved, scope)).toBe('same')
    expect(confirmed(transition(reordered, 'submit', saved.note, answers), saved)).toBe(true)
    expect(localStorage.length).toBe(0)
  } finally {
    sessionStorage.clear()
  }
})

it('异历史的直接回执和随后回查即使新报完全相同也不能清稿，同一历史推进可核实', async () => {
  const first = returnedForm('蓝色图例', '虚构补正')
  tasks = [first]
  await mount()
  await type('虚构补记')
  const saved = JSON.stringify(localStorage)
  const other = returnedForm('红色图例', '虚构补正')
  tasks = [other]
  await click('重新提交')
  await click('确认提交')
  await contains('办理记录已变更')
  expect(button('重新提交').disabled).toBe(true)
  expect(JSON.stringify(localStorage)).toBe(saved)
  await click('手动重试')
  await contains('已提交，等待审核')
  expect(field('.old-draft').textContent).toContain('办理记录已变更')
  expect(JSON.stringify(localStorage)).toBe(saved)
  tasks = [transition(transition(first, 'submit', '虚构补记', answers), 'archive', '虚构核准')]
  await click('刷新')
  await contains('审核通过，已归档')
  expect(localStorage.length).toBe(0)
  expect(posts()).toHaveLength(1)
})

it('草稿依据逐项核对原结果、历史意见、时间和照片，跨版本只认原有前缀', () => {
  const first = returnedForm('蓝色图例', '虚构补记')
  first.photos = [{ ...originalPhoto, sha256: 'a'.repeat(64) }]
  first.history[1].photos = first.photos
  const saved = writeDraft(first, { note: '虚构补正', answers })
  const red = returnedForm('红色图例', '虚构补记').answers
  const [assign, submit, returned] = first.history
  const receipt = transition(first, 'submit', saved.note, answers)
  for (const other of [
    { ...first, result: '虚构另一结果' },
    { ...first, answers: red },
    { ...first, history: [assign, { ...submit, answers: red }, returned] },
    { ...first, history: [assign, submit, { ...returned, note: '虚构另一意见' }] },
    { ...first, history: [{ ...assign, at: '2026-11-20T08:11:00+08:00' }, submit, returned] },
    { ...first, photos: [{ ...originalPhoto, sha256: 'b'.repeat(64) }] },
    { ...first, history: [assign, { ...submit, photos: [similarPhoto] }, returned] },
  ]) {
    expect(compatibleDraft(other, saved)).toBe(false)
    expect(checkDraft(other, saved)).toBe('changed')
    expect(confirmed(receipt, { ...saved, task: other })).toBe(false)
  }
  expect(checkDraft(first, saved)).toBe('same')
  expect(confirmed(receipt, saved)).toBe(true)
  expect(confirmed({ ...receipt, answers: red }, saved)).toBe(false)
  const later = transition(receipt, 'return', '虚构补充')
  expect(confirmed(transition(later, 'submit', '虚构后续记录', red), saved)).toBe(true)
})

it('同总结不同答案不能确认回执，冲突前后只读直至人工核对草稿', async () => {
  const first = transition(structured(), 'submit', '图卡记录', answers)
  tasks = [transition(first, 'return', '请补充')]
  await mount()
  await type('补充内容', remark())
  tasks[0] = transition(transition(tasks[0], 'submit', '图卡记录', answers), 'return', '再次补充')
  await click('重新提交')
  await click('确认提交')
  await contains('任务版本已变更')
  expect(editor()?.readOnly).toBe(true)
  expect(field<HTMLFieldSetElement>('.checklist fieldset').disabled).toBe(true)
  await click('手动重试')
  await contains('旧版草稿')
  expect(root.querySelector('.old-draft')?.textContent).toContain('补充内容')
  expect(remark().value).toBe('蓝色图例')
  expect(editor()?.readOnly).toBe(true)
  await click('采用草稿')
  expect(remark().value).toBe('补充内容')
  expect(editor()?.readOnly).toBe(false)
  await click('重新提交')
  await click('确认提交')
  await contains('已提交，等待审核')
  expect(tasks[0].answers?.at(-1)?.value).toBe('补充内容')
})

it('旧草稿无 answers 时仍可加载，权限刷新失败后隐藏原任务', async () => {
  const task = assigned()
  localStorage.setItem(
    `power-cloud-platform:pad:v1:operator:S1:${task.id}`,
    JSON.stringify({ task, note: '旧格式内容', savedAt: task.history[0].at }),
  )
  await mount()
  expect(editor()?.value).toBe('旧格式内容')
  request.mockResolvedValueOnce(json({ error: '无权访问' }, 403))
  await click('刷新')
  await contains('无本站巡检权限')
  expect(root.querySelector('.sheet')).toBeNull()
  expect(posts()).toHaveLength(0)
})

it('任务来自其他站点时阻止填报并提示列表异常', async () => {
  tasks = [{ ...assigned(), stationId: 'S2' }]
  await mount()
  expect(text()).toContain('任务列表格式异常')
  expect(root.querySelector('.sheet')).toBeNull()
  expect(posts()).toHaveLength(0)
})

it('同站混有缺失、空值、空数组和服务标记的流转记录时，仍可处理完整单', async () => {
  const records = [
    { ...assigned('missing', '虚构异常甲'), history: undefined },
    { ...assigned('empty', '虚构异常乙'), history: [] },
    { ...assigned('null', '虚构异常丙'), history: null },
    { ...assigned('flagged', '虚构异常丁'), historyIncomplete: true, history: [] },
    tasks[0],
  ]
  request.mockResolvedValueOnce(json([{ id: 'S1', name: '晴川一站（虚构）' }])).mockResolvedValueOnce(json(records))
  await mount()
  expect(text()).toContain('4 张巡检单的流转记录不完整')
  expect(text()).not.toContain('虚构异常')
  expect(root.querySelectorAll('.row')).toHaveLength(1)
  await type('正常虚构记录')
  await click('提交审核')
  await click('确认提交')
  await contains('已提交，等待审核')
  expect(posts().map(([url]) => url)).toEqual([`${api}/S1/tasks/demo01/actions`])
  expect(text()).toContain('4 张巡检单的流转记录不完整')
})

it('流转记录全部缺失时明确告知数量并允许刷新恢复', async () => {
  const original = assigned()
  tasks = [{ ...original, history: [] }]
  await mount()
  expect(text()).toContain('1 张巡检单的流转记录不完整')
  expect(text()).not.toContain('暂无巡检任务')
  expect(root.querySelector('.sheet')).toBeNull()
  tasks = [original]
  await click('刷新任务')
  await contains('逆变器巡检')
  expect(text()).not.toContain('流转记录不完整')
  expect(editor()).toBeTruthy()
  expect(posts()).toHaveLength(0)
})

it('原派单依据不足时仅提醒对应旧单，填报、退回补正和归档仍按原权限办理', async () => {
  const notice = '请核对原派单项目'
  const old = { ...structured(), inspectionItems: [items[3]], itemsUnverified: true }
  tasks = [
    old,
    { ...structured(), id: 'verified', title: '普通逐项单' },
    assigned('legacy', '旧文字任务'),
    { ...structured(), id: 'broken', itemsIncomplete: true, inspectionItems: [] },
  ]
  await mount()
  expect(text()).toContain('本次有 1 张巡检单暂不能处理')
  expect(root.querySelectorAll('.row')).toHaveLength(3)
  expect(root.querySelectorAll('.row .original-items')).toHaveLength(1)
  expect(field('.row[aria-current="true"]').textContent).toContain(notice)
  expect(field('.original-note').textContent).toContain('派单依据不足，无法确认巡检项目是否齐全')
  expect(field('.actions').textContent).toContain(notice)
  expect(root.querySelectorAll('.checklist fieldset')).toHaveLength(1)
  for (const title of ['普通逐项单', '旧文字任务']) {
    await click(title)
    expect(field('.row[aria-current="true"]').textContent).not.toContain(notice)
    expect(field('.sheet').textContent).not.toContain(notice)
    expect(editor()?.readOnly).toBe(false)
  }
  await click(old.title)
  await type('虚构初检')
  await type('蓝色图例', remark())
  expect(button('提交审核').disabled).toBe(false)
  await click('提交审核')
  await click('确认提交')
  await contains('已提交，等待审核')
  expect(field('.sheet').textContent).toContain(notice)
  expect(editor()).toBeNull()
  expect(localStorage.length).toBe(0)
  expect(JSON.parse(String(posts()[0][1].body))).toEqual({
    action: 'submit',
    version: 1,
    note: '虚构初检',
    answers: [answers[3]],
  })
  tasks[0] = transition(tasks[0], 'return', '虚构补充意见')
  await click('刷新')
  await contains('虚构补充意见')
  expect(field('.actions').textContent).toContain(notice)
  expect(remark().value).toBe('蓝色图例')
  await type('两处蓝色图例', remark())
  await click('重新提交')
  await click('确认提交')
  await contains('已提交，等待审核')
  expect(JSON.parse(String(posts()[1][1].body))).toEqual({
    action: 'submit',
    version: 3,
    note: '虚构初检',
    answers: [{ itemId: 'remark', value: '两处蓝色图例' }],
  })
  tasks[0] = transition(tasks[0], 'archive', '')
  await click('刷新')
  await contains('审核通过，已归档')
  expect(field('.sheet').textContent).toContain(notice)
  expect(editor()).toBeNull()
  expect(posts()).toHaveLength(2)
})

it('刷新为旧稿补上原派单提示，断网重开仍有提示和选图提醒，重连核实回执不重发', async () => {
  const initial = { ...structured(), inspectionItems: [items[3]] }
  tasks = [initial]
  virtualCanvas()
  await mount()
  await type('保留原稿')
  await type('蓝色图例', remark())
  await click('光伏阵列')
  const before = readDrafts().drafts.get(initial.id)
  expect(before?.missingPhotos).toBe(1)
  tasks = [{ ...initial, itemsUnverified: true }]
  await click('刷新')
  await contains('请核对原派单项目')
  expect(root.querySelector('.picture-open')).toBeTruthy()
  expect(readDrafts().drafts.get(initial.id)).toEqual({ ...before, task: tasks[0] })
  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
  await unmount()
  await mount()
  expect(text()).toContain('网络已断开')
  expect(text()).toContain('1 张照片需要重新选择')
  expect(field('.row').textContent).toContain('请核对原派单项目')
  expect(field('.actions').textContent).toContain('请核对原派单项目')
  expect(editor()?.value).toBe('保留原稿')
  expect(remark().value).toBe('蓝色图例')
  await click('本次不补这 1 张')
  expect(button('提交审核').disabled).toBe(true)
  online.mockReturnValue(true)
  await act(() => {
    window.dispatchEvent(new Event('online'))
  })
  await click('手动重试')
  await contains('已连接')
  request.mockImplementationOnce(async () => {
    tasks[0] = transition(tasks[0], 'submit', '保留原稿', [answers[3]])
    throw new TypeError('offline')
  })
  await click('提交审核')
  await click('确认提交')
  await contains('提交结果尚未确认')
  expect(field('.original-note').textContent).toContain('请核对原派单项目')
  expect(localStorage.length).toBe(1)
  await click('手动重试')
  await contains('已提交，等待审核')
  expect(field('.sheet').textContent).toContain('请核对原派单项目')
  expect(localStorage.length).toBe(0)
  expect(posts()).toHaveLength(1)
})

it('核对提示随最新列表更新，刷新不会用本页旧内容覆盖另一页保存的演示草稿', async () => {
  const current = structured()
  tasks = [{ ...current, itemsUnverified: true }]
  await mount()
  await type('虚构初稿')
  tasks = [current]
  await click('刷新')
  await contains('已连接')
  expect(text()).not.toContain('请核对原派单项目')
  const saved = readDrafts().drafts.get(current.id)
  expect(saved?.task.itemsUnverified).toBeUndefined()
  const key = localStorage.key(0)
  if (!key || !saved) throw new Error('没有保存演示草稿')
  const other = JSON.stringify({ ...saved, note: '另一页的虚构补正', savedAt: '2030-01-01T00:00:00Z' })
  localStorage.setItem(key, other)
  tasks = [{ ...current, itemsUnverified: true }]
  await click('刷新')
  await contains('请核对原派单项目')
  expect(localStorage.getItem(key)).toBe(other)
  expect(posts()).toHaveLength(0)
})

it('有方案版本的任务缺巡检项目时隔离，邻近旧文字单及完整逐项单仍可操作', async () => {
  tasks = [
    { ...structured(), id: 'missing', inspectionItems: undefined },
    { ...structured(), id: 'empty', inspectionItems: [] },
    assigned('old', '旧文字任务'),
    structured(),
  ]
  await mount()
  expect(text()).toContain('2 张巡检单的巡检项目不完整')
  expect(root.querySelectorAll('.row')).toHaveLength(2)
  expect(field('.task-head code').textContent).toBe('#old')
  await type('虚构旧文字记录')
  await click('提交审核')
  await click('确认提交')
  await contains('已提交，等待审核')
  expect(posts().map(([url]) => url)).toEqual([`${api}/S1/tasks/old/actions`])
  await click('下一项待办')
  expect(field('.task-head code').textContent).toBe('#demo01')
  expect(remark().value).toBe('')
})

it('已提交单丢失巡检项目仍可单独查看流转记录，不受旧答案影响', async () => {
  const submitted = transition(structured(), 'submit', '已提交的虚构摘要', answers)
  tasks = [{ ...submitted, inspectionItems: [] }, assigned('old', '旧文字任务')]
  await mount()
  expect(text()).toContain('1 张巡检单的巡检项目不完整')
  expect(field('.task-head code').textContent).toBe('#old')
  expect(field('.incomplete-history').textContent).toContain('已提交的虚构摘要')
  expect(root.querySelector('.incomplete-history textarea, .incomplete-history button')).toBeNull()
  expect(posts()).toHaveLength(0)
})

const threeItems = { ...structured(), inspectionItems: [items[0], items[1], items[3]] }
const threeAnswers = [answers[0], answers[1], answers[3]]

it.each([true, undefined])(
  '三项只剩两项，标记为 %s 时能分别依据当前或原提交答案隔离，保留同名邻单',
  async itemsIncomplete => {
    const submitted = transition(threeItems, 'submit', '虚构三项记录', threeAnswers)
    const partial = { ...submitted, itemsIncomplete, inspectionItems: threeItems.inspectionItems.slice(0, 2) }
    tasks = [
      { ...partial, id: 'same-id-a', answers: undefined },
      { ...partial, id: 'same-id-b', history: [submitted.history[0], { ...submitted.history[1], answers: undefined }] },
      { ...partial, id: 'same-id-c' },
      { ...threeItems, id: 'same-id-d' },
      assigned('same-id-e'),
    ]
    await mount()
    expect(text()).toContain('3 张巡检单的巡检项目不完整')
    expect(root.querySelectorAll('.row')).toHaveLength(2)
    expect(root.querySelectorAll('.incomplete-history section')).toHaveLength(3)
    for (const section of root.querySelectorAll('.incomplete-history section')) {
      expect(section.textContent).toContain('虚构三项记录')
    }
    expect(field('.task-head code').textContent).toBe('#same-id-d')
    expect(remark().value).toBe('')
    await act(() => root.querySelectorAll<HTMLButtonElement>('.row')[1].click())
    await type('虚构文字记录')
    await click('提交审核')
    await click('确认提交')
    await contains('已提交，等待审核')
    expect(posts().map(([url]) => url)).toEqual([`${api}/S1/tasks/same-id-e/actions`])
  },
)

it('刷新发现退回单少一项时保留草稿和图片，恢复项目也不覆盖正在编辑的邻单', async () => {
  const sent = transition(threeItems, 'submit', '虚构三项记录', threeAnswers)
  const returned = transition(sent, 'return', '补充虚构摘录')
  tasks = [returned, { ...threeItems, id: 'other' }]
  virtualCanvas()
  await mount()
  await type('待补充的虚构摘要')
  await type('草稿摘录', remark())
  await click('光伏阵列')
  const prior = readDrafts().drafts.get(returned.id)
  expect(prior).toMatchObject({ note: '待补充的虚构摘要', task: returned, missingPhotos: 1 })
  tasks[0] = { ...returned, inspectionItems: threeItems.inspectionItems.slice(0, 2) }
  await click('刷新')
  await contains('草稿已保留')
  expect(editor()).toBeNull()
  expect(field('.incomplete-history').textContent).toContain('补充虚构摘录')
  await click('#OTHER')
  expect(editor()?.value).toBe('')
  expect(remark().value).toBe('')
  expect(root.querySelector('.picture-open')).toBeNull()
  await type('邻单独立摘要')
  tasks[0] = { ...tasks[0], itemsIncomplete: true }
  await click('刷新')
  await contains('1 张巡检单的巡检项目不完整')
  expect(field('.task-head code').textContent).toBe('#other')
  expect(editor()?.value).toBe('邻单独立摘要')
  tasks[0] = returned
  await click('刷新')
  await contains('#DEMO01')
  expect(editor()?.value).toBe('邻单独立摘要')
  expect(readDrafts().drafts.get(returned.id)).toEqual(prior)
  await click('#DEMO01')
  expect(editor()?.value).toBe('待补充的虚构摘要')
  expect(remark().value).toBe('草稿摘录')
  expect(field('.photo-name').textContent).toContain('光伏阵列')
  expect(posts()).toHaveLength(0)
})

it('提交发现项目丢失时重试仅刷新，原稿和图片按完整单号保留至重新选单', async () => {
  const original = { ...structured(), inspectionItems: [items[3]] }
  tasks = [original, { ...original, id: 'other' }]
  virtualCanvas()
  await mount()
  await type('待核对的逐项摘要')
  await type('虚构摘录', remark())
  await click('箱变外观')
  request.mockResolvedValueOnce(json({ error: '派单时的巡检项目不完整，仅可查看，请核实原方案记录' }, 409))
  await click('提交审核')
  await click('确认提交')
  await contains('巡检项目不完整，暂不能提交')
  expect(editor()?.readOnly).toBe(true)
  tasks[0] = { ...original, inspectionItems: [], itemsIncomplete: true }
  await click('手动重试')
  await contains('1 张巡检单的巡检项目不完整')
  expect(editor()).toBeNull()
  expect(text()).toContain('草稿已保留')
  await click('#OTHER')
  expect(editor()?.value).toBe('')
  expect(remark().value).toBe('')
  expect(root.querySelector('.picture-open')).toBeNull()
  tasks[0] = original
  await click('刷新')
  await contains('#DEMO01')
  expect(text()).not.toContain('巡检项目不完整')
  await click('#DEMO01')
  expect(editor()?.value).toBe('待核对的逐项摘要')
  expect(remark().value).toBe('虚构摘录')
  expect(field('.photo-name').textContent).toContain('箱变外观')
  expect(posts()).toHaveLength(1)
})

it('项目与流转同时缺失只隔离一张，不补造历史，不开放文字提交', async () => {
  tasks = [{ ...structured(), itemsIncomplete: true, historyIncomplete: true, history: [] }]
  await mount()
  expect(text()).toContain('本次有 1 张巡检单暂不能处理')
  expect(text()).toContain('1 张巡检单的巡检项目不完整')
  expect(text()).toContain('1 张巡检单的流转记录不完整')
  expect(root.querySelector('.sheet, .incomplete-history')).toBeNull()
  expect(posts()).toHaveLength(0)
})

it('提交回执和随后刷新都缺项目时，不能仅靠相同的总结和历史答案清除原稿', async () => {
  const original = { ...structured(), inspectionItems: [items[3]] }
  tasks = [original]
  await mount()
  await type('虚构摘要')
  await type('蓝色图例', remark())
  request.mockImplementationOnce(async () => {
    const submitted = transition(original, 'submit', '虚构摘要', [answers[3]])
    tasks = [{ ...submitted, inspectionItems: [], itemsIncomplete: true }]
    return json(tasks[0])
  })
  await click('提交审核')
  await click('确认提交')
  await contains('未能确认提交结果')
  await click('手动重试')
  await contains('1 张巡检单的巡检项目不完整')
  expect(editor()).toBeNull()
  expect(readDrafts().drafts.get(original.id)).toMatchObject({
    task: { version: 1, inspectionItems: [items[3]] },
    note: '虚构摘要',
    answers: [answers[3]],
  })
  expect(posts()).toHaveLength(1)
})

it('当前单流转记录缺失时收起详情，其他同名任务可独立填报，原单恢复后再取回草稿及图片', async () => {
  const original = assigned('first')
  tasks = [original, assigned('second')]
  virtualCanvas()
  await mount()
  await type('第一单的虚构记录')
  await click('光伏阵列')
  tasks[0] = { ...original, history: [], historyIncomplete: true }
  await click('刷新')
  await contains('1 张巡检单的流转记录不完整')
  expect(text()).toContain('草稿已保留')
  expect(editor()).toBeNull()
  expect(root.querySelectorAll('.row')).toHaveLength(1)
  await click('#SECOND')
  expect(editor()?.value).toBe('')
  expect(root.querySelector('.picture-open')).toBeNull()
  await type('第二单的虚构记录')
  await click('提交审核')
  await click('确认提交')
  await contains('已提交，等待审核')
  expect(posts().map(([url]) => url)).toEqual([`${api}/S1/tasks/second/actions`])
  expect(JSON.parse(String(posts()[0][1].body))).not.toHaveProperty('photos')
  expect([...readDrafts().drafts.keys()]).toEqual(['first'])
  tasks[0] = original
  await click('刷新')
  await contains('#FIRST')
  expect(text()).not.toContain('流转记录不完整')
  await click('#FIRST')
  expect(editor()?.value).toBe('第一单的虚构记录')
  expect(field('.photo-name').textContent).toContain('光伏阵列')
})

it('提交时发现流转缺失，手动重试只刷新，权限失效时隐藏原单和异常数量', async () => {
  const original = tasks[0]
  await mount()
  await type('待核对虚构结果')
  request.mockResolvedValueOnce(json({ error: '巡检流转资料不完整或与当前版本不符，仅可查看，请核实' }, 409))
  await click('提交审核')
  await click('确认提交')
  await contains('流转记录不完整，暂不能提交')
  expect(editor()?.readOnly).toBe(true)
  tasks = [{ ...original, history: [] }]
  await click('手动重试')
  await contains('1 张巡检单的流转记录不完整')
  expect(editor()).toBeNull()
  request.mockResolvedValueOnce(json({}, 401))
  await click('刷新任务')
  await contains('登录已失效')
  expect(text()).not.toContain(original.id)
  expect(text()).not.toContain('流转记录不完整')
  tasks = [original]
  await click('手动重试')
  await contains('#DEMO01')
  expect(editor()).toBeNull()
  await click('#DEMO01')
  expect(editor()?.value).toBe('待核对虚构结果')
  expect(posts()).toHaveLength(1)
})

it('服务回执缺少历史逐项答案时保留草稿，读取到完整回执再清除', async () => {
  tasks = [transition(transition(structured(), 'submit', '摘录', answers), 'return', '补充图例')]
  await mount()
  await type('已补充图例')
  request.mockImplementationOnce(async () => {
    tasks[0] = transition(tasks[0], 'submit', '已补充图例', answers)
    const incomplete = structuredClone(tasks[0])
    delete incomplete.history[incomplete.version - 1].answers
    return json(incomplete)
  })
  await click('重新提交')
  await click('确认提交')
  await contains('未能确认提交结果')
  expect(readDrafts().drafts.get('demo01')?.answers).toEqual(answers)
  await click('手动重试')
  await contains('已提交，等待审核')
  expect(readDrafts().drafts.size).toBe(0)
  expect(posts()).toHaveLength(1)
})

it('快照发生变化时旧明细只能核对，不能直接套用到另一版项目', async () => {
  tasks = [structured()]
  await mount()
  await type('旧版示意图', remark())
  tasks = [{ ...structured(), planVersion: 6 }]
  await click('刷新')
  await contains('巡检项目已变更')
  expect(text()).toContain('旧版示意图')
  expect(text()).not.toContain('采用草稿')
  expect(button('提交审核').disabled).toBe(true)
  await click('舍弃草稿')
  await click('确认舍弃')
  expect(remark().value).toBe('')
  expect(field<HTMLFieldSetElement>('.checklist fieldset').disabled).toBe(false)
})

function virtualCanvas() {
  const noop = () => undefined
  const drawing = {
    createLinearGradient: () => ({ addColorStop: noop }),
    fillRect: noop,
    fillText: noop,
    fill: noop,
    beginPath: noop,
    lineTo: noop,
    arc: noop,
    save: noop,
    restore: noop,
    translate: noop,
    transform: noop,
  }
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(drawing as unknown as CanvasRenderingContext2D)
  return vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(jpeg.dataUrl)
}

it('同名不同日的部分答案、总结和虚构图卡按单恢复，重载只提示本单需重选的数量', async () => {
  tasks = [structured(), { ...structured(), id: 'demo02', plannedDate: '2026-11-26' }]
  virtualCanvas()
  await mount()
  await type('甲单草稿')
  await type('图例甲', remark())
  await click('光伏阵列')
  await click('计划 2026-11-26')
  expect(editor()?.value).toBe('')
  expect(remark().value).toBe('')
  expect(root.querySelector('.photo-name')).toBeNull()
  await type('乙单草稿')
  await type('图例乙', remark())
  await click('箱变外观')
  await click('设备铭牌')
  await click('计划 2026-11-25')
  expect(editor()?.value).toBe('甲单草稿')
  expect(remark().value).toBe('图例甲')
  expect(field('.photo-name').textContent).toContain('光伏阵列')
  expect(root.querySelectorAll('.photo-name')).toHaveLength(1)
  await unmount()
  await mount()
  expect(text()).toContain('还有 1 张照片需要重新选择')
  await click('计划 2026-11-26')
  expect(text()).toContain('还有 2 张照片需要重新选择')
  expect(editor()?.value).toBe('乙单草稿')
  expect(remark().value).toBe('图例乙')
  await click('舍弃草稿')
  await click('确认舍弃')
  expect([...readDrafts().drafts.keys()]).toEqual(['demo01'])
  expect(posts()).toHaveLength(0)
})

it('同名任务退回重填只保留当前任务的照片引用和补正明细', async () => {
  tasks = ['2026-11-25', '2026-11-26'].map((plannedDate, index) => {
    const task = { ...structured(), id: `demo${index}`, plannedDate }
    const submitted = transition(task, 'submit', `虚构记录 ${index}`, answers)
    submitted.photos = [{ id: `photo${index}`, name: png.name, mime: 'image/png', size: 102 }]
    submitted.history[1].photos = submitted.photos
    return transition(submitted, 'return', `补正图例 ${index}`)
  })
  await mount()
  await click('保留此图')
  await type('补正甲', remark())
  await click('计划 2026-11-26')
  expect(editor()?.value).toBe('虚构记录 1')
  expect(remark().value).toBe('蓝色图例')
  expect(button('保留此图').getAttribute('aria-pressed')).toBe('false')
  await click('保留此图')
  await type('补正乙', remark())
  await unmount()
  await mount()
  expect(remark().value).toBe('补正甲')
  expect(button('已保留 · 移除').getAttribute('aria-pressed')).toBe('true')
  const { drafts } = readDrafts()
  expect(drafts.get('demo0')?.photos).toEqual([{ id: 'photo0' }])
  expect(drafts.get('demo1')?.photos).toEqual([{ id: 'photo1' }])
  await click('已保留 · 移除')
  await click('重新提交')
  await click('确认提交')
  await contains('已提交，等待审核')
  expect(posts()[0][0]).toBe(`${api}/S1/tasks/demo0/actions`)
  expect(JSON.parse(String(posts()[0][1].body))).not.toHaveProperty('photos')
  await click('下一项待办')
  expect(remark().value).toBe('补正乙')
  expect(button('已保留 · 移除').getAttribute('aria-pressed')).toBe('true')
  expect([...readDrafts().drafts.keys()]).toEqual(['demo1'])
})

it('虚构样例可放大和移除，重载不保存图像且须明确重选或放弃', async () => {
  const encode = virtualCanvas()
  await mount()
  expect(encode).not.toHaveBeenCalled()
  await click('光伏阵列')
  await type('虚构图卡')
  await click('箱变外观')
  await click('设备铭牌')
  expect(text()).toContain('已选 3 / 3')
  expect(button('光伏阵列').disabled).toBe(true)
  expect(encode).toHaveBeenCalledTimes(3)
  await act(() => field<HTMLButtonElement>('.picture-open').click())
  expect(field<HTMLDialogElement>('.lightbox').open).toBe(true)
  await act(() => field<HTMLButtonElement>('[aria-label="关闭大图"]').click())
  await click('移除')
  expect(text()).toContain('已选 2 / 3')
  const persisted = localStorage.getItem(localStorage.key(0) ?? '') ?? ''
  expect(persisted).not.toContain('data:image')
  expect(persisted).not.toContain('虚构样例-')
  expect(JSON.parse(persisted).missingPhotos).toBe(2)
  await unmount()
  await mount()
  expect(text()).toContain('还有 2 张照片需要重新选择')
  expect(button('提交审核').disabled).toBe(true)
  await click('设备铭牌')
  expect(button('提交审核').disabled).toBe(true)
  await click('本次不补这 1 张')
  expect(button('提交审核').disabled).toBe(false)
  await click('提交审核')
  await click('确认提交')
  await contains('未能确认提交结果')
  expect(JSON.parse(String(posts()[0][1].body)).photos).toEqual([
    { name: '虚构样例-设备铭牌.jpg', dataUrl: jpeg.dataUrl },
  ])
  expect(readDrafts().drafts.get('demo01')?.missingPhotos).toBe(1)
  await click('手动重试')
  await contains('旧版草稿')
  expect(readDrafts().drafts.size).toBe(1)
})

const localInput = () => field<HTMLInputElement>('.photo-picker input[type="file"]')
const localTiles = () => Array.from(root.querySelectorAll<HTMLImageElement>('.photo-picker .picture-open img'))

it('逐张选入同名、空格折叠同名文件，与同名图卡独立移除再选，按实际顺序发送', async () => {
  const [a, b] = await colorBlocks(5, 3)
  const name = '虚构样例-光伏阵列 图.png'
  const spaced = '虚构样例-光伏阵列  图.png'
  const card = { name, dataUrl: png.dataUrl }
  vi.spyOn(samplePhotos, 'makeSample').mockReturnValue(card)
  await mount()
  await type('虚构选图')
  const input = localInput()
  expect(input.accept).toBe('image/png,image/jpeg')
  expect(input.multiple).toBe(false)
  expect(input.hasAttribute('capture')).toBe(false)
  expect(text()).toContain('请勿选择真实人员或现场照片')
  const open = vi.spyOn(input, 'click')
  expect(open).not.toHaveBeenCalled()
  await click('选择本机虚构图片')
  expect(open).toHaveBeenCalledOnce()
  const first = sampleFile(a, `  ${name} `)
  await pickFile(input, first)
  await contains('已选 1 / 3')
  expect(input.files?.length).toBe(0)
  expect(button('光伏阵列').disabled).toBe(false)
  await click('光伏阵列')
  expect(button('光伏阵列').disabled).toBe(true)
  await pickFile(input, sampleFile(b, spaced))
  await contains('已选 3 / 3')
  expect(input.disabled).toBe(true)
  expect(button('选择本机虚构图片').disabled).toBe(true)
  expect(localTiles().map(image => image.src)).toEqual([a.dataUrl, png.dataUrl, b.dataUrl])
  for (const i of [1, 2, 3]) expect(text()).toContain(`第 ${i} 张，共 3 张`)
  const second = localTiles()[1]
  await click('移除')
  expect(localTiles()[0]).toBe(second)
  expect(button('光伏阵列').disabled).toBe(true)
  await pickFile(input, first)
  await contains('已选 3 / 3')
  expect(localTiles().map(image => image.src)).toEqual([png.dataUrl, b.dataUrl, a.dataUrl])
  await act(() => localTiles()[1].closest('button')?.click())
  expect(field<HTMLImageElement>('dialog[open] img').src).toBe(b.dataUrl)
  await act(() => field<HTMLButtonElement>('dialog[open] button').click())
  expect(request.mock.calls).toHaveLength(2)
  const persisted = JSON.stringify(localStorage)
  for (const value of [name, spaced, 'data:image', 'blob:']) expect(persisted).not.toContain(value)
  expect(readDrafts().drafts.get('demo01')?.missingPhotos).toBe(3)
  request.mockRejectedValueOnce(new TypeError('offline'))
  await click('提交审核')
  await click('确认提交')
  await contains('提交结果尚未确认')
  expect(posts()).toHaveLength(1)
  expect(JSON.parse(String(posts()[0][1].body)).photos).toEqual([card, { ...b, name: spaced }, { ...a, name }])
  expect(localTiles()).toHaveLength(3)
  expect(JSON.stringify(localStorage)).toBe(persisted)
})

it('逐项任务重开后只记需重选数，误选、无效或无法读取都保留其他选图和原稿', async () => {
  tasks = [{ ...structured(), inspectionItems: [items[3]] }]
  await mount()
  await type('虚构总结')
  await type('虚构图例', remark())
  for (const [index, image] of [png, jpeg].entries()) {
    await pickFile(localInput(), sampleFile(image))
    await contains(`已选 ${index + 1} / 3`)
  }
  await unmount()
  await mount()
  expect(text()).toContain('还有 2 张照片需要重新选择')
  expect(localTiles()).toHaveLength(0)
  await pickFile(localInput(), sampleFile(jpeg))
  await contains('已选 1 / 3')
  const saved = JSON.stringify(localStorage)
  await pickFile(localInput())
  await pickFile(localInput(), sampleFile(png), sampleFile(jpeg))
  await contains('每次选择一张')
  await pickFile(localInput(), new File(['虚构'], '虚构.png', { type: 'image/png' }))
  await contains('图片格式不符')
  vi.spyOn(FileReader.prototype, 'readAsDataURL').mockImplementationOnce(function (this: FileReader) {
    this.dispatchEvent(new ProgressEvent('error'))
    this.dispatchEvent(new ProgressEvent('loadend'))
  })
  await pickFile(localInput(), sampleFile(png))
  await contains('照片读取失败')
  expect(JSON.stringify(localStorage)).toBe(saved)
  expect(localTiles().map(image => image.src)).toEqual([jpeg.dataUrl])
  expect(editor()?.value).toBe('虚构总结')
  expect(remark().value).toBe('虚构图例')
  expect(button('提交审核').disabled).toBe(true)
  expect(text()).toContain('还有 1 张照片需要重新选择')
  await pickFile(localInput(), sampleFile(png))
  await contains('已选 2 / 3')
  expect(button('提交审核').disabled).toBe(false)
  expect(text()).not.toContain('照片读取失败')
  expect(posts()).toHaveLength(0)
})

it.each(['取消读取', '离页', '卸载'])('本机读图时禁止提交和切单，%s 后迟到的图片不能进入当前稿或邻单', async reason => {
  tasks.push(assigned('demo02', '虚构邻单'))
  await mount()
  await type('虚构原稿')
  const saved = JSON.stringify(localStorage)
  const slow = pauseDecode()
  const decode = vi.spyOn(HTMLImageElement.prototype, 'decode').mockReturnValueOnce(slow.result)
  await pickFile(localInput(), sampleFile(png))
  await vi.waitFor(() => expect(decode).toHaveBeenCalledOnce())
  expect(text()).toContain('正在读取本机图片')
  expect(localInput().disabled).toBe(true)
  for (const selector of [
    '.actions .primary',
    '.back',
    '.row',
    '.search input',
    '.list-heading button',
    '.sample-buttons button',
  ]) {
    const control = field<HTMLButtonElement>(selector)
    expect(control.disabled).toBe(true)
    control.click()
  }
  const leave = () => window.dispatchEvent(new Event('beforeunload', { cancelable: true }))
  expect(leave()).toBe(false)
  if (reason === '卸载') {
    await unmount()
    await mount()
  } else if (reason === '离页') {
    await act(() => {
      window.dispatchEvent(new Event('pagehide'))
    })
    await contains('本机读图已取消')
    await click('手动重试')
    await contains('已连接')
  } else await click('取消读取')
  expect(leave()).toBe(true)
  expect(JSON.stringify(localStorage)).toBe(saved)
  await click('虚构邻单')
  await type('虚构邻单记录')
  await pickFile(localInput(), sampleFile(jpeg))
  await contains('已选 1 / 3')
  await act(async () => {
    slow.finish()
    await slow.result
  })
  expect(editor()?.value).toBe('虚构邻单记录')
  expect(localTiles().map(image => image.src)).toEqual([jpeg.dataUrl])
  await click('逆变器巡检')
  expect(editor()?.value).toBe('虚构原稿')
  expect(localTiles()).toHaveLength(0)
  expect(posts()).toHaveLength(0)
})

it('照片生成错误可恢复，不妨碍不带照片的旧单', async () => {
  const encode = virtualCanvas().mockReturnValueOnce('data:,')
  await mount()
  await type('虚构记录')
  await click('设备铭牌')
  expect(text()).toContain('样例图片格式异常')
  expect(encode).toHaveBeenCalledOnce()
  await click('设备铭牌')
  expect(text()).not.toContain('样例图片格式异常')
  await click('移除')
  await click('提交审核')
  await click('确认提交')
  await contains('已提交，等待审核')
  expect(JSON.parse(String(posts()[0][1].body))).not.toHaveProperty('photos')
})

const imageBytes = Buffer.from(png.dataUrl.split(',')[1], 'base64')
const originalPhoto = { id: 'first', name: '虚构 色块.png', mime: 'image/png' as const, size: imageBytes.length }
const similarPhoto = { ...originalPhoto, id: 'second', name: '虚构  色块.png' }

function withPhotos(task: Task, photos: NonNullable<Task['photos']>) {
  const sent = transition(task, 'submit', '虚构附图')
  sent.photos = photos
  sent.history[task.version].photos = photos
  return sent
}

function photoResponse(valid = true) {
  const digest = createHash('sha256').update(imageBytes).digest('base64')
  return new Response(imageBytes, {
    headers: { 'Content-Type': 'image/png', 'Content-Digest': valid ? `sha-256=:${digest}:` : 'sha-256=:bad:' },
  })
}

const uploaded = { ...originalPhoto, name: png.name }

it('巡检退回重报核对新图与沿用顺序，返回修改保留原稿和选图', async () => {
  tasks = [transition(withPhotos(assigned(), [originalPhoto]), 'return', '虚构补图')]
  const fallback = request.getMockImplementation()
  if (!fallback) throw new Error('未初始化请求')
  request.mockImplementation(async (url, init) => (url.includes('/evidence/') ? photoResponse() : fallback(url, init)))
  virtualCanvas()
  await mount()
  await type('虚构补正说明')
  await click('光伏阵列')
  await click('保留此图')
  await click('重新提交')
  const dialog = field('dialog.inspection-review[open]')
  expect(dialog.textContent).toContain('核对退回重报')
  expect(dialog.textContent).toContain('工单第 3 版')
  expect(dialog.textContent).toContain('本次照片 · 2 张')
  expect([...dialog.querySelectorAll('li strong')].map(el => el.textContent)).toEqual([
    '第 1 张 · 新图',
    '第 2 张 · 沿用上次第 1 张',
  ])
  await click('返回修改')
  expect(root.querySelector('dialog.inspection-review')).toBeNull()
  expect(editor()?.value).toBe('虚构补正说明')
  expect(field('.photo-picker').textContent).toContain('已选 2 / 3')
  expect(readDrafts().drafts.get(tasks[0].id)?.note).toBe('虚构补正说明')
  expect(posts()).toHaveLength(0)
})

it('退回草稿重开，旧图移除再保留不能抵扣待补新图，满三张时为重选留位', async () => {
  const first = transition(structured(), 'submit', '虚构初检', answers)
  first.photos = [uploaded, similarPhoto]
  first.history[1].photos = first.photos
  tasks = [transition(first, 'return', '虚构补图')]
  virtualCanvas()
  await mount()
  await click('保留此图')
  await click('光伏阵列')
  await click('设备铭牌')
  await unmount()
  await mount()
  await contains('还有 2 张照片需要重新选择')
  await click('已保留 · 移除')
  await click('保留此图')
  expect(readDrafts().drafts.get(first.id)).toMatchObject({ missingPhotos: 2, photos: [{ id: uploaded.id }] })
  expect(button('重新提交').disabled).toBe(true)
  expect(button('保留此图').disabled).toBe(true)
  await click('光伏阵列')
  expect(text()).toContain('还有 1 张照片需要重新选择')
  expect(button('重新提交').disabled).toBe(true)
  await click('本次不补这 1 张')
  expect(button('保留此图').disabled).toBe(false)
  await click('保留此图')
  expect(button('重新提交').disabled).toBe(false)
  expect(posts()).toHaveLength(0)
})

it('采用跨版草稿时分开核实失效旧图和重开后待补新图，编辑和重开后仍能区分', async () => {
  const first = transition(withPhotos(assigned(), [originalPhoto]), 'return', '更正图片')
  tasks = [first]
  virtualCanvas()
  await mount()
  await click('保留此图')
  await click('光伏阵列')
  await unmount()
  tasks = [transition(withPhotos(first, [similarPhoto]), 'return', '再次更正')]
  await mount()
  await click('采用草稿')
  await type('虚构补充')
  await unmount()
  await mount()
  await contains('还有 2 张照片需要重新选择')
  await click('保留此图')
  expect(text()).toContain('还有 1 张照片需要重新选择')
  await click('已保留 · 移除')
  await click('保留此图')
  expect(button('重新提交').disabled).toBe(true)
  await click('光伏阵列')
  expect(button('重新提交').disabled).toBe(false)
  expect(posts()).toHaveLength(0)
})

it('逐项退回后本机 JPEG、旧图、PNG 混合提交，回读原字节后清稿，归档仍能查到两轮', async () => {
  const first = transition(structured(), 'submit', '虚构初检', answers)
  first.photos = [originalPhoto]
  first.history[1].photos = first.photos
  const returned = transition(first, 'return', '虚构补图')
  tasks = [returned]
  const bytes = Buffer.from(jpeg.dataUrl.split(',')[1], 'base64')
  const added = { id: 'new-jpeg', name: jpeg.name, mime: 'image/jpeg' as const, size: bytes.length }
  const fallback = request.getMockImplementation()
  if (!fallback) throw new Error('未初始化请求')
  request.mockImplementation(async (url, init) => {
    if (url.endsWith('/new-jpeg')) return new Response(bytes, { headers: { 'Content-Type': 'image/jpeg' } })
    if (url.includes('/evidence/')) return photoResponse()
    return fallback(url, init)
  })
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:sample')
  await mount()
  await type('虚构补正')
  await type('新图例', remark())
  await pickFile(localInput(), sampleFile(jpeg))
  await contains('已选 1 / 3')
  await click('保留此图')
  await pickFile(localInput(), sampleFile(png))
  await contains('已选 3 / 3')
  expect(localInput().disabled).toBe(true)
  const updated = [...answers.slice(0, 3), { itemId: 'remark', value: '新图例' }]
  const sent = transition(returned, 'submit', '虚构补正', updated)
  sent.photos = [added, originalPhoto, { ...uploaded, id: 'new-png' }]
  sent.history[3].photos = sent.photos
  request.mockResolvedValueOnce(json(sent))
  await click('重新提交')
  await click('确认提交')
  await contains('已提交，等待审核')
  expect(JSON.parse(String(posts()[0][1].body))).toMatchObject({
    version: 3,
    note: '虚构补正',
    answers: updated,
    photos: [jpeg, { id: originalPhoto.id }, png],
  })
  expect(readDrafts().drafts.size).toBe(0)
  tasks = [transition(sent, 'archive', '虚构通过')]
  await click('刷新')
  await contains('审核通过，已归档')
  expect(root.querySelector('.photo-picker, input[type="file"]')).toBeNull()
  expect(root.querySelectorAll('.submitted-photos .photo-tile')).toHaveLength(3)
  expect(root.querySelectorAll('.history-photos')).toHaveLength(2)
  expect(posts()).toHaveLength(1)
})
const checkedPaths = () => request.mock.calls.filter(([url]) => url.includes('/evidence/'))

async function prepareUpload() {
  vi.spyOn(samplePhotos, 'makeSample').mockReturnValue(png)
  await mount()
  await type('虚构附图')
  await click('光伏阵列')
}

function saveElsewhere(task: Task, report: Parameters<typeof writeDraft>[1]) {
  const previous = readDrafts().drafts.get(task.id)
  const saved = writeDraft(task, report, previous)
  expect(saved.temporary).toBeFalsy()
}

it.each(['同一毫秒', '不同毫秒'])('%s改稿后旧页续写只留本页，保留两页图例和各自选图', async timing => {
  tasks = [{ ...structured(), inspectionItems: [items[3]] }]
  virtualCanvas()
  await mount()
  await type('虚构甲图例', remark())
  await type('虚构甲原稿')
  await click('光伏阵列')
  const key = localStorage.key(0)!
  const initial = JSON.parse(localStorage.getItem(key)!)
  const other = JSON.stringify({
    ...initial,
    savedAt: timing === '同一毫秒' ? initial.savedAt : '2030-01-01T00:00:00Z',
    note: '虚构乙补写',
    answers: [{ itemId: 'remark', value: '虚构乙图例' }],
    missingPhotos: 3,
  })
  localStorage.setItem(key, other)
  await type('虚构甲原稿续填')
  expect(localStorage.getItem(key)).toBe(other)
  expect(text()).toContain('其他页面')
  expect(text()).toContain('仅暂存本页')
  expect(button('提交审核').disabled).toBe(true)
  await type('虚构甲继续填写')
  await click('箱变外观')
  await click('刷新')
  await contains('已连接')
  expect(editor()?.value).toBe('虚构甲继续填写')
  expect(remark().value).toBe('虚构甲图例')
  expect(text()).toContain('已选 2 / 3')
  await click('舍弃本页修改')
  await click('取消')
  expect(editor()?.value).toBe('虚构甲继续填写')
  await click('舍弃本页修改')
  await click('确认舍弃')
  expect(editor()?.readOnly).toBe(true)
  expect(localStorage.getItem(key)).toBe(other)
  await click('刷新')
  await contains('已连接')
  expect(editor()?.value).toBe('虚构乙补写')
  expect(remark().value).toBe('虚构乙图例')
  expect(text()).toContain('需重选 3 张照片')
  expect(text()).not.toContain('其他页面')
  await type('虚构核对后续填')
  expect(readDrafts().drafts.get(tasks[0].id)).toMatchObject({ note: '虚构核对后续填', missingPhotos: 3 })
  expect(posts()).toHaveLength(0)
})

it('同页连续输入在重新渲染前仍以最后一次成功写入为准', async () => {
  await mount()
  const input = field<HTMLTextAreaElement>('#result')
  await act(() => {
    for (const value of ['虚构原文', '虚构续写']) {
      input.value = value
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }
  })
  expect(readDrafts().drafts.get(tasks[0].id)?.note).toBe('虚构续写')
  expect(text()).not.toContain('仅暂存本页')
})

it('同毫秒等量换图，即使没有 randomUUID 也不接管另一页的稿件', async () => {
  vi.stubGlobal('crypto', { getRandomValues: crypto.getRandomValues.bind(crypto) })
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    virtualCanvas()
    await mount()
    await click('光伏阵列')
    saveElsewhere(tasks[0], { note: '', answers: [], photos: [jpeg] })
    const key = localStorage.key(0)!
    const other = localStorage.getItem(key)
    expect(other).not.toContain(jpeg.name)
    expect(other).not.toContain('data:image')
    await type('虚构本页补写')
    expect(text()).toContain('仅暂存本页')
    expect(localStorage.getItem(key)).toBe(other)
  } finally {
    vi.useRealTimers()
  }
})

it('演示草稿版本无法生成时保留上次存稿和本页输入', async () => {
  await mount()
  await type('虚构原稿')
  vi.stubGlobal('crypto', {})
  await type('虚构续写')
  expect(editor()?.value).toBe('虚构续写')
  expect(text()).toContain('仅暂存本页')
  expect(readDrafts().drafts.get(tasks[0].id)?.note).toBe('虚构原稿')
})

it.each([false, true])('退回单本页有稿为 %s，另一页在重提前改稿时不发请求也不清稿', async edited => {
  tasks = [transition(transition(assigned(), 'submit', '虚构原报'), 'return', '虚构补记')]
  await mount()
  if (edited) await type('虚构本页补写')
  saveElsewhere(tasks[0], { note: '虚构另一页重填', answers: [], missingPhotos: 1 })
  await click('重新提交')
  await click('确认提交')
  expect(posts()).toHaveLength(0)
  expect(text()).toContain('其他页面')
  expect(editor()?.value).toBe(edited ? '虚构本页补写' : '虚构原报')
  expect(readDrafts().drafts.get(tasks[0].id)?.note).toBe('虚构另一页重填')
  expect(button('重新提交').disabled).toBe(true)
})

it('本页原来无稿，首次选图时已有另一页存稿，连改或移除图片不覆盖对方', async () => {
  virtualCanvas()
  await mount()
  saveElsewhere(tasks[0], { note: '虚构另一页', answers: [], missingPhotos: 1 })
  const saved = localStorage.getItem(localStorage.key(0)!)
  await click('光伏阵列')
  await contains('已选 1 / 3')
  await type('虚构新记录')
  await click('移除')
  expect(localStorage.getItem(localStorage.key(0)!)).toBe(saved)
  expect(button('提交审核').disabled).toBe(true)
  await unmount()
  await mount()
  expect(editor()?.value).toBe('虚构另一页')
  expect(text()).toContain('需重选 1 张照片')
})

it.each(['getItem', 'setItem'] as const)('续写时 %s 异常只暂存本页，恢复后仍核对上次成功保存的稿', async method => {
  await mount()
  await type('虚构原文')
  const storage = localStorage
  vi.stubGlobal('localStorage', {
    getItem: storage.getItem.bind(storage),
    setItem: storage.setItem.bind(storage),
    [method]: () => { throw new DOMException('denied') },
  })
  await type('虚构本页暂存')
  vi.stubGlobal('localStorage', storage)
  expect(editor()?.value).toBe('虚构本页暂存')
  expect(text()).toContain('仅暂存本页')
  expect(text()).not.toContain('其他页面')
  expect(readDrafts().drafts.get(tasks[0].id)?.note).toBe('虚构原文')
  await type('虚构恢复保存')
  expect(text()).not.toContain('仅暂存本页')
  expect(readDrafts().drafts.get(tasks[0].id)?.note).toBe('虚构恢复保存')
})

it('迟到的首报保护另一页的退回稿，核站后重读，另一页归档后不再显示旧稿或冲突', async () => {
  const sent = withPhotos(assigned(), [uploaded])
  const returned = transition(sent, 'return', '虚构补照')
  await prepareUpload()
  let finish!: (response: Response) => void
  request.mockImplementationOnce(
    () =>
      new Promise(resolve => {
        finish = resolve
      }),
  )
  await click('提交审核')
  await click('确认提交')
  tasks = [returned]
  saveElsewhere(returned, { note: '另一页的虚构补记', answers: [], photos: [{ id: uploaded.id }], missingPhotos: 2 })
  const fallback = request.getMockImplementation()
  if (!fallback) throw new Error('未初始化请求')
  request.mockImplementation((url, init) =>
    url.includes('/evidence/') ? Promise.resolve(photoResponse()) : fallback(url, init),
  )
  finish(json(sent))
  await contains('已提交，等待审核')
  expect(text()).toContain('其他页面')
  expect(text()).toContain('刷新列表')
  expect(text()).not.toContain('未能清除')
  expect(readDrafts().drafts.get(sent.id)?.task.version).toBe(3)
  request.mockResolvedValueOnce(json({}, 403))
  await click('刷新')
  await contains('无本站巡检权限')
  expect(text()).not.toContain('另一页的虚构补记')
  expect(text()).not.toContain('其他页面')
  await click('手动重试')
  await contains('任务第 3 版')
  expect(editor()?.value).toBe('另一页的虚构补记')
  expect(text()).toContain('已选 1 / 3')
  expect(text()).toContain('需重选 2 张照片')
  expect(button('重新提交').disabled).toBe(true)
  expect(text()).not.toContain('其他页面')
  localStorage.removeItem(localStorage.key(0)!)
  tasks = [transition(transition(returned, 'submit', '虚构再报'), 'archive', '虚构通过')]
  await click('刷新')
  await contains('任务第 5 版')
  expect(root.querySelector('.old-draft,.storage-warning')).toBeNull()
  expect(text()).not.toContain('另一页的虚构补记')
  expect(editor()).toBeNull()
  expect(posts()).toHaveLength(1)
})

it('确认舍弃时同一毫秒另一页写入的草稿也保留，刷新后才能处理', async () => {
  await mount()
  await type('虚构原稿')
  await click('舍弃草稿')
  const key = localStorage.key(0)
  const saved = readDrafts().drafts.get(tasks[0].id)
  if (!key || !saved) throw new Error('未找到本机草稿')
  const other = { ...saved, note: '另一页虚构改稿' }
  localStorage.setItem(key, JSON.stringify(other))
  await click('确认舍弃')
  expect(readDrafts().drafts.get(other.task.id)?.note).toBe(other.note)
  expect(editor()?.readOnly).toBe(true)
  await contains('其他页面')
  expect(field('footer').textContent).toContain('请刷新列表后再填写')
  expect(field('footer').textContent).not.toContain('输入后自动存为')
  await click('刷新')
  await contains('已连接')
  expect(editor()?.value).toBe(other.note)
  expect(text()).not.toContain('其他页面')
  await click('舍弃草稿')
  saveElsewhere(tasks[0], { note: '另一页再次补记', answers: [] })
  await click('刷新')
  await contains('已连接')
  expect(editor()?.value).toBe('另一页再次补记')
  expect(text()).not.toContain('确认舍弃')
  await click('舍弃草稿')
  await click('确认舍弃')
  expect(localStorage.length).toBe(0)
  expect(posts()).toHaveLength(0)
})

it('删除权限异常保留真实警告和本页内容，可以重新舍弃', async () => {
  await mount()
  await type('虚构本页记录')
  const storage = localStorage
  const remove = vi.fn(() => {
    throw new DOMException('denied')
  })
  vi.stubGlobal('localStorage', { getItem: storage.getItem.bind(storage), removeItem: remove })
  await click('舍弃草稿')
  await click('确认舍弃')
  vi.stubGlobal('localStorage', storage)
  expect(remove).toHaveBeenCalledOnce()
  expect(text()).toContain('本机草稿未能清除')
  expect(text()).not.toContain('其他页面')
  expect(editor()?.value).toBe('虚构本页记录')
  await click('舍弃草稿')
  await click('确认舍弃')
  expect(root.querySelector('.storage-warning')).toBeNull()
  expect(localStorage.length).toBe(0)
})

it('读回其他页面的稿后，下一次列表刷新等待期间新选的原图不能被存储副本覆盖', async () => {
  await mount()
  await type('虚构本页原稿')
  saveElsewhere(tasks[0], { note: '虚构另一页', answers: [] })
  await click('舍弃草稿')
  await click('确认舍弃')
  await click('刷新')
  await contains('已连接')
  expect(editor()?.value).toBe('虚构另一页')
  const finish = delayStations()
  await click('刷新')
  await type('虚构本页补记')
  vi.spyOn(samplePhotos, 'makeSample').mockReturnValue(png)
  await click('光伏阵列')
  await contains('已选 1 / 3')
  finish()
  await contains('已连接')
  expect(editor()?.value).toBe('虚构本页补记')
  expect(text()).toContain('已选 1 / 3')
  expect(button('提交审核').disabled).toBe(false)
  expect(posts()).toHaveLength(0)
})

it('同号冲突后首次刷新已归档且存储已清，不留冲突提示或旧稿', async () => {
  await mount()
  await type('虚构初报')
  const sent = transition(tasks[0], 'submit', '虚构初报')
  const returned = transition(sent, 'return', '核对后补记')
  request.mockImplementationOnce(async () => {
    saveElsewhere(returned, { note: '虚构再报', answers: [] })
    return json(sent)
  })
  await click('提交审核')
  await click('确认提交')
  await contains('其他页面')
  localStorage.clear()
  tasks = [transition(transition(returned, 'submit', '虚构再报'), 'archive', '虚构审核')]
  await click('刷新')
  await contains('审核通过，已归档')
  expect(text()).toContain('虚构再报')
  expect(root.querySelector('.old-draft,.storage-warning')).toBeNull()
  expect(posts()).toHaveLength(1)
})

it('新图字节不符或重读失败保留原稿和选图，归档后按首次提交核实再清稿', async () => {
  const saved = withPhotos(assigned(), [uploaded])
  await prepareUpload()
  const wrong = () => new Response(Buffer.alloc(imageBytes.length), { headers: { 'Content-Type': uploaded.mime } })
  request.mockResolvedValueOnce(json(saved)).mockResolvedValueOnce(wrong())
  await click('提交审核')
  await click('确认提交')
  await contains('新照片未核实')
  expect(editor()?.readOnly).toBe(true)
  expect(button('提交审核').disabled).toBe(true)
  expect(field('.photo-picker img').getAttribute('src')).toBe(png.dataUrl)
  expect(readDrafts().drafts.get(saved.id)?.missingPhotos).toBe(1)
  tasks = [transition(saved, 'archive', '虚构归档')]
  const fallback = request.getMockImplementation()
  if (!fallback) throw new Error('未初始化请求')
  let status = 503
  request.mockImplementation(async (url, init) => {
    if (!url.includes('/evidence/')) return fallback(url, init)
    return status === 503 ? json({}, 503) : status === 200 ? photoResponse() : wrong()
  })
  for (status of [503, 409]) {
    await click('手动重试')
    await vi.waitFor(() => expect(button('手动重试').disabled).toBe(false))
    expect(text()).toContain('新照片未核实')
    expect(editor()?.readOnly).toBe(true)
    expect(readDrafts().drafts.get(saved.id)?.note).toBe('虚构附图')
  }
  expect(checkedPaths()).toHaveLength(3)
  status = 200
  await click('手动重试')
  await contains('审核通过，已归档')
  expect(readDrafts().drafts.size).toBe(0)
  expect(posts()).toHaveLength(1)
})

it('丢失回执后两处引用一起互换新图号，重读必须核对每个编号对应的原图', async () => {
  const [a, b] = (await colorBlocks(4, 3)).map(photo => ({ ...photo, name: '虚构同名图.png' }))
  vi.spyOn(samplePhotos, 'makeSample').mockReturnValueOnce(a).mockReturnValueOnce(b)
  await mount()
  await type('虚构附图')
  await click('光伏阵列')
  await click('箱变外观')
  request.mockRejectedValueOnce(new TypeError('offline'))
  await click('提交审核')
  await click('确认提交')
  await contains('提交结果尚未确认')
  const [left, right] = [a, b].map(photo => Buffer.from(photo.dataUrl.split(',')[1], 'base64'))
  expect(left).not.toEqual(right)
  const refs = ['left', 'right'].map(id => ({ ...originalPhoto, id, name: a.name, size: left.length }))
  const fallback = request.getMockImplementation()
  if (!fallback) throw new Error('未初始化请求')
  request.mockImplementation(async (url, init) => {
    if (!url.includes('/evidence/')) return fallback(url, init)
    return new Response(url.endsWith('/left') ? left : right, { headers: { 'Content-Type': 'image/png' } })
  })
  tasks = [withPhotos(assigned(), [...refs].reverse())]
  await click('手动重试')
  await contains('新照片未核实')
  expect(checkedPaths().map(([url]) => url.split('/').at(-1))).toEqual(['right', 'left'])
  expect(readDrafts().drafts.get('demo01')?.missingPhotos).toBe(2)
  tasks = [withPhotos(assigned(), refs)]
  await click('手动重试')
  await contains('已提交，等待审核')
  expect(readDrafts().drafts.size).toBe(0)
  expect(posts()).toHaveLength(1)
})

it('仅沿用旧图时缺件、解码失败均保稿，重查依据原轮次，不以归档末轮同名图代替', async () => {
  const before = transition(withPhotos(assigned(), [originalPhoto]), 'return', '虚构退回')
  const sent = withPhotos(before, [originalPhoto])
  const later = withPhotos(transition(sent, 'return', '虚构再退回'), [{ ...originalPhoto, id: 'last' }])
  tasks = [before]
  const fallback = request.getMockImplementation()
  if (!fallback) throw new Error('未初始化请求')
  const path = `${api}/S1/evidence/${before.id}/first`
  const make = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:sample')
  const revoke = vi.spyOn(URL, 'revokeObjectURL')
  request.mockImplementation(async (url, init) => {
    if (url.endsWith('/actions')) return json(sent)
    if (url === path) return posts().length && tasks[0] === before ? json({}, 404) : photoResponse()
    return fallback(url, init)
  })
  await mount()
  await vi.waitFor(() => expect(make).toHaveBeenCalledTimes(1))
  await click('保留此图')
  await click('重新提交')
  await click('确认提交')
  await contains('沿用照片未核实')
  expect(checkedPaths().map(([url]) => url)).toEqual([path, path])
  expect(button('重新提交').disabled).toBe(true)
  expect(readDrafts().drafts.get(before.id)?.photos).toEqual([{ id: 'first' }])
  tasks = [transition(later, 'archive', '虚构归档')]
  const decode = vi.spyOn(HTMLImageElement.prototype, 'decode').mockRejectedValueOnce(new Error('损坏'))
  await click('手动重试')
  await vi.waitFor(() => expect(decode).toHaveBeenCalledTimes(1))
  await contains('沿用照片未核实')
  expect(revoke).toHaveBeenCalledWith('blob:sample')
  expect(readDrafts().drafts.size).toBe(1)
  await click('手动重试')
  await contains('审核通过，已归档')
  expect(
    checkedPaths()
      .slice(0, 4)
      .map(([url]) => url),
  ).toEqual([path, path, path, path])
  expect(readDrafts().drafts.size).toBe(0)
  expect(posts()).toHaveLength(1)
})

it('回执丢失再经历多轮退回，只校验原版本紧随的照片，不能以末轮同名图确认', async () => {
  const sent = withPhotos(assigned(), [uploaded])
  const next = withPhotos(transition(sent, 'return', '虚构退回'), [{ ...uploaded, id: 'later' }])
  await prepareUpload()
  request.mockRejectedValueOnce(new TypeError('offline'))
  await click('提交审核')
  await click('确认提交')
  await contains('提交结果尚未确认')
  tasks = [transition(next, 'return', '虚构再次退回')]
  const fallback = request.getMockImplementation()
  if (!fallback) throw new Error('未初始化请求')
  let mismatch = true
  request.mockImplementation(async (url, init) => {
    if (!url.includes('/evidence/')) return fallback(url, init)
    if (url.endsWith('/first') && mismatch)
      return new Response(Buffer.alloc(imageBytes.length), { headers: { 'Content-Type': uploaded.mime } })
    return photoResponse()
  })
  await click('手动重试')
  await contains('新照片未核实')
  expect(checkedPaths().map(([url]) => url)).toEqual([`${api}/S1/evidence/demo01/first`])
  expect(readDrafts().drafts.size).toBe(1)
  mismatch = false
  await click('手动重试')
  await contains('虚构再次退回')
  expect(checkedPaths()[1][0]).toBe(`${api}/S1/evidence/demo01/first`)
  expect(readDrafts().drafts.size).toBe(0)
  expect(posts()).toHaveLength(1)
})

it('恢复读图期间继续编辑时不清新稿，重新加载后没有原字节的旧稿须人工核对', async () => {
  await prepareUpload()
  request.mockRejectedValueOnce(new TypeError('offline'))
  await click('提交审核')
  await click('确认提交')
  await contains('提交结果尚未确认')
  tasks = [withPhotos(assigned(), [uploaded])]
  let done!: (response: Response) => void
  const pending = new Promise<Response>(resolve => {
    done = resolve
  })
  const fallback = request.getMockImplementation()
  if (!fallback) throw new Error('未初始化请求')
  request.mockImplementation(async (url, init) => (url.includes('/evidence/') ? pending : fallback(url, init)))
  await click('手动重试')
  await contains('核对照片中')
  await type('虚构补充')
  await type('虚构附图')
  await act(async () => {
    done(photoResponse())
    await pending
  })
  await contains('旧版草稿')
  expect(readDrafts().drafts.size).toBe(1)
  await unmount()
  await mount()
  expect(text()).toContain('旧版草稿')
  expect(text()).toContain('另需重选 1 张')
  expect(text()).not.toContain('请核对后再提交')
  tasks = [transition(tasks[0], 'archive', '虚构归档')]
  await click('刷新')
  await contains('审核通过，已归档')
  expect(field('.old-draft').textContent).toContain('另有 1 张新图在草稿中只记了张数。已归档，旧稿仅供核对')
  expect(field('.old-draft').textContent).not.toMatch(/重选|再提交|采用草稿/)
  expect(readDrafts().drafts.size).toBe(1)
  expect(posts()).toHaveLength(1)
})

it.each(['断线', '卸载', '其他页面改稿'])('%s 后迟到的直接核对结果不能清除新图草稿', async reason => {
  const sent = withPhotos(assigned(), [uploaded])
  await prepareUpload()
  let done!: (response: Response) => void
  const pending = new Promise<Response>(resolve => {
    done = resolve
  })
  request.mockResolvedValueOnce(json(sent)).mockReturnValueOnce(pending)
  await click('提交审核')
  await click('确认提交')
  await vi.waitFor(() => expect(checkedPaths()).toHaveLength(1))
  const signal = checkedPaths()[0][1].signal
  if (reason === '其他页面改稿') {
    const key = localStorage.key(0)
    if (!key) throw new Error('未找到本机草稿')
    const newer = { ...readDrafts().drafts.get(sent.id), savedAt: '2030-01-01T00:00:00Z', note: '虚构补记' }
    localStorage.setItem(key, JSON.stringify(newer))
  } else if (reason === '卸载') await unmount()
  else
    await act(() => {
      window.dispatchEvent(new Event('offline'))
    })
  expect(signal?.aborted).toBe(reason !== '其他页面改稿')
  await act(async () => {
    done(photoResponse())
    await pending
  })
  if (reason === '其他页面改稿') {
    await contains('已提交，等待审核')
    expect(readDrafts().drafts.get(sent.id)?.note).toBe('虚构补记')
  } else {
    expect(readDrafts().drafts.size).toBe(1)
    expect(text()).not.toContain('已提交，等待审核')
  }
  expect(posts()).toHaveLength(1)
})

it('坏摘要不创建预览，重读可恢复，错站时撤下已打开的旧图并保留原稿', async () => {
  const task = transition(withPhotos(assigned(), [originalPhoto]), 'return', '虚构退回')
  tasks = [task]
  const make = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:valid')
  const revoke = vi.spyOn(URL, 'revokeObjectURL')
  const fallback = request.getMockImplementation()
  if (!fallback) throw new Error('未初始化请求')
  request.mockImplementation(async (url, init) =>
    url.includes('/evidence/') ? photoResponse(false) : fallback(url, init),
  )
  await mount()
  await contains('照片摘要与本次下载不符')
  expect(make).not.toHaveBeenCalled()
  expect(root.querySelector('.photo-tile img')).toBeNull()
  request.mockResolvedValueOnce(photoResponse())
  await click('重新读取')
  await vi.waitFor(() => expect(make).toHaveBeenCalledOnce())
  expect(field('.photo-name').textContent).toContain('第 1 次填报')
  expect(field('.photo-name').textContent).not.toContain('第 1 张')
  await type('虚构补录')
  await act(() => field<HTMLButtonElement>('.picture-open').click())
  expect(field<HTMLDialogElement>('dialog').open).toBe(true)
  tasks = [{ ...task, stationId: 'S2' }]
  await click('刷新')
  await contains('任务列表格式异常')
  expect(root.querySelector('dialog,.picture-open,.sheet')).toBeNull()
  expect(revoke).toHaveBeenCalledWith('blob:valid')
  expect(readDrafts().drafts.get(task.id)?.note).toBe('虚构补录')
  expect(posts()).toHaveLength(0)
})

it('演示读图被拒绝时撤下同单已加载的照片，重试只核准授权和任务', async () => {
  tasks = [withPhotos(assigned(), [originalPhoto])]
  const make = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:demo')
  const revoke = vi.spyOn(URL, 'revokeObjectURL')
  const fallback = request.getMockImplementation()
  if (!fallback) throw new Error('未初始化请求')
  request.mockImplementation(async (url, init) => (url.includes('/evidence/') ? photoResponse() : fallback(url, init)))
  await mount()
  await vi.waitFor(() => expect(make).toHaveBeenCalledOnce())
  request.mockResolvedValueOnce(json({}, 403))
  await click('查看本次照片')
  await contains('当前身份无权查看照片')
  expect(root.querySelector('.sheet, .row, .picture-open')).toBeNull()
  expect(revoke).toHaveBeenCalledWith('blob:demo')
  await click('手动重试')
  await vi.waitFor(() => expect(make).toHaveBeenCalledTimes(2))
  expect(posts()).toHaveLength(0)
})

it('切换任务时撤销仍在读取的旧图正文，迟到的同号图不能覆盖当前单', async () => {
  tasks = [
    withPhotos(assigned('first', '虚构一单'), [originalPhoto]),
    withPhotos(assigned('second', '虚构二单'), [originalPhoto]),
  ]
  const make = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:current')
  const fallback = request.getMockImplementation()
  if (!fallback) throw new Error('未初始化请求')
  const slow = photoResponse()
  let release!: (blob: Blob) => void
  const body = new Promise<Blob>(resolve => {
    release = resolve
  })
  const read = vi.spyOn(slow, 'blob').mockReturnValue(body)
  request.mockImplementation(async (url, init) => {
    if (url.includes('/evidence/first/')) return slow
    if (url.includes('/evidence/second/')) return photoResponse()
    return fallback(url, init)
  })
  await mount()
  await vi.waitFor(() => expect(read).toHaveBeenCalledOnce())
  const signal = request.mock.calls.find(([url]) => url.includes('/evidence/first/'))?.[1].signal
  await click('虚构二单')
  await vi.waitFor(() => expect(make).toHaveBeenCalledOnce())
  expect(signal?.aborted).toBe(true)
  await act(async () => {
    release(await photoResponse().blob())
    await body
  })
  expect(make).toHaveBeenCalledOnce()
  expect(field('.task-head h2').textContent).toBe('虚构二单')
  expect(field('.picture-open img').getAttribute('src')).toBe('blob:current')
})

it('倒序保留旧图并选新图，原轮位置不变，本次序号与提交顺序一致', async () => {
  const first = withPhotos(assigned(), [originalPhoto, similarPhoto])
  tasks = [transition(first, 'return', '虚构补图')]
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:sample')
  const fallback = request.getMockImplementation()
  if (!fallback) throw new Error('未初始化请求')
  request.mockImplementation(async (url, init) => (url.includes('/evidence/') ? photoResponse() : fallback(url, init)))
  await mount()
  const keep = [...root.querySelectorAll<HTMLButtonElement>('.photo-picker button[aria-pressed]')]
  const order = () => [...root.querySelectorAll('.photo-picker .photo-order')].map(el => el.textContent)
  expect(order()).toEqual([])
  await act(() => keep[1].click())
  await act(() => keep[0].click())
  expect(order()).toEqual(['本次第 2 张，共 2 张', '本次第 1 张，共 2 张'])
  await pickFile(localInput(), sampleFile(jpeg))
  await contains('已选 3 / 3')
  expect(order()).toEqual(['本次第 2 张，共 3 张', '本次第 1 张，共 3 张', '本次第 3 张，共 3 张'])
  expect(keep[1].getAttribute('aria-label')).toContain('第 1 次填报 · 第 2 张，共 2 张 · 本次第 1 张，共 3 张')
  await act(() => keep[1].click())
  expect(order()).toEqual(['本次第 1 张，共 2 张', '本次第 2 张，共 2 张'])
  await act(() => keep[1].click())
  expect(order()).toEqual(['本次第 1 张，共 3 张', '本次第 3 张，共 3 张', '本次第 2 张，共 3 张'])
  await act(() => localTiles()[1].closest('button')?.click())
  expect(field('dialog[open] strong').textContent).toContain('本次第 3 张，共 3 张')
  await act(() => field<HTMLButtonElement>('dialog[open] button').click())
  request.mockRejectedValueOnce(new TypeError('offline'))
  await click('重新提交')
  await click('确认提交')
  expect(JSON.parse(String(posts()[0][1].body)).photos).toEqual([{ id: 'first' }, jpeg, { id: 'second' }])
})

it('同名和空格差异的历史照片按填报轮次、组内序号区分，重提回执顺序冲突先留稿再手动确认', async () => {
  const first = withPhotos(assigned(), [originalPhoto, similarPhoto])
  const second = withPhotos(transition(first, 'return', '虚构意见'), [similarPhoto, originalPhoto])
  const task = transition(second, 'return', '虚构再次退回')
  tasks = [task]
  const make = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:sample')
  const fallback = request.getMockImplementation()
  if (!fallback) throw new Error('未初始化请求')
  request.mockImplementation(async (url, init) => (url.includes('/evidence/') ? photoResponse() : fallback(url, init)))
  await mount()
  const history = [...root.querySelectorAll<HTMLButtonElement>('.history-photos > button')]
  for (const toggle of history) await act(() => toggle.click())
  await vi.waitFor(() => expect(make).toHaveBeenCalledTimes(6))
  for (const [index, gallery] of [...root.querySelectorAll('.history-photos')].entries()) {
    const label = `第 ${2 - index} 次填报 · 第 1 张，共 2 张`
    const open = gallery.querySelector<HTMLButtonElement>('.picture-open')
    expect(open?.getAttribute('aria-label')).toContain(label)
    expect(gallery.querySelector('.photo-name')?.textContent).toContain(label)
    await act(() => open?.click())
    expect(field('dialog[open] strong').textContent).toContain(label)
    await act(() => field<HTMLButtonElement>('dialog[open] button').click())
  }
  const keep = [...root.querySelectorAll<HTMLButtonElement>('.photo-picker button[aria-pressed]')]
  expect(keep[1].getAttribute('aria-label')).toContain('第 2 次填报 · 第 2 张，共 2 张')
  for (const button of keep) await act(() => button.click())
  const saved = withPhotos(task, [similarPhoto, originalPhoto])
  tasks = [saved]
  request.mockResolvedValueOnce(json({ ...saved, photos: [originalPhoto, similarPhoto] }))
  await click('重新提交')
  await click('确认提交')
  await contains('服务可能已保存')
  expect(button('重新提交').disabled).toBe(true)
  expect(readDrafts().drafts.get(task.id)?.photos).toEqual([{ id: 'second' }, { id: 'first' }])
  await click('手动重试')
  await contains('已提交，等待审核')
  expect(field('.submitted-photos .photo-name').textContent).toContain('第 3 次填报 · 第 1 张，共 2 张')
  expect(readDrafts().drafts.size).toBe(0)
  expect(posts()).toHaveLength(1)
})

it('退回保留与取消只影响本次，历史按原提交请求照片，读取异常可移除', async () => {
  const ref = { id: 'sample', name: png.name, mime: 'image/png' as const, size: 102 }
  const initial = transition(assigned(), 'submit', '虚构照片')
  initial.photos = [ref]
  initial.history[1].photos = [ref]
  tasks = [transition(initial, 'return', '更正图片')]
  await mount()
  await contains('照片暂不可用')
  await click('保留此图')
  expect(readDrafts().drafts.get('demo01')?.photos).toEqual([{ id: ref.id }])
  await click('已保留 · 移除')
  await click('重新提交')
  await click('确认提交')
  await contains('已提交，等待审核')
  expect(JSON.parse(String(posts()[0][1].body))).not.toHaveProperty('photos')
  await click('查看本次照片')
  await contains('照片暂不可用')
  const reads = request.mock.calls.filter(([url]) => url.endsWith('/evidence/demo01/sample'))
  expect(reads.length).toBeGreaterThanOrEqual(2)
  expect(reads[0][1].headers).toMatchObject({ 'X-Demo-Role': 'operator' })
})

it('归档照片按提交版本展开并在关闭历史时释放预览', async () => {
  const ref = { id: 'previous', name: png.name, mime: 'image/png' as const, size: 102 }
  const first = transition(assigned(), 'submit', '初次图卡')
  first.photos = [ref]
  first.history[1].photos = [ref]
  const next = transition(transition(first, 'return', '补充说明'), 'submit', '本次未附图')
  tasks = [transition(next, 'archive', '归档')]
  await mount()
  expect(root.querySelector('.submitted-photos')).toBeNull()
  const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:sample')
  const revoke = vi.spyOn(URL, 'revokeObjectURL')
  request.mockResolvedValueOnce(
    new Response(Buffer.from(png.dataUrl.split(',')[1], 'base64'), {
      headers: { 'Content-Type': 'image/png' },
    }),
  )
  await click('查看本次照片')
  await vi.waitFor(() => expect(create).toHaveBeenCalledOnce(), { interval: 5 })
  expect(field<HTMLImageElement>('.picture-open img').getAttribute('src')).toBe('blob:sample')
  await act(() => field<HTMLButtonElement>('.picture-open').click())
  expect(field<HTMLDialogElement>('.lightbox').open).toBe(true)
  await act(() => field<HTMLButtonElement>('[aria-label="关闭大图"]').click())
  await click('收起本次照片')
  expect(revoke).toHaveBeenCalledWith('blob:sample')
})

async function preparePhotoConflict() {
  const [a, b, c] = (await colorBlocks(4, 3)).map(photo => ({ ...photo, name: '虚构同名.png' }))
  const bytes = (picture: typeof a) => Buffer.from(picture.dataUrl.split(',')[1], 'base64')
  const digest = (picture: typeof a) => createHash('sha256').update(bytes(picture)).digest('hex')
  const old = { ...originalPhoto, name: a.name, size: bytes(a).length, sha256: digest(a) }
  const before = transition(withPhotos(assigned(), [old]), 'return', '虚构退回')
  before.taskRevision = 'a'.repeat(64)
  tasks = [before]
  vi.spyOn(samplePhotos, 'makeSample').mockReturnValue(b)
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:sample')
  const fallback = request.getMockImplementation()
  if (!fallback) throw new Error('未初始化请求')
  request.mockImplementation(async (url, init) => {
    if (url.endsWith('/actions')) throw new TypeError('offline')
    if (!url.includes('/evidence/')) return fallback(url, init)
    return new Response(bytes(url.endsWith('/first') ? a : c), { headers: { 'Content-Type': old.mime } })
  })
  await mount()
  await click(before.title)
  await click('保留此图')
  await click('光伏阵列')
  await click('重新提交')
  await click('确认提交')
  await contains('提交结果尚未确认')
  const sent = withPhotos(before, [old, { ...old, id: 'other', sha256: digest(c) }])
  sent.taskRevision = 'b'.repeat(64)
  tasks = [sent]
  await click('手动重试')
  await contains('新照片未核实')
  return { before, old, b, sent }
}

it.each(['原记录', '同号异史'])('查看前已归档且清单无取单依据，%s只读对照，刷新不清稿', async branch => {
  const { before, b, sent } = await preparePhotoConflict()
  const archive = transition(sent, 'archive', '虚构归档')
  delete archive.taskRevision
  if (branch === '同号异史') archive.history[2] = { ...archive.history[2], note: '虚构另一退回原因' }
  tasks = [archive]
  const raw = localStorage.getItem(localStorage.key(0)!)
  const draft = readDrafts().drafts.get(before.id)
  if (!draft) throw new Error('缺少待核对的虚构原稿')
  expect(confirmed(archive, { ...draft, photos: [{ id: 'first' }, b], missingPhotos: 0 })).toBe(false)
  await click('查看服务版')
  await contains('任务第 5 版')
  expect(text()).toContain('无法确认提交人')
  expect(text()).not.toMatch(/采用草稿|重新提交|已提交，等待审核/)
  if (branch === '同号异史') {
    expect(text()).toContain('办理记录已变更')
    expect(text()).not.toContain('原稿第 1 张 · 沿用图')
    expect(field('.old-draft').textContent).toContain('无法核实沿用图')
  } else {
    expect(text()).toContain('归档记录未提供取单依据')
    expect(field('.old-draft').textContent).toContain('原稿第 1 张 · 沿用图')
  }
  expect(field('.old-draft .photo-tile:last-child img').getAttribute('src')).toBe(b.dataUrl)
  await click('舍弃草稿')
  await click('取消')
  await click('刷新')
  await contains('已连接')
  expect(localStorage.getItem(localStorage.key(0)!)).toBe(raw)
  expect(field('.old-draft .photo-tile:last-child img').getAttribute('src')).toBe(b.dataUrl)
  await click('舍弃草稿')
  await click('确认舍弃')
  expect(text()).toContain('审核通过，已归档')
  expect(root.querySelector('.old-draft, .editor')).toBeNull()
  expect(posts()).toHaveLength(1)
})

it('对照再刷新后直接舍弃，仅在移除成功时撤下该稿的核图提示', async () => {
  const { b } = await preparePhotoConflict()
  await click('查看服务版')
  await contains('无法确认提交人')
  await click('刷新')
  await contains('新照片未核实')
  const storage = localStorage
  vi.stubGlobal('localStorage', { getItem: storage.getItem.bind(storage), removeItem: vi.fn() })
  await click('舍弃草稿')
  await click('确认舍弃')
  vi.stubGlobal('localStorage', storage)
  expect(text()).toContain('本机草稿未能清除')
  expect(text()).toContain('新照片未核实')
  expect(field('.old-draft .photo-tile:last-child img').getAttribute('src')).toBe(b.dataUrl)
  await click('舍弃草稿')
  await click('确认舍弃')
  expect(text()).not.toMatch(/新照片未核实|查看服务版|手动重试|待刷新/)
  expect(text()).toContain('已连接')
  expect(text()).toContain('任务第 4 版')
  expect(posts()).toHaveLength(1)
})

it('核图提示已被复联提醒替代时，舍弃不能清除复联提醒', async () => {
  await preparePhotoConflict()
  await click('查看服务版')
  await contains('无法确认提交人')
  await click('刷新')
  await contains('新照片未核实')
  await act(() => {
    window.dispatchEvent(new Event('offline'))
    window.dispatchEvent(new Event('online'))
  })
  await click('舍弃草稿')
  await click('确认舍弃')
  expect(text()).toContain('网络已恢复，请手动重试')
  expect(text()).not.toContain('查看服务版')
  expect(posts()).toHaveLength(1)
})

it('退回重报丢回执，原稿沿用图与同名新图可跟服务异图对照，确认舍弃前保留两图', async () => {
  const { before, old, b } = await preparePhotoConflict()
  await click('查看服务版')
  await contains('无法确认提交人')
  expect(field('.task-head').textContent).toContain('任务第 4 版')
  expect(field('.old-draft').textContent).toContain('原稿第 1 张 · 沿用图')
  expect(field('.old-draft').textContent).toContain('原稿第 2 张 · 本页新图')
  expect(field('.old-draft .photo-tile:last-child img').getAttribute('src')).toBe(b.dataUrl)
  await vi.waitFor(() => expect(root.querySelectorAll('.submitted-photos .picture-open img')).toHaveLength(2))
  expect(checkedPaths().at(-1)?.[0]).toBe(`${api}/S1/evidence/demo01/other`)
  expect(root.querySelector('.editor, .photo-picker')).toBeNull()
  expect(text()).not.toContain('已提交，等待审核')
  for (const selector of ['.old-draft .photo-tile:last-child', '.submitted-photos .photo-tile:last-child']) {
    await act(() => field<HTMLButtonElement>(selector + ' .picture-open').click())
    const dialog = field<HTMLDialogElement>(selector + ' dialog')
    expect(dialog.open).toBe(true)
    await act(() => dialog.close())
  }
  await click('舍弃草稿')
  await click('取消')
  expect(readDrafts().drafts.get(before.id)).toMatchObject({ photos: [{ id: old.id }], missingPhotos: 1 })
  expect(field('.old-draft .photo-tile:last-child img').getAttribute('src')).toBe(b.dataUrl)
  await click('舍弃草稿')
  await click('确认舍弃')
  expect(readDrafts().drafts.size).toBe(0)
  expect(root.querySelector('.old-draft')).toBeNull()
  expect(text()).toContain('任务第 4 版')
  expect(posts()).toHaveLength(1)
})

it('原件暂不可读时只读对照再退回记录，恢复并归档后手动核实原轮才清稿', async () => {
  await prepareUpload()
  request.mockRejectedValueOnce(new TypeError('offline'))
  await click('提交审核')
  await click('确认提交')
  await contains('提交结果尚未确认')
  const sent = withPhotos(assigned(), [uploaded])
  tasks = [transition(sent, 'return', '虚构补正')]
  const fallback = request.getMockImplementation()
  if (!fallback) throw new Error('未初始化请求')
  let available = false
  request.mockImplementation(async (url, init) => {
    if (!url.includes('/evidence/')) return fallback(url, init)
    return available ? photoResponse() : json({}, 503)
  })
  await click('手动重试')
  await contains('新照片未核实')
  await click('查看服务版')
  await contains('服务记录 · 第 3 版（只读）')
  expect(text()).not.toMatch(/采用草稿|重新提交/)
  expect(field('.old-draft img').getAttribute('src')).toBe(png.dataUrl)
  await contains('重新读取')
  available = true
  await click('重新读取')
  await vi.waitFor(() => expect(root.querySelector('.submitted-photos img')).toBeTruthy())
  expect(readDrafts().drafts.size).toBe(1)
  const later = withPhotos(tasks[0], [{ ...uploaded, id: 'later' }])
  tasks = [transition(later, 'archive', '虚构归档')]
  const count = checkedPaths().length
  await click('刷新')
  await contains('审核通过，已归档')
  expect(checkedPaths()[count][0]).toBe(`${api}/S1/evidence/demo01/first`)
  expect(readDrafts().drafts.size).toBe(0)
  expect(posts()).toHaveLength(1)
})

it('对照服务原件时失权撤下本页选图和服务记录，恢复权限后手动核对', async () => {
  await prepareUpload()
  request.mockRejectedValueOnce(new TypeError('offline'))
  await click('提交审核')
  await click('确认提交')
  await contains('提交结果尚未确认')
  tasks = [withPhotos(assigned(), [uploaded])]
  const fallback = request.getMockImplementation()
  if (!fallback) throw new Error('未初始化请求')
  let status = 503
  request.mockImplementation(async (url, init) => {
    if (!url.includes('/evidence/')) return fallback(url, init)
    return status === 200 ? photoResponse() : json({}, status)
  })
  await click('手动重试')
  await contains('新照片未核实')
  status = 403
  await click('查看服务版')
  await contains('当前身份无权查看照片')
  expect(root.querySelector('.sheet, .row, .photo-tile')).toBeNull()
  expect(text()).not.toContain('查看服务版')
  expect(readDrafts().drafts.get(tasks[0].id)?.missingPhotos).toBe(1)
  status = 200
  await click('手动重试')
  await contains('已提交，等待审核')
  expect(readDrafts().drafts.size).toBe(0)
  expect(posts()).toHaveLength(1)
})

it('舍弃另一单的旧稿不能解除原单的核图提示', async () => {
  const other = assigned('other', '虚构另一单')
  writeDraft(other, { note: '虚构另一稿', answers: [] })
  const { before } = await preparePhotoConflict()
  tasks.push(transition(other, 'submit', '虚构其他结果'))
  await click('查看服务版')
  await contains('无法确认提交人')
  await click('刷新')
  await contains('新照片未核实')
  await click(other.title)
  await click('舍弃草稿')
  await click('确认舍弃')
  expect(text()).toContain('新照片未核实')
  expect(text()).toContain('查看服务版')
  expect([...readDrafts().drafts.keys()]).toEqual([before.id])
  expect(posts()).toHaveLength(1)
})

it('对照稿在刷新核图期间已确认舍弃，迟到的异图结果不能恢复该稿提示', async () => {
  await preparePhotoConflict()
  await click('查看服务版')
  await contains('无法确认提交人')
  await vi.waitFor(() => expect(root.querySelectorAll('.submitted-photos .picture-open img')).toHaveLength(2))
  let finish!: () => void
  const waiting = new Promise<void>(resolve => {
    finish = resolve
  })
  const fallback = request.getMockImplementation()
  if (!fallback) throw new Error('未初始化请求')
  request.mockImplementation(async (url, init) => {
    if (url.endsWith('/other')) await waiting
    return fallback(url, init)
  })
  await click('刷新')
  await contains('核对照片中')
  await click('舍弃草稿')
  await click('确认舍弃')
  finish()
  await vi.waitFor(() => expect(button('刷新').disabled).toBe(false))
  expect(text()).not.toMatch(/新照片未核实|查看服务版|手动重试/)
  expect(readDrafts().drafts.size).toBe(0)
  expect(posts()).toHaveLength(1)
})
