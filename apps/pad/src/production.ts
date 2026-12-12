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
  action: 'assign' | 'reschedule' | 'submit' | 'return' | 'archive'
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
  status: 'assigned' | 'returned' | 'submitted' | 'archived'
  photosUnavailable?: boolean
  version: number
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
  submit: '提交执行结果',
  return: '审核退回',
  archive: '审核归档',
}

export function canExecute(task: ProductionTask) {
  return !task.photosUnavailable && (task.status === 'assigned' || task.status === 'returned')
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
      !validProductionText(item.label)
    )
      return false
    ids.add(item.id)
    if (item.type === 'text') return true
    if (item.type === 'integer')
      return Number.isSafeInteger(item.min) && item.min >= 0 && Number.isSafeInteger(item.max) && item.max >= item.min
    return (
      item.type === 'choice' &&
      Array.isArray(item.options) &&
      !!item.options.length &&
      item.options.every(validProductionText) &&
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
  const fields = normalize(task.items, input)
  if (!fields) return
  const photos = executionPhotos(task, input)
  if (photos) return { action: 'submit', version: task.version, ...fields, ...(photos.length ? { photos } : {}) }
}

function validResults(items: Item[], data: unknown): data is Results {
  return (
    record(data) &&
    Object.keys(data).length === items.length &&
    items.every(item => {
      const value = data[item.id]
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

// 只使用工单快照。老工单缺少的项目部、方案说明和版本不从现行方案推断。
function validTask(task: ProductionTask) {
  if (
    !record(task) ||
    !id(task.id) ||
    task.stationId !== STATION ||
    !id(task.planId) ||
    ![task.planName, task.title, task.category, task.cycle].every(validProductionText) ||
    (task.project !== undefined && !validProductionText(task.project)) ||
    (task.description !== undefined && typeof task.description !== 'string') ||
    (task.planVersion !== undefined && !version(task.planVersion)) ||
    (task.approvalRequestId !== undefined && !id(task.approvalRequestId)) ||
    (task.photosUnavailable !== undefined && typeof task.photosUnavailable !== 'boolean') ||
    !datesValid(task) ||
    !validItems(task.items) ||
    !version(task.version) ||
    !Array.isArray(task.history) ||
    task.version !== task.history.length ||
    !record(task.itemResults)
  )
    return false
  let status: ProductionTask['status'] = 'assigned'
  let last: Event | undefined
  let dates: Dates | undefined
  for (const [index, event] of task.history.entries()) {
    if (
      !event ||
      typeof event.at !== 'string' ||
      !Number.isFinite(Date.parse(event.at)) ||
      typeof event.note !== 'string'
    )
      return false
    if (index === 0) {
      if (
        event.action !== 'assign' ||
        event.role !== (task.approvalRequestId ? 'reviewer' : 'operator') ||
        event.planVersion !== task.planVersion ||
        event.project !== task.project ||
        event.description !== task.description ||
        event.approvalRequestId !== task.approvalRequestId
      )
        return false
    } else if (event.action === 'reschedule') {
      if (
        status !== 'assigned' ||
        event.role !== 'operator' ||
        !datesValid(event.before) ||
        !datesValid(event.after) ||
        sameDates(event.before, event.after) ||
        (dates && !sameDates(dates, event.before))
      )
        return false
      dates = event.after
    } else if (event.action === 'submit') {
      if (
        (status !== 'assigned' && status !== 'returned') ||
        event.role !== 'operator' ||
        !validProductionText(event.note) ||
        !validResults(task.items, event.itemResults)
      )
        return false
      last = event
      status = 'submitted'
    } else if (status === 'submitted' && event.role === 'reviewer') {
      if (event.action === 'return' && validProductionText(event.note)) status = 'returned'
      else if (event.action === 'archive') status = 'archived'
      else return false
    } else return false
  }
  if (
    status !== task.status ||
    (dates && !sameDates(task, dates)) ||
    (!task.photosUnavailable && !validProductionPhotos(task))
  )
    return false
  return last?.itemResults
    ? last.note === task.result &&
        validResults(task.items, task.itemResults) &&
        equalResults(task.items, last.itemResults, task.itemResults)
    : task.result === '' && !Object.keys(task.itemResults).length
}

// 服务已判定这一单的原件或引用损坏，仍校验其他工单字段，只展示文字流转。
export function withoutPhotos(task: ProductionTask): ProductionTask {
  return { ...task, photosUnavailable: true, history: task.history.map(event => ({ ...event, photos: undefined })) }
}

function parseTask(data: unknown, expected?: string) {
  const task = data as ProductionTask
  if (!validTask(task) || (expected && task.id !== expected))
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

export async function productionList(request: ProductionRequest, signal: AbortSignal) {
  const data = await request('tasks', signal)
  if (!Array.isArray(data)) throw new Error('生产任务列表格式异常，请重试。')
  const tasks = data.map(row => parseTask(row))
  if (new Set(tasks.map(task => task.id)).size !== tasks.length) throw new Error('生产工单编号重复，请刷新核对。')
  return tasks
}

export async function productionDetail(request: ProductionRequest, taskId: string, signal: AbortSignal) {
  if (!id(taskId)) throw new Error('无效的生产工单编号。')
  const task = parseTask(await request(`tasks/${encodeURIComponent(taskId)}`, signal), taskId)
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
  onReceipt?: (key: string) => void,
) {
  const body = submission(parseTask(task), input)
  if (!body) throw new Error('请检查工单状态、各项结果和执行说明。')
  const route = body.photos ? 'submissions' : 'actions'
  const receipt = parseTask(
    await request(`tasks/${encodeURIComponent(task.id)}/${route}`, signal, JSON.stringify(body)),
    task.id,
  )
  if (
    receipt.version !== task.version + 1 ||
    receipt.status !== 'submitted' ||
    !confirmedExecution(receipt, task.version, taskKey(task), input)
  )
    throw new Error('提交回执与本次填报不一致。')
  signal.throwIfAborted()
  const receiptKey = taskKey(receipt)
  onReceipt?.(receiptKey)
  const checked = await productionDetail(request, task.id, signal)
  if (
    checked.photosUnavailable ||
    checked.version < receipt.version ||
    taskKey(checked, receipt.version) !== receiptKey
  )
    throw new Error('工单记录与提交回执不一致。')
  if (body.photos) await verifyOriginals(request, checked, task.version, body.photos, signal)
  return checked
}
