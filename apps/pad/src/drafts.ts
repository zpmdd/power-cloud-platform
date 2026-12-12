import { editable, isTask, LIMIT, ROLE, STATION, type Task } from './tasks'

const prefix = 'power-cloud-platform:pad:v1:' + ROLE + ':' + STATION + ':'

export interface Draft {
  task: Task
  note: string
  savedAt: string
  temporary?: boolean
}

// 仅缓存实际编辑过的任务，可在页面已加载但 API 暂不可用时继续填写。
export function readDrafts() {
  const drafts = new Map<string, Draft>()
  let warning = ''
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (!key?.startsWith(prefix)) continue
      try {
        const value: Draft = JSON.parse(localStorage.getItem(key)!)
        if (isTask(value?.task) && editable(value.task) && key === prefix + value.task.id
          && typeof value.note === 'string' && value.note.length <= LIMIT
          && Number.isFinite(Date.parse(value.savedAt))) {
          drafts.set(value.task.id, value)
        } else {
          warning = '部分本机草稿格式异常，未载入。'
        }
      } catch {
        warning = '部分本机草稿无法读取。'
      }
    }
  } catch {
    warning = '无法使用本机存储，关闭页面会丢失未提交的内容。'
  }
  return { drafts, warning }
}

export function writeDraft(task: Task, note: string): Draft {
  const draft = { task, note, savedAt: new Date().toISOString() }
  try {
    localStorage.setItem(prefix + task.id, JSON.stringify(draft))
    return draft
  } catch {
    return { ...draft, temporary: true }
  }
}

export function removeDraft(id: string): boolean {
  try {
    localStorage.removeItem(prefix + id)
    return true
  } catch {
    return false
  }
}
