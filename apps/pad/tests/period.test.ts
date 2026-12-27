import { expect, it } from 'vitest'
import { draftMismatch, readDraftPlan } from '../src/drafts'
import { filterTasks } from '../src/TaskList'
import { dispatchDate, historyLabel, isTask, samePeriod, stamp, type Task } from '../src/tasks'
import { answers, items } from './samples'

const old: Task = {
  id: 'legacy',
  stationId: 'S1',
  planId: 'S1-P1',
  title: '虚构图例核查',
  status: 'assigned',
  result: '',
  version: 1,
  history: [{ action: 'assign', at: '2026-12-31T08:00:00+08:00', role: 'operator', note: '' }],
}
const first = { ...old, id: 'first', planVersion: 1, plannedDate: '2026-12-31', inspectionItems: items, answers: [] }
const span = { ...first, id: 'span', plannedEndDate: '2027-01-02' }
const second = { ...first, id: 'second', plannedDate: '2027-01-01', plannedEndDate: '2027-02-01' }

function dispatched(at: string): Task {
  return { ...old, history: [{ ...old.history[0], at }] }
}

it.each([
  ['1991-06-30T23:59:59+08:00', '1991-06-30', '06/30 23:59'],
  ['1991-06-30T15:59:59Z', '1991-06-30', '06/30 23:59'],
  ['1991-07-01T00:59:59+09:00', '1991-06-30', '06/30 23:59'],
  ['1991-06-30T16:00:00Z', '1991-07-01', '07/01 00:00'],
  ['2026-12-31T08:05:42+08:00', '2026-12-31', '12/31 08:05'],
])('派发日和流转时刻按固定东八区显示，保留原时间 %s', (at, day, time) => {
  const task = dispatched(at)
  expect(isTask(task)).toBe(true)
  expect(dispatchDate(task)).toBe(day)
  expect(stamp(task.history[0].at)).toBe(time)
  expect(task.history[0].at).toBe(at)
})

it('夏令时期间跨月前后相邻两秒按东八区派发日检索，计划日仍独立筛选', () => {
  const june = dispatched('1991-06-30T23:59:59+08:00')
  const july = { ...dispatched('1991-06-30T16:00:00Z'), id: 'july' }
  const planned = { ...first, history: june.history, plannedDate: '1991-07-01' }
  const all = [june, july, planned]
  expect(all.every(isTask)).toBe(true)
  expect(filterTasks(all, '待处理', '派发 1991-06-30')).toEqual([june, planned])
  expect(filterTasks(all, '待处理', '派发 1991-07-01')).toEqual([july])
  expect(filterTasks(all, '全部', '1991-06-30')).toEqual([june])
  expect(filterTasks(all, '全部', '1991-07-01')).toEqual([july, planned])
  expect(filterTasks(all, '全部', '', '1991-07-01')).toEqual([planned])
})

it('计划日命中跨月跨年任务的起止日和中间日，重叠期间每单只列一次', () => {
  const all = [old, first, span, second]
  const on = (day: string) => filterTasks(all, '待处理', '', day)
  expect(on('2026-12-30')).toEqual([])
  expect(on('2026-12-31')).toEqual([first, span])
  expect(on('2027-01-01')).toEqual([span, second])
  expect(on('2027-01-02')).toEqual([span, second])
  expect(on('2027-01-03')).toEqual([second])
  expect(on('2027-02-01')).toEqual([second])
  expect(on('2027-02-02')).toEqual([])
  expect(filterTasks(all, '全部', '#SPAN', '2027-01-01')).toEqual([span])
  expect(filterTasks(all, '全部', '2027-01-01')).toEqual([span, second])
  expect(filterTasks(all, '全部', '2026-12-31')).toEqual([old, first, span])
  expect(filterTasks(all, '全部', '派发 2026-12-31')).toEqual(all)
})

it('单日有无相同结束日均兼容，旧文字单没有计划日，改变任一边界会隔离草稿', () => {
  const explicit = { ...first, plannedEndDate: first.plannedDate }
  expect([old, first, explicit, span, second].every(isTask)).toBe(true)
  expect(samePeriod(first, explicit)).toBe(true)
  expect(samePeriod(old, first)).toBe(false)
  expect(samePeriod(span, { ...span, plannedEndDate: '2027-01-03' })).toBe(false)
  expect(samePeriod(span, { ...span, plannedDate: '2026-12-30' })).toBe(false)
  expect(filterTasks([explicit], '全部', '', '2027-01-01')).toEqual([])
})

it('拒绝缺少开始日或方案版本的区间、倒置区间和非法日历日期', () => {
  expect(isTask({ ...span, plannedDate: undefined })).toBe(false)
  expect(isTask({ ...span, planVersion: undefined })).toBe(false)
  expect(isTask({ ...span, plannedDate: '2026-02-29' })).toBe(false)
  for (const end of ['2026-12-30', '2027-02-29', '2027-04-31', '2027-1-2', '']) {
    expect(isTask({ ...span, plannedEndDate: end })).toBe(false)
  }
  const leap = { ...span, plannedEndDate: '2028-02-29' }
  expect(isTask(leap)).toBe(true)
  expect(filterTasks([leap], '全部', '', '2027-02-29')).toEqual([])
  expect(filterTasks([leap], '全部', '', '2028-02-29')).toEqual([leap])
})

const original = { plannedDate: first.plannedDate, plannedEndDate: first.plannedDate }
const change = {
  action: 'reschedule', role: 'operator', note: '虚构调整计划', at: '2026-12-31T09:00:00+08:00',
} as const
const next = { plannedDate: '2027-12-31', plannedEndDate: '2028-01-02' }
const revised: Task = {
  ...first, ...next, workYear: '2027', version: 2,
  history: [...first.history, { ...change, before: original, after: next }],
}

it('调期按原业务年度起始，跨年计划日和原派发日分别检索', () => {
  expect(isTask(revised)).toBe(true)
  expect(dispatchDate(revised)).toBe('2026-12-31')
  expect(filterTasks([revised], '待处理', '派发 2026-12-31', '2028-01-01')).toEqual([revised])
  expect(filterTasks([revised], '全部', '', '2026-12-31')).toEqual([])
  expect(historyLabel(revised.history, 0)).toBe('第 1 版 · 派发任务 · 首派计划 2026-12-31')
  expect(historyLabel(revised.history, 1)).toBe('第 2 版 · 调整计划 · 原计划 2026-12-31 → 新计划 2027-12-31 至 2028-01-02')
})

it('未存年度时按原开始年连续调期，调回单日也保留各版原稿对照', () => {
  const range = { plannedDate: span.plannedDate, plannedEndDate: span.plannedEndDate }
  const latest: Task = {
    ...first, version: 3,
    history: [
      ...first.history,
      { ...change, before: original, after: range },
      { ...change, at: '2026-12-31T10:00:00+08:00', note: '虚构恢复单日', before: range, after: original },
    ],
  }
  const draft = { task: first, note: '虚构首派稿', answers: [], savedAt: first.history[0].at }
  expect(isTask(latest)).toBe(true)
  expect(draftMismatch(latest, draft)).toBe('计划曾调整')
  // 仅模拟账号稿中原有的历史字段投影，不访问存储。
  const snapshot = { ...first, ...range, version: 2, history: [...first.history, change] }
  const prior = readDraftPlan(JSON.parse(JSON.stringify(snapshot)), latest)
  expect(isTask(prior)).toBe(true)
  expect(prior).toMatchObject({ id: first.id, version: 2, ...range })
  expect(draftMismatch(latest, { ...draft, task: prior })).toBe('计划日期已变更')
})

it('调期后的归档历史按原版本展示填报、退回、补报与归档，保留每轮结果', () => {
  const result = '虚构补充记录'
  const latest = [...answers.slice(0, -1), { itemId: 'remark', value: '虚构绿色图例' }]
  const archived: Task = {
    ...revised, status: 'archived', version: 6, result, answers: latest,
    history: [
      ...revised.history,
      { action: 'submit', role: 'operator', at: '2027-12-31T09:00:00+08:00', note: '虚构初报', answers },
      { action: 'return', role: 'reviewer', at: '2027-12-31T10:00:00+08:00', note: '虚构退回意见' },
      { action: 'submit', role: 'operator', at: '2027-12-31T11:00:00+08:00', note: result, answers: latest },
      { action: 'archive', role: 'reviewer', at: '2027-12-31T12:00:00+08:00', note: '虚构归档意见' },
    ],
  }
  expect(isTask(archived)).toBe(true)
  expect(archived.history.map((_, index, history) => historyLabel(history, index)).slice(2)).toEqual([
    '第 3 版 · 提交结果', '第 4 版 · 审核退回', '第 5 版 · 提交结果', '第 6 版 · 审核归档',
  ])
  expect(filterTasks([archived], '已归档', '2028-01-02')[0].result).toBe(result)
  expect(archived.history[2].answers).toEqual(answers)
})
