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
  history: { action: keyof typeof actions; role: string; at: string; note: string }[]
}

export interface Board {
  station: string
  tasks: Task[]
}

export function isTask(t: Task | null): t is Task {
  return !!t && t.stationId === STATION && typeof t.id === 'string' && t.id.length > 0
    && typeof t.title === 'string' && typeof t.result === 'string'
    && Number.isInteger(t.version) && t.version > 0 && Object.hasOwn(labels, t.status)
    && Array.isArray(t.history) && t.history.length > 0 && t.history.every(event =>
      event && Object.hasOwn(actions, event.action) && typeof event.note === 'string'
      && typeof event.at === 'string' && Number.isFinite(Date.parse(event.at)))
}

export const editable = (task: Task) => task.status === 'assigned' || task.status === 'returned'

const order = { returned: 0, assigned: 1, submitted: 2, archived: 3 }
export function prioritize(tasks: Task[]) {
  return [...tasks].sort((a, b) => order[a.status] - order[b.status])
}

const localTime = new Intl.DateTimeFormat('zh-CN', {
  month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  timeZone: 'Asia/Shanghai', hourCycle: 'h23',
})
export function stamp(date: string) {
  return localTime.format(new Date(date))
}

const base = 'http://127.0.0.1:8100/api/stations'
const tasksPath = '/' + STATION + '/tasks'

async function request(path: string, body?: object) {
  const response = await fetch(base + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'X-Demo-Role': ROLE, ...(body && { 'Content-Type': 'application/json' }) },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
    cache: 'no-store',
  })
  if (response.status === 409) throw new Error('任务版本已变更，请刷新后核对最新记录。')
  const data = await response.json()
  if (!response.ok) throw new Error(data?.error || '服务暂不可用，请稍后重试。')
  return data
}

export async function loadBoard(): Promise<Board> {
  const stations: { id: string; name: string }[] = await request('')
  const station = stations.find(item => item.id === STATION)
  if (!station) throw new Error('当前角色无该站点的巡检权限。')
  const tasks = await request(tasksPath)
  if (!Array.isArray(tasks) || !tasks.every(isTask)) throw new Error('任务列表格式异常，请刷新。')
  return { station: station.name, tasks }
}

export async function submitTask(task: Task, note: string): Promise<Task> {
  const result = await request(tasksPath + '/' + encodeURIComponent(task.id) + '/actions', {
    action: 'submit', note: note.trim(), version: task.version,
  })
  if (!isTask(result) || result.id !== task.id || result.status !== 'submitted'
    || result.version !== task.version + 1 || result.result !== note.trim()) {
    throw new Error('未能确认提交结果，请刷新核对。')
  }
  return result
}
