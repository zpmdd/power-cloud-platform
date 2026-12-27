import type { PhotoInput } from './photos'
import {
  executionPhotos,
  type ProductionPhoto,
  sameSubmissionPhotos,
  validProductionPhotos,
  verifyOriginals,
} from './production-photos'
import { isDay, LIMIT, type productionRequest, STATION } from './tasks'

export type ProductionRequest = typeof productionRequest
export type Item = { id: string; label: string } & (
  | { type: 'text' }
  | { type: 'integer'; min: number; max: number }
  | { type: 'choice'; options: string[] }
)
type Dates = { startDate: string; endDate: string }
type Results = Record<string, string | number>
type Event = {
  action: 'assign' | 'reschedule' | 'withdraw' | 'submit' | 'return' | 'archive'
  role: 'operator' | 'reviewer'
  note: string
  at: string
  itemResults?: Results
  photos?: ProductionPhoto[]
  before?: Dates
  after?: Dates
  approvalRequestId?: string
  planVersion?: number
  description?: string
  project?: string
}
export interface ProductionTask extends Dates {
  id: string
  stationId: string
  planId: string
  planName: string
  title: string
  category: string
  cycle: string
  planVersion?: number
  project?: string
  description?: string
  approvalRequestId?: string
  items: Item[]
  itemsIncomplete?: boolean
  status: 'assigned' | 'returned' | 'submitted' | 'archived'
  readOnly?: boolean
  withdrawn?: boolean
  withdrawalUnverified?: boolean
  originalSchedule?: Dates
  photosUnavailable?: boolean
  version: number
  taskRevision?: string
  result: string
  itemResults: Results
  history: Event[]
}
export interface Execution {
  note: string
  values: Record<string, string>
  photos?: PhotoInput[]
  missingPhotos?: number
}

export const states = { assigned: '待执行', returned: '已退回', submitted: '待审核', archived: '已归档' }
export const steps = {
  assign: '下达',
  reschedule: '调整计划',
  withdraw: '撤派',
  submit: '提交执行结果',
  return: '审核退回',
  archive: '审核归档',
}

export function validRevision(value: unknown) {
  return typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)
}

function validTaskRevision(task: ProductionTask) {
  return !('taskRevision' in task) || validRevision(task.taskRevision)
}

// 摘要只绑定一个版本，不能放进跨轮核对用的 taskKey。旧服务和已归档终态可不带摘要。
export function matchesRevision(task: ProductionTask, version: number, revision?: string) {
  if (!revision) return true
  if (!task.taskRevision) return task.status === 'archived'
  return task.version === version ? task.taskRevision === revision : task.taskRevision !== revision
}

// 撤派不改变原四态。即使仍是待执行，留存或待核的原号都不能继续办理。
function hasWithdrawal(task: ProductionTask) {
  return (
    task.readOnly ||
    task.withdrawn ||
    task.withdrawalUnverified ||
    !!task.originalSchedule ||
    (Array.isArray(task.history) && task.history.some(event => event?.action === 'withdraw'))
  )
}

export function canExecute(task: ProductionTask) {
  return (
    validTaskRevision(task) &&
    !hasWithdrawal(task) &&
    !task.itemsIncomplete &&
    !task.photosUnavailable &&
    (task.status === 'assigned' || task.status === 'returned')
  )
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

// 与生产服务的 str.strip() 一致。字节序标记属于内容，原文长度在去掉空白前检查。
function strip(value: string) {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: 服务端还去除 U+001C 至 U+001F 分隔符。
  return value.replace(/^[\p{White_Space}\u001c-\u001f]+|[\p{White_Space}\u001c-\u001f]+$/gu, '')
}
export function validProductionText(value: unknown): value is string {
  return typeof value === 'string' && Array.from(value).length <= LIMIT && !!strip(value)
}
function savedText(value: unknown) {
  return validProductionText(value) && strip(value) === value
}
function id(value: unknown): value is string {
  return validProductionText(value) && /^[a-zA-Z0-9_-]+$/.test(value)
}
function version(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

function datesValid(pair?: Dates): pair is Dates {
  return !!pair && isDay(pair.startDate) && isDay(pair.endDate) && pair.startDate <= pair.endDate
}
function sameDates(a: Dates, b: Dates) {
  return a.startDate === b.startDate && a.endDate === b.endDate
}

function validItems(items: unknown): items is Item[] {
  if (!Array.isArray(items) || !items.length) return false
  const ids = new Set<string>()
  return items.every((item: Item) => {
    if (
      !item ||
      !id(item.id) ||
      !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(item.id) ||
      ids.has(item.id) ||
      !savedText(item.label)
    )
      return false
    ids.add(item.id)
    const fields = Object.keys(item).length
    if (item.type === 'text') return fields === 3
    if (item.type === 'integer')
      return (
        fields === 5 &&
        Number.isSafeInteger(item.min) &&
        item.min >= 0 &&
        Number.isSafeInteger(item.max) &&
        item.max >= item.min
      )
    return (
      item.type === 'choice' &&
      fields === 4 &&
      Array.isArray(item.options) &&
      !!item.options.length &&
      item.options.every(savedText) &&
      new Set(item.options).size === item.options.length
    )
  })
}

export function fieldError(item: Item, value: string) {
  if (item.type === 'choice') return item.options.includes(value) ? '' : '请选择执行结果'
  if (item.type === 'integer') {
    const number = Number(value)
    return /^\d+$/.test(value.trim()) && Number.isSafeInteger(number) && number >= item.min && number <= item.max
      ? ''
      : `请填写 ${item.min} 至 ${item.max} 的整数`
  }
  return validProductionText(value) ? '' : '请填写 1 至 1000 字的文本'
}

export function initialValues(task: ProductionTask): Execution {
  return {
    note: task.result,
    values: Object.fromEntries(
      task.items.map(item => [
        item.id,
        Object.hasOwn(task.itemResults, item.id) ? String(task.itemResults[item.id]) : '',
      ]),
    ),
  }
}

function normalize(items: Item[], input: Execution) {
  if (!validProductionText(input.note)) return
  const itemResults: Results = {}
  for (const item of items) {
    const value = input.values[item.id]
    if (typeof value !== 'string' || fieldError(item, value)) return
    itemResults[item.id] = item.type === 'integer' ? Number(value) : item.type === 'text' ? strip(value) : value
  }
  return { note: strip(input.note), itemResults }
}

export function submission(task: ProductionTask, input: Execution) {
  if (!canExecute(task)) return
  if ('taskRevision' in input && input.taskRevision !== undefined && input.taskRevision !== task.taskRevision) return
  const fields = normalize(task.items, input)
  if (!fields) return
  const photos = executionPhotos(task, input)
  if (!photos) return
  return {
    action: 'submit',
    version: task.version,
    ...(task.taskRevision && { taskRevision: task.taskRevision }),
    ...fields,
    ...(photos.length ? { photos } : {}),
  }
}

function validResults(items: Item[], data: unknown): data is Results {
  return (
    record(data) &&
    Object.keys(data).length === items.length &&
    items.every(item => {
      const value = data[item.id]
      if (item.type === 'text') return savedText(value)
      return (
        (item.type === 'integer' ? typeof value === 'number' : typeof value === 'string') &&
        !fieldError(item, String(value))
      )
    })
  )
}
function equalResults(items: Item[], a: Results, b: Results) {
  return items.every(item => a[item.id] === b[item.id])
}

function located(task: ProductionTask, request: ProductionRequest) {
  return record(task) && id(task.id) && task.stationId === (request.stationId ?? STATION)
}

// 已核对站点与工单号。只使用工单快照，不从现行方案推断旧单缺少的项目部、说明和版本。
function taskProblem(task: ProductionTask) {
  if (
    !id(task.planId) ||
    ![task.planName, task.title, task.category, task.cycle].every(validProductionText) ||
    (task.project !== undefined && !validProductionText(task.project)) ||
    (task.description !== undefined && typeof task.description !== 'string') ||
    (task.planVersion !== undefined && !version(task.planVersion)) ||
    (task.approvalRequestId !== undefined && !id(task.approvalRequestId))
  )
    return '工单或方案信息不完整'
  if (!datesValid(task)) return '计划日期异常'
  if (!validItems(task.items)) return '执行项缺失或格式异常'
  if (!version(task.version) || !Array.isArray(task.history) || task.version !== task.history.length)
    return '流转记录缺失或与版本不符'
  if (!record(task.itemResults)) return '执行结果格式异常'
  const first = task.history[0]
  if (
    hasWithdrawal(task) &&
    (task.withdrawn !== true ||
      task.readOnly !== true ||
      task.withdrawalUnverified ||
      task.taskRevision !== undefined ||
      task.approvalRequestId !== undefined ||
      task.photosUnavailable ||
      !task.planVersion ||
      !task.project ||
      task.description === undefined ||
      first?.note !== task.planName ||
      Object.keys(first).length !== 7 ||
      !datesValid(task.originalSchedule) ||
      task.history.at(-1)?.action !== 'withdraw')
  )
    return '撤派资料待核，无法确认工单状态'
  let status: ProductionTask['status'] = 'assigned'
  let last: Event | undefined
  let dates = task.originalSchedule
  for (const [index, event] of task.history.entries()) {
    if (
      !record(event) ||
      typeof event.at !== 'string' ||
      event.at.length <= 10 ||
      !isDay(event.at.slice(0, 10)) ||
      !Number.isFinite(Date.parse(event.at)) ||
      typeof event.note !== 'string'
    )
      return '流转记录格式异常'
    if (event.action !== 'submit' && event.itemResults !== undefined) return '未提交的流转记录中含执行结果'
    if (
      task.withdrawn &&
      (event.role !== 'operator' ||
        (index > 0 &&
          (!savedText(event.note) ||
            Date.parse(event.at) < Date.parse(task.history[index - 1].at) ||
            Object.keys(event).length !== (event.action === 'reschedule' ? 6 : 5))))
    )
      return '撤派前的流转记录待核'
    if (index === 0) {
      if (
        event.action !== 'assign' ||
        event.role !== (task.approvalRequestId ? 'reviewer' : 'operator') ||
        event.planVersion !== task.planVersion ||
        event.project !== task.project ||
        event.description !== task.description ||
        event.approvalRequestId !== task.approvalRequestId
      )
        return '下达记录与工单不符'
    } else if (event.action === 'reschedule') {
      if (
        status !== 'assigned' ||
        event.role !== 'operator' ||
        !datesValid(event.before) ||
        !datesValid(event.after) ||
        sameDates(event.before, event.after) ||
        (dates && !sameDates(dates, event.before))
      )
        return '调期记录异常'
      dates = event.after
    } else if (event.action === 'withdraw') {
      if (
        index !== task.version - 1 ||
        status !== 'assigned' ||
        !datesValid(event.before) ||
        !sameDates(event.before, task) ||
        event.after !== undefined
      )
        return '撤派记录与工单不符'
    } else if (event.action === 'submit') {
      if ((status !== 'assigned' && status !== 'returned') || event.role !== 'operator') return '提交流转异常'
      if (!savedText(event.note) || !validResults(task.items, event.itemResults)) return '提交说明或逐项结果异常'
      last = event
      status = 'submitted'
    } else if (status === 'submitted' && event.role === 'reviewer') {
      if (event.action === 'return' && validProductionText(event.note)) status = 'returned'
      else if (event.action === 'archive') status = 'archived'
      else return '审核流转异常'
    } else return '流转顺序或角色异常'
  }
  if (status !== task.status) return '当前状态与流转记录不符'
  if (dates && !sameDates(task, dates)) return '当前日期与调期记录不符'
  if (
    (task.photosUnavailable !== undefined && typeof task.photosUnavailable !== 'boolean') ||
    (!task.photosUnavailable && !validProductionPhotos(task))
  )
    return '照片引用或状态异常'
  if (last?.itemResults) {
    if (
      last.note !== task.result ||
      !validResults(task.items, task.itemResults) ||
      !equalResults(task.items, last.itemResults, task.itemResults)
    )
      return '执行结果与末次提交不符'
  } else if (task.result !== '' || Object.keys(task.itemResults).length) return '未提交却已有执行结果'
  // JSON 解析后可能无法区分整数和等值浮点数，服务明确标记的异常仍须拦截。
  if (task.itemsIncomplete !== undefined && task.itemsIncomplete !== false) return '执行项或历次填报未通过服务核对'
  if (!validTaskRevision(task)) return '原单依据格式异常'
}

// 服务已判定这一单的原件或引用损坏，仍校验其他工单字段，只展示文字流转。
export function withoutPhotos(task: ProductionTask): ProductionTask {
  return { ...task, photosUnavailable: true, history: task.history.map(event => ({ ...event, photos: undefined })) }
}

function parseTask(request: ProductionRequest, data: unknown, expected?: string) {
  const task = data as ProductionTask
  if (!located(task, request) || (expected && task.id !== expected) || taskProblem(task))
    throw new Error('生产工单的站点、编号、执行项或流转记录不符，请刷新核对。')
  return task.photosUnavailable ? withoutPhotos(task) : task
}

function plan(task: ProductionTask) {
  return [
    task.planId,
    task.planName,
    task.planVersion,
    task.title,
    task.description,
    task.category,
    task.cycle,
    task.items.map(item => [
      item.id,
      item.label,
      item.type,
      item.type === 'integer' ? [item.min, item.max] : item.type === 'choice' ? item.options : null,
    ]),
  ]
}

// 提请、退回可重复多轮。只有最终批准事件可以关联下达的工单。
function validApprovalHistory(history: unknown[], taskId: string) {
  if (history.length < 2 || history.length % 2 !== 0) return false
  return history.every((event, index) => {
    if (!record(event) || event.version !== index + 1) return false
    if (index === history.length - 1)
      return (
        event.action === 'approve' &&
        event.status === 'approved' &&
        event.role === 'reviewer' &&
        event.taskId === taskId
      )
    if (event.taskId !== null) return false
    if (index % 2 === 1) return event.action === 'return' && event.status === 'returned' && event.role === 'reviewer'
    return (
      event.action === (index === 0 ? 'submit' : 'resubmit') && event.status === 'pending' && event.role === 'operator'
    )
  })
}

// 按最初下达日期核预审，后续合法调期不改变申请。两次快照的项目部可随站点档案变更。
function verifyApproval(task: ProductionTask, data: unknown) {
  const dates = task.history.find(event => event.action === 'reschedule')?.before ?? task
  if (
    record(data) &&
    data.stationId === task.stationId &&
    data.id === task.approvalRequestId &&
    data.taskId === task.id &&
    data.status === 'approved' &&
    version(data.version) &&
    Array.isArray(data.history) &&
    data.history.length === data.version &&
    validApprovalHistory(data.history, task.id)
  ) {
    const last = data.history.at(-1)
    const proposal = data.history.at(-2)
    if (
      [data, last, proposal].every(
        entry =>
          validItems(entry.items) &&
          sameDates(dates, entry) &&
          JSON.stringify(plan(entry)) === JSON.stringify(plan(task)),
      )
    )
      return
  }
  throw new Error('未能核实已通过的预审申请与本工单的对应关系，请刷新核对。')
}

// 只截取草稿对应版本之前的流转，回查时即使已再次退回或归档也可核实原轮次。
export function taskKey(task: ProductionTask, count = task.version) {
  return JSON.stringify([
    task.stationId,
    task.id,
    plan(task),
    task.project,
    task.approvalRequestId,
    task.startDate,
    task.endDate,
    task.history
      .slice(0, count)
      .map(event => [
        event.action,
        event.role,
        event.at,
        event.note,
        event.before?.startDate,
        event.before?.endDate,
        event.after?.startDate,
        event.after?.endDate,
        task.items.map(item => event.itemResults?.[item.id]),
        ...(event.photos?.length ? [event.photos.map(p => [p.id, p.name, p.mime, p.size, p.sha256])] : []),
      ]),
  ])
}

// 两次读取之间可能先调期再撤派，按下一事件的原计划核对当时看到的版本。
export function matchesWithdrawnTask(task: ProductionTask, prior: ProductionTask) {
  if (!task.withdrawn || prior.version > task.version) return false
  const { startDate, endDate } = task.history[prior.version]?.before ?? task
  return taskKey({ ...task, startDate, endDate }, prior.version) === taskKey(prior)
}

export function confirmedExecution(task: ProductionTask, previous: number, key: string, input: Execution) {
  if (task.photosUnavailable) return false
  const event = task.history[previous]
  if (task.version <= previous || !event?.itemResults || event.action !== 'submit' || taskKey(task, previous) !== key)
    return false
  const body = normalize(task.items, input)
  return (
    !!body &&
    body.note === event.note &&
    equalResults(task.items, body.itemResults, event.itemResults) &&
    sameSubmissionPhotos(task, previous, input)
  )
}

export class InvalidProductionList extends Error {}
export type ProductionIssue = { id: string; reason: string }

export async function productionList(
  request: ProductionRequest,
  signal: AbortSignal,
  report?: (issues: ProductionIssue[]) => void,
) {
  const data = await request('tasks', signal).catch(error => {
    if (error instanceof SyntaxError) throw new InvalidProductionList('生产任务列表格式异常，请重试。')
    throw error
  })
  signal.throwIfAborted()
  if (!Array.isArray(data)) throw new InvalidProductionList('生产任务列表格式异常，请重试。')
  // 包含异常单在内，整批都能唯一定位后才允许展示任何本站工单或读取对应草稿。
  const ids = new Set<string>()
  for (const row of data) {
    if (!located(row, request)) throw new InvalidProductionList('生产工单站点或编号不符，请刷新核对。')
    if (ids.has(row.id)) throw new InvalidProductionList('生产工单编号重复，请刷新核对。')
    ids.add(row.id)
  }
  const tasks: ProductionTask[] = []
  const issues: ProductionIssue[] = []
  for (const row of data) {
    const reason = taskProblem(row)
    if (reason) issues.push({ id: row.id, reason })
    else if (!row.withdrawn) tasks.push(row.photosUnavailable ? withoutPhotos(row) : row)
  }
  report?.(issues)
  return tasks
}

export async function productionDetail(request: ProductionRequest, taskId: string, signal: AbortSignal) {
  if (!id(taskId)) throw new Error('无效的生产工单编号。')
  const task = parseTask(request, await request(`tasks/${encodeURIComponent(taskId)}`, signal), taskId)
  if (task.approvalRequestId) {
    verifyApproval(task, await request(`requests/${encodeURIComponent(task.approvalRequestId)}`, signal))
  }
  return task
}

export async function submitExecution(
  request: ProductionRequest,
  task: ProductionTask,
  input: Execution,
  signal: AbortSignal,
  onReceipt?: (key: string, revision?: string) => void,
) {
  const body = submission(parseTask(request, task), input)
  if (!body) throw new Error('请检查工单状态、各项结果和执行说明。')
  const route = body.photos ? 'submissions' : 'actions'
  const receipt = parseTask(
    request,
    await request(`tasks/${encodeURIComponent(task.id)}/${route}`, signal, JSON.stringify(body)),
    task.id,
  )
  if (
    receipt.version !== task.version + 1 ||
    receipt.status !== 'submitted' ||
    !matchesRevision(receipt, task.version, task.taskRevision) ||
    !confirmedExecution(receipt, task.version, taskKey(task), input)
  )
    throw new Error('提交回执与本次填报不一致。')
  signal.throwIfAborted()
  const receiptKey = taskKey(receipt)
  onReceipt?.(receiptKey, receipt.taskRevision)
  const checked = await productionDetail(request, task.id, signal)
  if (
    checked.photosUnavailable ||
    checked.version < receipt.version ||
    !matchesRevision(checked, receipt.version, receipt.taskRevision) ||
    taskKey(checked, receipt.version) !== receiptKey
  )
    throw new Error('工单记录与提交回执不一致。')
  if (body.photos) await verifyOriginals(request, checked, task.version, body.photos, signal)
  return checked
}
