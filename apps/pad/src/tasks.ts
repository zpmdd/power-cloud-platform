import { demoBase } from './api-base'
import {
  type Answer,
  answerError,
  type InspectionExecution,
  type InspectionItem,
  type InspectionRecord,
  type PhotoItems,
  recordForSubmit,
  sameAnswers,
  sameExecution,
  samePhotoItems,
  submissionAnswers,
  validDraftAnswers,
  validItems,
} from './inspection'
import { checkOriginal } from './local-photo'
import {
  consistentPhotos,
  type PhotoInput,
  type PhotoRef,
  photoDigest,
  photoPayload,
  photoReceiptMatches,
  receiptPhotos,
  samePhoto,
  validTaskPhotos,
} from './photos'
import type { ProductionPhoto } from './production-photos'

export const STATION = 'S1'
export const ROLE = 'operator'
export const LIMIT = 1000
export const labels = {
  returned: '已退回',
  assigned: '待填报',
  submitted: '待审核',
  archived: '已归档',
}
export const actions = {
  assign: '派发任务',
  reschedule: '调整计划',
  withdraw: '撤派',
  submit: '提交结果',
  return: '审核退回',
  archive: '审核归档',
}

type PlanPeriod = { plannedDate: string; plannedEndDate: string }

type TaskEvent = {
  role: string
  at: string
  note: string
  answers?: Answer[]
  photos?: PhotoRef[]
  inspectionRecord?: InspectionRecord
} & (
  | { action: 'reschedule'; before: PlanPeriod; after: PlanPeriod }
  | { action: 'withdraw'; before: PlanPeriod }
  | { action: Exclude<keyof typeof actions, 'reschedule' | 'withdraw'> }
)

export interface Task {
  id: string
  stationId: string
  planId: string
  title: string
  status: keyof typeof labels
  result: string
  version: number
  taskRevision?: string
  readOnly?: boolean
  withdrawn?: boolean
  withdrawalUnverified?: boolean
  workPlan?: string
  cycle?: string
  workYear?: string
  occurrence?: number
  inspectionSnapshot?: string
  plannedDate?: string
  plannedEndDate?: string
  planVersion?: number
  inspectionItems?: InspectionItem[]
  answers?: Answer[]
  photos?: PhotoRef[]
  historyIncomplete?: boolean
  itemsIncomplete?: boolean
  itemsUnverified?: boolean
  history: TaskEvent[]
}

export interface Board {
  station: string
  tasks: Task[]
  withdrawal?: Task
  incompleteCount: number
  itemIssues: { id: string; title: string; history?: Task['history'] }[]
}

export function isDay(value: unknown): value is string {
  if (typeof value !== 'string' || !/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(value)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

// 计划日按日历日期比较，不展开为多张单，也不受设备时区影响。
export function plannedOn(task: Task, day: string) {
  const start = task.plannedDate
  return !!start && start <= day && day <= (task.plannedEndDate ?? start)
}

export function samePeriod(a: Partial<PlanPeriod>, b: Partial<PlanPeriod>) {
  return a.plannedDate === b.plannedDate && (a.plannedEndDate ?? a.plannedDate) === (b.plannedEndDate ?? b.plannedDate)
}

function validPeriod(period: PlanPeriod) {
  return (
    !!period &&
    Object.keys(period).length === 2 &&
    isDay(period.plannedDate) &&
    isDay(period.plannedEndDate) &&
    period.plannedDate <= period.plannedEndDate
  )
}

function periodText({ plannedDate, plannedEndDate }: PlanPeriod) {
  return plannedDate === plannedEndDate ? plannedDate : `${plannedDate} 至 ${plannedEndDate}`
}

export function historyLabel(history: TaskEvent[], index: number) {
  const event = history[index]
  const firstChange = history[1]
  if (firstChange?.action !== 'reschedule' && firstChange?.action !== 'withdraw') return actions[event.action]
  const label = `第 ${index + 1} 版 · ${actions[event.action]}`
  if (event.action === 'assign') return `${label} · 首派计划 ${periodText(firstChange.before)}`
  if (event.action === 'reschedule')
    return `${label} · 原计划 ${periodText(event.before)} → 新计划 ${periodText(event.after)}`
  if (event.action === 'withdraw') return `${label} · 撤派前计划 ${periodText(event.before)}`
  return label
}

type IncomingTask = Omit<Task, 'history'> & { history?: Task['history'] | null }

function validRevision(task: Pick<Task, 'taskRevision'>) {
  return !('taskRevision' in task) || (typeof task.taskRevision === 'string' && /^[0-9a-f]{64}$/.test(task.taskRevision))
}

// 旧任务没有取单依据。已取得依据时，同版须一致，流转后须取得新的依据。
export function compatibleRevision(current: Task, prior: Task) {
  if (!validRevision(current) || !validRevision(prior)) return false
  if (!prior.taskRevision) return true
  if (!current.taskRevision) return false
  return current.version === prior.version
    ? current.taskRevision === prior.taskRevision
    : current.taskRevision !== prior.taskRevision
}

function validTaskFields(t: IncomingTask, stationId: string) {
  return (
    t.stationId === stationId &&
    typeof t.id === 'string' &&
    t.id.trim().length > 0 &&
    typeof t.planId === 'string' &&
    t.planId.trim().length > 0 &&
    typeof t.title === 'string' &&
    t.title.trim().length > 0 &&
    typeof t.result === 'string' &&
    Number.isSafeInteger(t.version) &&
    t.version > 0 &&
    validRevision(t) &&
    typeof t.status === 'string' &&
    Object.hasOwn(labels, t.status) &&
    (t.plannedDate === undefined || isDay(t.plannedDate)) &&
    (t.plannedEndDate === undefined ||
      (t.plannedDate !== undefined &&
        t.planVersion !== undefined &&
        isDay(t.plannedEndDate) &&
        t.plannedEndDate >= t.plannedDate)) &&
    (t.planVersion === undefined || (Number.isInteger(t.planVersion) && t.planVersion > 0)) &&
    validTaskPhotos(t.photos) &&
    (t.itemsIncomplete === undefined || typeof t.itemsIncomplete === 'boolean') &&
    (t.itemsUnverified === undefined || typeof t.itemsUnverified === 'boolean') &&
    (t.historyIncomplete === undefined || typeof t.historyIncomplete === 'boolean')
  )
}

// 旧服务可能只保留当前答案或某一次提交的答案。没有提交记录时，不能用未知编号推断缺项。
function missingSubmittedItem(task: IncomingTask) {
  if (!Array.isArray(task.history)) return false
  const submitted = task.history.filter(event => event?.action === 'submit')
  if (!submitted.length) return false
  const ids = new Set(task.inspectionItems?.map(item => item.id))
  const missing = (answers?: Answer[]) => Array.isArray(answers) && answers.some(answer => !ids.has(answer?.itemId))
  return missing(task.answers) || submitted.some(event => missing(event.answers))
}

function checkItems(task: IncomingTask) {
  const items = task.inspectionItems
  const valid = items === undefined || validItems(items)
  const incomplete =
    task.itemsIncomplete ||
    (task.planVersion !== undefined && (!valid || !items?.length)) ||
    (valid && missingSubmittedItem(task))
  return { valid, incomplete }
}

// 缺项时仍核对现存项目的答案。仅对找不到原项目的答案按结构校验，不猜测类型和选项。
function validRecordedAnswers(items: InspectionItem[], answers: Answer[] | undefined, incomplete: boolean) {
  if (answers === undefined) return true
  if (!incomplete) return validDraftAnswers(items, answers)
  if (!Array.isArray(answers)) return false
  const byId = new Map(items.map(item => [item.id, item]))
  const seen = new Set<string>()
  return answers.every(answer => {
    const id = answer?.itemId
    if (typeof id !== 'string' || !id.trim() || seen.has(id)) return false
    seen.add(id)
    const value = answer.value
    const item = byId.get(id)
    if (item) return !answerError(item, value)
    if (typeof value === 'string') return !!value.trim() && [...value.trim()].length <= 300
    return (
      Array.isArray(value) &&
      value.length > 0 &&
      value.every(option => typeof option === 'string' && option.trim()) &&
      new Set(value).size === value.length
    )
  })
}

interface Transition {
  role: 'operator' | 'reviewer'
  from: (Task['status'] | null)[]
  to: Task['status']
}

const transitions: Record<keyof typeof actions, Transition> = {
  assign: { role: 'operator', from: [null], to: 'assigned' },
  reschedule: { role: 'operator', from: ['assigned'], to: 'assigned' },
  withdraw: { role: 'operator', from: ['assigned'], to: 'assigned' },
  submit: { role: 'operator', from: ['assigned', 'returned'], to: 'submitted' },
  return: { role: 'reviewer', from: ['submitted'], to: 'returned' },
  archive: { role: 'reviewer', from: ['submitted'], to: 'archived' },
}

function checkTask(task: IncomingTask | null, stationId: string) {
  // 先核实站点和关键字段，不能用异常标记掩盖错站、非法答案或格式错误。
  if (!task || !validTaskFields(task, stationId)) return 'invalid'
  const { valid, incomplete } = checkItems(task)
  if (!valid && !incomplete) return 'invalid'
  const items = valid ? (task.inspectionItems ?? []) : []
  if (!validRecordedAnswers(items, task.answers, incomplete)) return 'invalid'
  const noHistory = incomplete ? 'both' : 'history'
  if (task.history == null) return noHistory
  if (!Array.isArray(task.history)) return 'invalid'
  if (!task.history.length) return noHistory

  let state: Task['status'] | null = null
  let schedule: PlanPeriod | undefined
  for (const event of task.history) {
    if (!event || typeof event.action !== 'string' || !Object.hasOwn(transitions, event.action)) return 'invalid'
    const step = transitions[event.action]
    if (
      event.role !== step.role ||
      !step.from.includes(state) ||
      typeof event.note !== 'string' ||
      typeof event.at !== 'string' ||
      event.at.length < 16 ||
      !isDay(event.at.slice(0, 10)) ||
      !Number.isFinite(Date.parse(event.at)) ||
      !validTaskPhotos(event.photos) ||
      !validRecordedAnswers(items, event.answers, incomplete && event.action === 'submit')
    )
      return 'invalid'
    if (event.action === 'reschedule' || event.action === 'withdraw') {
      const { before, note } = event
      if (
        Object.keys(event).length !== (event.action === 'withdraw' ? 5 : 6) ||
        !/[^\p{White_Space}\u001c-\u001f]/u.test(note) ||
        [...note].length > LIMIT ||
        !validPeriod(before) ||
        (schedule && !samePeriod(schedule, before))
      )
        return 'invalid'
      if (event.action === 'withdraw') {
        if (event !== task.history.at(-1)) return 'invalid'
        schedule = before
      } else {
        const { after } = event
        if (
          !validPeriod(after) ||
          samePeriod(before, after) ||
          after.plannedDate.slice(0, 4) !== (task.workYear || before.plannedDate.slice(0, 4))
        )
          return 'invalid'
        schedule = after
      }
    }
    state = step.to
  }
  if (schedule && !samePeriod(schedule, task)) return 'invalid'
  if (!consistentPhotos(task.photos, task.history)) return 'invalid'
  if (task.historyIncomplete) return noHistory
  if (task.history.length !== task.version || state !== task.status) return 'invalid'
  if (retained(task)) return incomplete ? 'both' : 'retained'
  return incomplete ? 'items' : 'complete'
}

// 留存单仍用原办理阶段。待核的原号同样不能当成待填报任务。
function retained(task: IncomingTask) {
  return (
    task.readOnly ||
    task.withdrawn ||
    task.withdrawalUnverified ||
    'originalSchedule' in task ||
    (Array.isArray(task.history) && task.history.some(event => event?.action === 'withdraw'))
  )
}

function unstarted(task: Task) {
  return (
    task.status === 'assigned' &&
    task.result === '' &&
    task.answers?.length === 0 &&
    !task.photos?.length &&
    !('inspectionRecord' in task) &&
    !task.itemsUnverified
  )
}

// 首派和上次看到的单据都要与留存历史相符。下一版的 before 才是当时的计划。
function matchesAssignment(task: Task, prior: Task) {
  const next = task.history[prior.version]
  return (
    isStationTask(prior, task.stationId) &&
    unstarted(prior) &&
    prior.id === task.id &&
    prior.title === task.title &&
    prior.planId === task.planId &&
    prior.planVersion === task.planVersion &&
    prior.workPlan === task.workPlan &&
    prior.cycle === task.cycle &&
    prior.workYear === task.workYear &&
    prior.occurrence === task.occurrence &&
    prior.inspectionSnapshot === task.inspectionSnapshot &&
    JSON.stringify(prior.inspectionItems) === JSON.stringify(task.inspectionItems) &&
    JSON.stringify(prior.history) === JSON.stringify(task.history.slice(0, prior.version)) &&
    (next?.action === 'reschedule' || next?.action === 'withdraw') &&
    samePeriod(prior, next.before)
  )
}

type OriginalCheck = { task: Task & { originalSchedule?: PlanPeriod }; original: Task | null; candidate: boolean }

export function verifiedWithdrawal(check: OriginalCheck | null, prior: Task) {
  if (!check?.original || check.candidate !== false) return
  const { task, original } = check
  if (
    checkTask(task, prior.stationId) !== 'retained' ||
    task.withdrawn !== true ||
    task.readOnly !== true ||
    task.withdrawalUnverified ||
    'taskRevision' in task ||
    task.history.at(-1)?.action !== 'withdraw' ||
    !unstarted(task) ||
    !task.planVersion ||
    !task.originalSchedule ||
    !validPeriod(task.originalSchedule) ||
    typeof task.workPlan !== 'string' ||
    !task.workPlan.trim() ||
    typeof task.cycle !== 'string' ||
    !task.cycle.trim() ||
    (task.workYear !== undefined && (typeof task.workYear !== 'string' || !/^[1-9]\d{3}$/.test(task.workYear))) ||
    (task.occurrence !== undefined && (!Number.isSafeInteger(task.occurrence) || task.occurrence < 1)) ||
    task.history[0].note !== task.title ||
    Object.keys(task.history[0]).length !== 4 ||
    task.history.some((event, i) => i > 0 && Date.parse(event.at) < Date.parse(task.history[i - 1].at)) ||
    original.version !== 1 ||
    !samePeriod(original, task.originalSchedule) ||
    !matchesAssignment(task, original) ||
    !matchesAssignment(task, prior)
  )
    return
  return task
}

export function isStationTask(t: IncomingTask | null, stationId: string): t is Task {
  return checkTask(t, stationId) === 'complete'
}

export function isTask(t: IncomingTask | null): t is Task {
  return isStationTask(t, STATION)
}

export function editable(task: Task) {
  if (retained(task) || !validRevision(task)) return false
  if (task.historyIncomplete || !task.history?.length || (task.status !== 'assigned' && task.status !== 'returned'))
    return false
  const { valid, incomplete } = checkItems(task)
  return valid && !incomplete
}

const order = { returned: 0, assigned: 1, submitted: 2, archived: 3 }
export function prioritize(tasks: Task[]) {
  return tasks.filter(task => !retained(task)).sort((a, b) => order[a.status] - order[b.status])
}

// 站内记录按固定东八区归档。Etc/GMT 的符号相反，-8 表示 UTC+08:00，历史日期也不加夏令时。
const stationTimeZone = 'Etc/GMT-8'
const localTime = new Intl.DateTimeFormat('zh-CN', {
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: stationTimeZone,
  hourCycle: 'h23',
})
export function stamp(date: string) {
  return localTime.format(new Date(date))
}

const localDate = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  timeZone: stationTimeZone,
})

export function dispatchDate(task: Task) {
  return localDate.format(new Date(task.history[0].at)).replaceAll('/', '-')
}

export class VersionConflict extends Error {}
export class PhotoCheckFailed extends VersionConflict {
  constructor(
    readonly taskId: string,
    retained = false,
  ) {
    super(`任务 #${taskId} 的${retained ? '沿用照片' : '新照片'}未核实。服务可能已保存，请手动重试核对，勿重复提交。`)
  }
}
export class AccessDenied extends Error {}
export class InvalidTaskList extends Error {}
export class UnsupportedPhotos extends Error {}

export interface Station {
  id: string
  name: string
}

// 只认当前服务明确授予的启用站。重号记录不能用于选站，也不能用试建标记开放预置二站。
function stationChoices(rows: unknown, demo: boolean): Station[] {
  if (!Array.isArray(rows)) throw new AccessDenied('无法核实本站权限，请重新读取站点清单。')
  const ids = new Set<string>()
  const allowed = new Map<string, Station>()
  for (const row of rows) {
    const id = row?.id
    if (typeof id !== 'string' || (id !== STATION && !(demo && /^T[a-f0-9]{12}$/.test(id)))) continue
    if (ids.has(id)) {
      allowed.delete(id)
      continue
    }
    ids.add(id)
    if (
      (id === STATION ? row.trial !== undefined && row.trial !== false : row.trial !== true) ||
      (row.status !== undefined && row.status !== 'active') ||
      (row.enabled !== undefined && row.enabled !== true) ||
      typeof row.name !== 'string' ||
      !row.name.trim()
    )
      continue
    allowed.set(id, { id, name: row.name.trim() })
  }
  const first = allowed.get(STATION)
  if (!first) return []
  allowed.delete(STATION)
  return [first, ...allowed.values()]
}

// 两种模式复用任务契约，身份由调用端提供，互不降级。
type Transport = (url: string, init: RequestInit) => Promise<Response>
export function taskClient(base: string, token?: string, send: Transport = (url, init) => fetch(url, init)) {
  return stationClient(base, token, send, STATION)
}

export function demoClient(
  stationId: string,
  onStations: (stations: Station[]) => void,
  digests?: Map<string, string | undefined>,
) {
  return stationClient(
    demoBase(),
    undefined,
    (url, init) => fetch(url, { ...init, credentials: 'omit', redirect: 'error' }),
    stationId,
    onStations,
    digests,
  )
}

function stationClient(
  base: string,
  token: string | undefined,
  send: Transport,
  stationId: string,
  onStations?: (stations: Station[]) => void,
  digests = new Map<string, string | undefined>(),
) {
  const trial = stationId !== STATION
  const trialDenied = '当前试建站已停用或无权访问，请重新读取站点。'
  const inspectionDenied = trial ? trialDenied : '当前身份无本站巡检权限。'
  const productionDenied = trial ? trialDenied : '当前身份无本站生产任务权限。'
  const tasksPath = `/${stationId}/tasks`
  let authorized = !trial
  const identity: Record<string, string> =
    token === undefined ? { 'X-Demo-Role': ROLE } : { Authorization: `Bearer ${token}` }

  function deadline(signal?: AbortSignal) {
    const limit = AbortSignal.timeout(10000)
    return signal ? AbortSignal.any([signal, limit]) : limit
  }

  function revoke(message: string): never {
    if (trial) {
      authorized = false
      onStations?.([])
    }
    throw new AccessDenied(message)
  }

  async function request(path: string, body?: string, signal?: AbortSignal, denied = inspectionDenied) {
    if (path && !authorized) throw new AccessDenied('请先重新核对站点。')
    const active = deadline(signal)
    active.throwIfAborted()
    const response = await send(`${base}/stations${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { ...identity, ...(body && { 'Content-Type': 'application/json' }) },
      body,
      signal: active,
      cache: 'no-store',
    })
    active.throwIfAborted()
    if (response.status === 409) {
      const details = await response.json().catch(() => null)
      if (typeof details?.error === 'string' && details.error.includes('流转资料不完整')) {
        throw new VersionConflict('任务的流转记录不完整，暂不能提交，请刷新核对。')
      }
      if (typeof details?.error === 'string' && details.error.includes('巡检项目不完整')) {
        throw new VersionConflict('派单时的巡检项目不完整，暂不能提交，请刷新核对。')
      }
      if (typeof details?.error === 'string' && details.error.includes('巡检照片原件')) {
        throw new VersionConflict('巡检照片原件缺失或与记录不符，请核实原件后刷新。')
      }
      if (path.startsWith(`${tasksPath}/`))
        throw new VersionConflict('任务版本已变更或取单依据不符，请刷新后核对最新记录。')
      throw new VersionConflict('任务版本已变更，请刷新后核对最新记录。')
    }
    if (response.status === 401) revoke('登录已失效，请重新登录。')
    if (response.status === 403) revoke(denied)
    if (path.includes('/production/') && [404, 405].includes(response.status)) {
      if (path.endsWith('/submissions'))
        throw new UnsupportedPhotos('该服务未提供生产照片提交或工单已变更。请先只读回查，原稿和本页选图已保留。')
      throw new Error(
        path.endsWith('/tasks')
          ? '当前服务未提供生产任务，请联系管理员核对版本。'
          : '未找到对应的生产工单或预审申请，请刷新核对。',
      )
    }
    if (response.status === 413) throw new Error('填报内容过大，请联系派单人拆分方案。')
    const data = await response.json()
    active.throwIfAborted()
    if (!response.ok) throw new Error(data?.error || '服务暂不可用，请稍后重试。')
    return data
  }

  async function checkStation(signal?: AbortSignal, denied = inspectionDenied) {
    try {
      const rows = await request('', undefined, signal, denied)
      signal?.throwIfAborted()
      const choices = stationChoices(rows, token === undefined)
      const station = choices.find(item => item.id === stationId)
      if (!station) throw new AccessDenied(denied)
      authorized = true
      onStations?.(choices)
      return station
    } catch (error) {
      signal?.throwIfAborted()
      onStations?.([])
      if (trial || error instanceof AccessDenied || error instanceof SyntaxError) {
        authorized = !trial
        if (!(error instanceof AccessDenied)) throw new AccessDenied('未能核实站点清单，请重新读取。')
      }
      throw error
    }
  }

  async function loadBoard(signal?: AbortSignal): Promise<Board> {
    const station = await checkStation(signal)
    const records = await request(tasksPath, undefined, signal)
    const invalid = '任务列表格式异常，请刷新。'
    if (!Array.isArray(records)) throw new InvalidTaskList(invalid)
    const tasks: Task[] = []
    const itemIssues: Board['itemIssues'] = []
    const ids = new Set<string>()
    let incompleteCount = 0
    for (const task of records) {
      const result = checkTask(task, stationId)
      if (result === 'invalid' || ids.has(task.id)) throw new InvalidTaskList(invalid)
      ids.add(task.id)
      if (result === 'retained') continue
      if (result === 'complete') tasks.push(task)
      else incompleteCount++
      if (result === 'items' || result === 'both') {
        itemIssues.push({ id: task.id, title: task.title, history: result === 'items' ? task.history : undefined })
      }
    }
    return { station: station.name, tasks, incompleteCount, itemIssues }
  }

  async function readWithdrawal(prior: Task, signal: AbortSignal) {
    if (prior.stationId !== stationId || !prior.planVersion || !unstarted(prior)) return
    try {
      const check = await request(`${tasksPath}/${encodeURIComponent(prior.id)}/withdrawal`, undefined, signal)
      return verifiedWithdrawal(check, prior)
    } catch (error) {
      signal.throwIfAborted()
      if (error instanceof AccessDenied) throw error
      // 旧服务可能没有原号核对入口。有效清单仍可使用，原号去向不作推断。
      return undefined
    }
  }

  async function readPhoto(task: Task, photo: PhotoRef, signal?: AbortSignal) {
    return checkedPhoto(task, photo, signal)
  }

  async function checkedPhoto(task: Task, photo: PhotoRef, signal?: AbortSignal, sent?: PhotoInput, prior?: string) {
    if (task.stationId !== stationId) throw new AccessDenied('不能查看其他站点的照片。')
    if (!isStationTask(task, stationId)) throw new Error('任务资料不完整，无法查看照片。')
    const matches = (ref: PhotoRef) => samePhoto(ref, photo)
    if (!task.photos?.some(matches) && !task.history.some(event => event.photos?.some(matches))) {
      throw new Error('该照片不属于本任务。')
    }
    const path = `evidence/${encodeURIComponent(task.id)}/${encodeURIComponent(photo.id)}`
    const key = `${base}/stations/${stationId}/${path}`
    const expected = photoDigest(task, photo.id) ?? prior
    const { blob, bytes, digest } = await downloadPhoto(path, photo, signal, expected)
    signal?.throwIfAborted()
    if (sent && 'dataUrl' in sent) {
      const original = atob(sent.dataUrl.slice(sent.dataUrl.indexOf(',') + 1))
      if (bytes.length !== original.length || bytes.some((value, i) => value !== original.charCodeAt(i)))
        throw new PhotoCheckFailed(task.id)
    } else await checkOriginal(blob, bytes, !!sent, signal)
    signal?.throwIfAborted()
    // 客户端按身份隔离。解码期间也可能完成另一笔读取，不能用迟到的响应覆盖先前的摘要。
    const known = digests.get(key)
    if (known && digest !== known) throw new Error('照片与本页先前读取的原件不符，请重新读取。')
    // 没有 Web Crypto 的旧环境仍可查看无摘要图片，但已读过又无法比对时不能确认沿用。
    if (sent && 'id' in sent && !known && digests.has(key)) throw new PhotoCheckFailed(task.id, true)
    digests.set(key, digest)
    return blob
  }

  async function downloadPhoto(path: string, photo: PhotoRef, signal?: AbortSignal, sha256?: string) {
    const active = deadline(signal)
    active.throwIfAborted()
    if (!authorized) throw new AccessDenied('请先重新核对站点。')
    const response = await send(`${base}/stations/${stationId}/${path}`, {
      headers: identity,
      signal: active,
      cache: 'no-store',
    })
    active.throwIfAborted()
    if (response.status === 401 || response.status === 403) revoke('当前身份无权查看照片。')
    if (!response.ok) throw new Error('照片暂不可用。')
    const blob = await response.blob()
    active.throwIfAborted()
    if (blob.type !== photo.mime || blob.size !== photo.size) throw new Error('照片与记录不符。')
    const content = await blob.arrayBuffer()
    active.throwIfAborted()
    const expected = response.headers.get('Content-Digest')
    let digest: string | undefined
    if (globalThis.crypto?.subtle) {
      const hash = await crypto.subtle.digest('SHA-256', content)
      active.throwIfAborted()
      const bytes = new Uint8Array(hash)
      const actual = btoa(String.fromCharCode(...bytes))
      if (expected !== null && expected !== `sha-256=:${actual}:`)
        throw new Error('照片摘要与本次下载不符，请重新读取。')
      digest = Array.from(bytes, n => n.toString(16).padStart(2, '0')).join('')
      if (sha256 !== undefined && digest !== sha256) throw new Error('照片原件与工单记录的摘要不符，请重新读取。')
    } else if (expected !== null || sha256 !== undefined) throw new Error('当前环境无法核对照片摘要。')
    return { blob, digest, bytes: new Uint8Array(content) }
  }

  // 引用先由 photoReceiptMatches 核对。按本次提交顺序独立取回每张原件，不能用预览或末轮照片替代。
  async function verifyNewPhotos(before: Task | number, sent: PhotoInput[], task: Task, signal?: AbortSignal) {
    signal?.throwIfAborted()
    if (!sent.length) return
    // 兼容只传版本号的旧调用。提交与重查均传入原任务，以便使用退回时已有的摘要。
    const refs = receiptPhotos(typeof before === 'number' ? before : before.version, task)
    const group = new AbortController()
    const active = signal ? AbortSignal.any([signal, group.signal]) : group.signal
    try {
      await Promise.all(
        sent.map(async (photo, index) => {
          const ref = refs?.[index]
          const retained = 'id' in photo
          if (!ref || (retained && photo.id !== ref.id)) throw new PhotoCheckFailed(task.id, retained)
          try {
            const prior = retained && typeof before !== 'number' ? photoDigest(before, ref.id) : undefined
            await checkedPhoto(task, ref, active, photo, prior)
          } catch (error) {
            if (error instanceof AccessDenied) throw error
            throw new PhotoCheckFailed(task.id, retained)
          }
        }),
      )
      active.throwIfAborted()
    } catch (error) {
      group.abort()
      signal?.throwIfAborted()
      throw error
    }
  }

  async function submitTask(
    task: Task,
    note: string,
    answers: Answer[] = [],
    photos: PhotoInput[] = [],
    signal?: AbortSignal,
    photoItems?: PhotoItems,
    execution?: InspectionExecution,
  ): Promise<Task> {
    if (task.stationId !== stationId) throw new AccessDenied('无法提交其他站点的任务。')
    if (!isStationTask(task, stationId)) throw new Error('任务资料不完整，无法提交，请刷新核对。')
    if (!editable(task)) throw new Error('当前任务只读。')
    const text = note.trim()
    if (!text || [...text].length > LIMIT) throw new Error('巡检结果需填写 1 至 1000 字。')
    const items = task.inspectionItems ?? []
    const entries = submissionAnswers(items, answers)
    const attachments = photoPayload(task.status === 'returned' ? (task.photos ?? []) : [], photos)
    const body = JSON.stringify({
      action: 'submit',
      note: text,
      version: task.version,
      taskRevision: task.taskRevision,
      answers: entries.length ? entries : undefined,
      photos: attachments.length ? attachments : undefined,
      inspectionRecord: recordForSubmit(items, attachments.length, photoItems, execution),
    })
    if (new TextEncoder().encode(body).length > 4 * 1024 * 1024) {
      throw new Error('填报内容过大，请联系派单人拆分方案。')
    }
    if (trial) await checkStation(signal)
    const result = await request(`${tasksPath}/${encodeURIComponent(task.id)}/actions`, body, signal)
    if (
      !isStationTask(result, stationId) ||
      result.id !== task.id ||
      result.planId !== task.planId ||
      result.planVersion !== task.planVersion ||
      !samePeriod(result, task) ||
      result.status !== 'submitted' ||
      result.version !== task.version + 1 ||
      !compatibleRevision(result, task) ||
      result.result !== text ||
      result.history[task.version]?.note !== text ||
      !sameAnswers(items, entries, result.answers) ||
      !sameAnswers(items, entries, result.history[task.version]?.answers) ||
      !samePhotoItems(photoItems, result.history[task.version]?.inspectionRecord?.photoItems) ||
      !sameExecution(execution, result.history[task.version]?.inspectionRecord) ||
      !photoReceiptMatches(task, attachments, result)
    ) {
      throw new VersionConflict('未能确认提交结果。服务可能已保存，请先刷新核对。')
    }
    await verifyNewPhotos(task, attachments, result, signal)
    return result
  }
  // 与巡检使用同一身份和请求时限，不在生产页面另存登录信息。
  async function productionRequest(
    route: 'tasks' | `tasks/${string}` | `requests/${string}`,
    signal: AbortSignal,
    body?: string,
    photo?: ProductionPhoto,
  ): Promise<unknown> {
    // 即使上次只有一站，也要在读取演示生产清单时发现新建、停用或重新启用的站点。
    if (onStations && (route === 'tasks' || (trial && body))) await checkStation(signal, productionDenied)
    if (photo) return (await downloadPhoto(`production/${route}`, photo, signal, photo.sha256)).blob
    return request(`/${stationId}/production/${route}`, body, signal, productionDenied)
  }
  // 清单、详情、回执和原图依据请求客户端绑定的站号核对，不从回包反推目标站。
  const bound: typeof productionRequest & { readonly stationId?: string } = Object.freeze(
    Object.assign(productionRequest, { stationId }),
  )
  const loadStation = (signal?: AbortSignal) => checkStation(signal, productionDenied)
  return { loadStation, loadBoard, readWithdrawal, submitTask, readPhoto, verifyNewPhotos, productionRequest: bound }
}

// 进入演示后才解析配置，非法值由入口提示，不在模块加载时抛错或改用另一套库。
export const { loadBoard, submitTask, readPhoto, verifyNewPhotos, productionRequest } = taskClient(
  '',
  undefined,
  (path, init) => fetch(demoBase() + path, { ...init, credentials: 'omit', redirect: 'error' }),
)
