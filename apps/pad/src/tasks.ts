import {
  type Answer,
  type InspectionItem,
  sameAnswers,
  submissionAnswers,
  validDraftAnswers,
  validItems,
} from './inspection'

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
  planVersion?: number
  inspectionItems?: InspectionItem[]
  answers?: Answer[]
  history: { action: keyof typeof actions; role: string; at: string; note: string; answers?: Answer[] }[]
}

export interface Board {
  station: string
  tasks: Task[]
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
    (t.plannedDate === undefined || /^\d{4}-\d{2}-\d{2}$/.test(t.plannedDate)) &&
    (t.planVersion === undefined || (Number.isInteger(t.planVersion) && t.planVersion > 0)) &&
    (t.inspectionItems === undefined || validItems(t.inspectionItems)) &&
    (t.answers === undefined || validDraftAnswers(t.inspectionItems ?? [], t.answers)) &&
    Array.isArray(t.history) &&
    t.history.length > 0 &&
    t.history.every(
      event =>
        event &&
        Object.hasOwn(actions, event.action) &&
        typeof event.note === 'string' &&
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

  async function submitTask(task: Task, note: string, answers: Answer[] = []): Promise<Task> {
    if (task.stationId !== STATION) throw new AccessDenied('无法提交其他站点的任务。')
    if (!editable(task)) throw new Error('当前任务只读。')
    const text = note.trim()
    if (!text || [...text].length > LIMIT) throw new Error('巡检结果需填写 1 至 1000 字。')
    const items = task.inspectionItems ?? []
    const entries = submissionAnswers(items, answers)
    const body = JSON.stringify({
      action: 'submit',
      note: text,
      version: task.version,
      answers: entries.length ? entries : undefined,
    })
    if (new TextEncoder().encode(body).length > 1024 * 1024) {
      throw new Error('填报内容过大，请联系派单人拆分方案。')
    }
    const result = await request(`${tasksPath}/${encodeURIComponent(task.id)}/actions`, body)
    if (
      !isTask(result) ||
      result.id !== task.id ||
      result.status !== 'submitted' ||
      result.version !== task.version + 1 ||
      result.result !== text ||
      !sameAnswers(items, entries, result.answers) ||
      !sameAnswers(items, entries, result.history[task.version]?.answers)
    ) {
      throw new Error('未能确认提交结果，请刷新核对。')
    }
    return result
  }
  return { loadBoard, submitTask }
}

export const { loadBoard, submitTask } = taskClient('http://127.0.0.1:8100/api')
