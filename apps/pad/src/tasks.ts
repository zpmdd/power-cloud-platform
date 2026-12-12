import {
  type Answer,
  type InspectionItem,
  sameAnswers,
  submissionAnswers,
  validDraftAnswers,
  validItems,
} from './inspection'
import { type PhotoInput, type PhotoRef, photoPayload, photosMatch, validPhotoRefs } from './photos'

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
  submit: '提交结果',
  return: '审核退回',
  archive: '审核归档',
}

export interface Task {
  id: string
  stationId: string
  planId: string
  title: string
  status: keyof typeof labels
  result: string
  version: number
  plannedDate?: string
  plannedEndDate?: string
  planVersion?: number
  inspectionItems?: InspectionItem[]
  answers?: Answer[]
  photos?: PhotoRef[]
  history: {
    action: keyof typeof actions
    role: string
    at: string
    note: string
    answers?: Answer[]
    photos?: PhotoRef[]
  }[]
}

export interface Board {
  station: string
  tasks: Task[]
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

export function samePeriod(a: Task, b: Task) {
  return a.plannedDate === b.plannedDate && (a.plannedEndDate ?? a.plannedDate) === (b.plannedEndDate ?? b.plannedDate)
}

export function isTask(t: Task | null): t is Task {
  return (
    !!t &&
    t.stationId === STATION &&
    typeof t.id === 'string' &&
    t.id.length > 0 &&
    typeof t.title === 'string' &&
    typeof t.result === 'string' &&
    Number.isInteger(t.version) &&
    t.version > 0 &&
    Object.hasOwn(labels, t.status) &&
    (t.plannedDate === undefined || isDay(t.plannedDate)) &&
    (t.plannedEndDate === undefined ||
      (t.plannedDate !== undefined &&
        t.planVersion !== undefined &&
        isDay(t.plannedEndDate) &&
        t.plannedEndDate >= t.plannedDate)) &&
    (t.planVersion === undefined || (Number.isInteger(t.planVersion) && t.planVersion > 0)) &&
    (t.inspectionItems === undefined || validItems(t.inspectionItems)) &&
    (t.answers === undefined || validDraftAnswers(t.inspectionItems ?? [], t.answers)) &&
    validPhotoRefs(t.photos) &&
    Array.isArray(t.history) &&
    t.history.length > 0 &&
    t.history.every(
      event =>
        event &&
        Object.hasOwn(actions, event.action) &&
        typeof event.note === 'string' &&
        validPhotoRefs(event.photos) &&
        (event.answers === undefined || validDraftAnswers(t.inspectionItems ?? [], event.answers)) &&
        typeof event.at === 'string' &&
        Number.isFinite(Date.parse(event.at)),
    )
  )
}

export const editable = (task: Task) => task.status === 'assigned' || task.status === 'returned'

const order = { returned: 0, assigned: 1, submitted: 2, archived: 3 }
export function prioritize(tasks: Task[]) {
  return [...tasks].sort((a, b) => order[a.status] - order[b.status])
}

const localTime = new Intl.DateTimeFormat('zh-CN', {
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'Asia/Shanghai',
  hourCycle: 'h23',
})
export function stamp(date: string) {
  return localTime.format(new Date(date))
}

const localDate = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  timeZone: 'Asia/Shanghai',
})

export function dispatchDate(task: Task) {
  return localDate.format(new Date(task.history[0].at)).replaceAll('/', '-')
}

const tasksPath = `/${STATION}/tasks`

export class VersionConflict extends Error {}
export class AccessDenied extends Error {}

// 两种模式复用任务契约，身份由调用端提供，互不降级。
export function taskClient(base: string, token?: string) {
  const identity: Record<string, string> =
    token === undefined ? { 'X-Demo-Role': ROLE } : { Authorization: `Bearer ${token}` }

  async function request(path: string, body?: string) {
    const response = await fetch(`${base}/stations${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { ...identity, ...(body && { 'Content-Type': 'application/json' }) },
      body,
      signal: AbortSignal.timeout(10000),
      cache: 'no-store',
    })
    if (response.status === 409) throw new VersionConflict('任务版本已变更，请刷新后核对最新记录。')
    if (response.status === 401) throw new AccessDenied('登录已失效，请重新登录。')
    if (response.status === 403) throw new AccessDenied('当前身份无本站巡检权限。')
    if (response.status === 413) throw new Error('填报内容过大，请联系派单人拆分方案。')
    const data = await response.json()
    if (!response.ok) throw new Error(data?.error || '服务暂不可用，请稍后重试。')
    return data
  }

  async function loadBoard(): Promise<Board> {
    const stations: { id: string; name: string }[] = await request('')
    const station = stations.find(item => item.id === STATION)
    if (!station) throw new AccessDenied('当前身份无本站巡检权限。')
    const tasks = await request(tasksPath)
    if (!Array.isArray(tasks) || !tasks.every(isTask)) throw new Error('任务列表格式异常，请刷新。')
    return { station: station.name, tasks }
  }

  async function readPhoto(task: Task, photo: PhotoRef, signal?: AbortSignal) {
    if (task.stationId !== STATION) throw new AccessDenied('不能查看其他站点的照片。')
    const matches = (ref: PhotoRef) => ref.id === photo.id
    if (!task.photos?.some(matches) && !task.history.some(event => event.photos?.some(matches))) {
      throw new Error('该照片不属于本任务。')
    }
    const response = await fetch(
      `${base}/stations/${STATION}/evidence/${encodeURIComponent(task.id)}/${encodeURIComponent(photo.id)}`,
      {
        headers: identity,
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(10000)]) : AbortSignal.timeout(10000),
        cache: 'no-store',
      },
    )
    if (response.status === 401 || response.status === 403) throw new AccessDenied('当前身份无权查看照片。')
    if (!response.ok) throw new Error('照片暂不可用。')
    const blob = await response.blob()
    if (blob.type !== photo.mime || blob.size !== photo.size) throw new Error('照片与记录不符。')
    return blob
  }

  async function submitTask(
    task: Task,
    note: string,
    answers: Answer[] = [],
    photos: PhotoInput[] = [],
  ): Promise<Task> {
    if (task.stationId !== STATION) throw new AccessDenied('无法提交其他站点的任务。')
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
      answers: entries.length ? entries : undefined,
      photos: attachments.length ? attachments : undefined,
    })
    if (new TextEncoder().encode(body).length > 4 * 1024 * 1024) {
      throw new Error('填报内容过大，请联系派单人拆分方案。')
    }
    const result = await request(`${tasksPath}/${encodeURIComponent(task.id)}/actions`, body)
    if (
      !isTask(result) ||
      result.id !== task.id ||
      result.planId !== task.planId ||
      result.planVersion !== task.planVersion ||
      !samePeriod(result, task) ||
      result.status !== 'submitted' ||
      result.version !== task.version + 1 ||
      result.result !== text ||
      !sameAnswers(items, entries, result.answers) ||
      !sameAnswers(items, entries, result.history[task.version]?.answers) ||
      !photosMatch(photos, result.photos) ||
      !photosMatch(photos, result.history[task.version]?.photos) ||
      result.photos?.some((ref, index) => ref.id !== result.history[task.version]?.photos?.[index].id)
    ) {
      throw new Error('未能确认提交结果，请刷新核对。')
    }
    return result
  }
  return { loadBoard, submitTask, readPhoto }
}

export const { loadBoard, submitTask, readPhoto } = taskClient('http://127.0.0.1:8100/api')
