import { expect, it } from 'vitest'
import { filterTasks } from '../src/TaskList'
import { dispatchDate, isTask, samePeriod, stamp, type Task } from '../src/tasks'
import { items } from './samples'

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
