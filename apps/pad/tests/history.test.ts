import { afterEach, expect, it, vi } from 'vitest'
import { editable, isTask, loadBoard, submitTask, type Task } from '../src/tasks'
import { answers, items } from './samples'

const original: Task = {
  id: 'first',
  stationId: 'S1',
  planId: 'S1-P1',
  title: '虚构巡检样例',
  status: 'assigned',
  result: '',
  version: 1,
  history: [{ action: 'assign', role: 'operator', note: '虚构派发', at: '2026-12-01T00:00:00+08:00' }],
}
const other = { ...original, id: 'second' }
const missing = { ...other, history: [], historyIncomplete: true }
const snapshot = { ...other, planVersion: 1, plannedDate: '2026-12-31', inspectionItems: items, answers: [] }

function respond(records: unknown) {
  const request = vi
    .fn()
    .mockResolvedValueOnce(Response.json([{ id: 'S1', name: '虚构站点' }]))
    .mockResolvedValueOnce(Response.json(records))
  vi.stubGlobal('fetch', request)
  return request
}

afterEach(() => {
  vi.unstubAllGlobals()
})

it('有不完整标记的单即使仍有可读事件也不作为正常单，未标记旧文字单可读', async () => {
  respond([original, { ...other, historyIncomplete: true }])
  expect(await loadBoard()).toEqual({ station: '虚构站点', tasks: [original], incompleteCount: 1, itemIssues: [] })
})

it('缺历史的单不能通过单独调用填报接口发出请求', async () => {
  const request = vi.fn()
  vi.stubGlobal('fetch', request)
  for (const task of [missing, { ...other, history: [] }, { ...other, historyIncomplete: true }]) {
    expect(isTask(task)).toBe(false)
    expect(editable(task)).toBe(false)
    await expect(submitTask(task, '虚构测试')).rejects.toThrow('无法提交')
  }
  expect(request).not.toHaveBeenCalled()
})

it('版本化任务缺少有效项目或明确标记不完整时，均不可直接提交或作为文字单加载', async () => {
  const anomalous = [
    { ...snapshot, id: 'absent', inspectionItems: undefined },
    { ...snapshot, id: 'empty', inspectionItems: [] },
    { ...snapshot, id: 'invalid', inspectionItems: [{ ...items[0], name: ' ' }] },
    { ...snapshot, id: 'duplicate', inspectionItems: [items[0], items[0]] },
    { ...snapshot, id: 'flagged', itemsIncomplete: true },
    { ...original, id: 'explicit', itemsIncomplete: true },
  ]
  const request = respond([original, snapshot, ...anomalous, { ...snapshot, id: 'null', inspectionItems: null }])
  const board = await loadBoard()
  expect(board.tasks).toEqual([original, snapshot])
  expect(board.incompleteCount).toBe(anomalous.length + 1)
  for (const task of anomalous) {
    expect(isTask(task)).toBe(false)
    expect(editable(task)).toBe(false)
    await expect(submitTask(task, '只填文字')).rejects.toThrow('无法提交')
  }
  expect(request).toHaveBeenCalledTimes(2)
})

it.each([
  ['错站', { ...missing, stationId: 'S2' }],
  ['重复编号', { ...missing, id: original.id }],
  ['缺任务编号', { ...missing, id: ' ' }],
  ['缺方案编号', { ...missing, planId: undefined }],
  ['缺标题', { ...missing, title: undefined }],
  ['版本无效', { ...missing, version: 0 }],
  ['未知状态', { ...missing, status: 'other' }],
  ['照片格式异常', { ...missing, photos: [{}] }],
  ['未知项目答案', { ...missing, answers: [{ itemId: 'unknown', value: '虚构值' }] }],
  ['异常标记类型错误', { ...missing, historyIncomplete: 'true' }],
  ['历史类型错误', { ...missing, history: {} }],
  ['历史事件缺关键字段', { ...other, history: [{}] }],
  ['派发身份错误', { ...other, history: [{ ...other.history[0], role: 'reviewer' }] }],
  ['流转日期无效', { ...other, history: [{ ...other.history[0], at: '2026-02-30T00:00:00Z' }] }],
  ['历史与当前状态不符', { ...other, status: 'archived' }],
  ['历史与版本不符', { ...other, version: 2 }],
  ['项目标记类型错误', { ...snapshot, itemsIncomplete: 'true' }],
  ['缺项目且错站', { ...snapshot, stationId: 'S2', inspectionItems: [] }],
  ['有项目标记且缺方案号', { ...snapshot, itemsIncomplete: true, planId: undefined }],
  ['缺项目且答案值无效', { ...snapshot, inspectionItems: [], answers: [{ itemId: 'a', value: {} }] }],
  [
    '缺项目且历史答案重复',
    { ...snapshot, inspectionItems: [], history: [{ ...other.history[0], answers: [answers[0], answers[0]] }] },
  ],
  ['有项目标记且错身份', { ...snapshot, itemsIncomplete: true, history: [{ ...other.history[0], role: 'reviewer' }] }],
  ['完整快照的答案不匹配', { ...snapshot, answers: [{ itemId: 'unknown', value: '虚构答案' }] }],
  ['旧文字单附无效项目', { ...other, inspectionItems: [{}] }],
])('流转记录隔离不放宽校验，%s 时拒绝整个响应', async (_, invalid) => {
  const request = respond([original, invalid])
  await expect(loadBoard()).rejects.toThrow('任务列表格式异常')
  expect(request).toHaveBeenCalledTimes(2)
})
