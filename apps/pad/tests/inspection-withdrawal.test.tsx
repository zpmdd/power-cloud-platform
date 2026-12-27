// @vitest-environment happy-dom

import { render } from 'preact'
import { expect, it } from 'vitest'
import { draftMismatch } from '../src/drafts'
import { filterTasks } from '../src/TaskList'
import { WithdrawalNotice } from '../src/TaskSheet'
import { dispatchDate, editable, historyLabel, prioritize, type Task, verifiedWithdrawal } from '../src/tasks'
import { items } from './samples'

const title = '虚构图卡核查'
const originalSchedule = { plannedDate: '2026-12-31', plannedEndDate: '2026-12-31' }
const original: Task = {
  stationId: 'S1',
  id: 'sample-original',
  title,
  planId: 'sample-plan',
  planVersion: 2,
  workPlan: '虚构计划',
  cycle: '每月',
  workYear: '2027',
  occurrence: 1,
  plannedDate: originalSchedule.plannedDate,
  status: 'assigned',
  version: 1,
  inspectionItems: items,
  answers: [],
  result: '',
  history: [{ action: 'assign', role: 'operator', at: '2026-12-10T08:00:00+08:00', note: title }],
}
const last = {
  action: 'withdraw',
  role: 'operator',
  at: '2026-12-11T09:30:00+08:00',
  note: '虚构计划重复',
  before: originalSchedule,
} as const
const retained: Task & { originalSchedule: typeof originalSchedule } = {
  ...original,
  withdrawn: true,
  readOnly: true,
  originalSchedule,
  version: 2,
  history: [...original.history, last],
}

it('首派后直接撤派的留存原号只读展示单日计划、原因和原版稿提示', () => {
  const task = verifiedWithdrawal({ original, task: retained, candidate: false }, original)
  expect(task).toBe(retained)
  const draft = { task: original, note: '虚构首版稿', answers: [], savedAt: original.history[0].at }
  const root = document.createElement('div')
  render(<WithdrawalNotice task={retained} draft={draft} />, root)
  expect(root.textContent).toContain('#sample-original 已撤派 · 第 2 版 · 只读')
  expect(root.textContent).toContain('原号第 1 版草稿已保留')
  expect(root.textContent).toContain('第 1 版 · 派发任务 · 首派计划 2026-12-31')
  expect(root.textContent).toContain('第 2 版 · 撤派 · 撤派前计划 2026-12-31')
  expect(root.textContent).toContain(last.note)
  expect(root.querySelectorAll('time')[1].dateTime).toBe(last.at)
  expect(root.querySelector('button, textarea')).toBeNull()
  render(null, root)
})

it('跨年计划连续调期后按原稿当版核对撤派，下一张仍取有效新号', () => {
  const middle = { plannedDate: '2027-01-03', plannedEndDate: '2027-01-05' }
  const final = { plannedDate: '2027-12-31', plannedEndDate: '2028-01-02' }
  const change = { action: 'reschedule', role: 'operator', note: '虚构调整日期' } as const
  const prior: Task = {
    ...original,
    ...middle,
    version: 2,
    history: [
      ...original.history,
      { ...change, at: '2026-12-10T09:00:00+08:00', before: originalSchedule, after: middle },
    ],
  }
  const current: typeof retained = {
    ...retained,
    ...final,
    version: 4,
    history: [
      ...prior.history,
      { ...change, at: '2026-12-10T10:00:00+08:00', before: middle, after: final },
      { ...last, before: final },
    ],
  }
  const draft = { task: prior, note: '虚构第二版稿', answers: [], savedAt: prior.history[1].at }
  expect(verifiedWithdrawal({ original, task: current, candidate: false }, draft.task)).toBe(current)
  expect(historyLabel(current.history, 2)).toContain('原计划 2027-01-03 至 2027-01-05 → 新计划 2027-12-31 至 2028-01-02')
  expect(historyLabel(current.history, 3)).toBe('第 4 版 · 撤派 · 撤派前计划 2027-12-31 至 2028-01-02')
  expect(dispatchDate(current)).toBe('2026-12-10')
  const active = { ...original, ...final, id: 'sample-other' }
  const tasks = prioritize([current, active])
  expect(tasks).toEqual([active])
  expect(tasks.find(editable)).toBe(active)
  expect(filterTasks(tasks, '待处理', '', '2028-01-01')).toEqual([active])
  expect(editable(current)).toBe(false)
  expect(draftMismatch(current, draft)).toBe('计划日期已变更')
  expect(draft.task).toMatchObject({ id: original.id, version: 2, ...middle })
})
