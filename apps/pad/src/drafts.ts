import { type Report, sameAnswers, validDraftAnswers } from './inspection'
import { editable, isTask, LIMIT, ROLE, STATION, type Task } from './tasks'

const prefix = `power-cloud-platform:pad:v1:${ROLE}:${STATION}:`

export interface Draft extends Report {
  task: Task
  savedAt: string
  temporary?: boolean
}

export function compatibleDraft(task: Task, draft: Draft) {
  const items = task.inspectionItems ?? []
  const saved = draft.task.inspectionItems ?? []
  return (
    task.id === draft.task.id &&
    task.planId === draft.task.planId &&
    task.planVersion === draft.task.planVersion &&
    items.length === saved.length &&
    items.every((item, index) => {
      const prior = saved[index]
      return (
        item.id === prior.id &&
        item.standardId === prior.standardId &&
        item.standardVersion === prior.standardVersion &&
        item.inputType === prior.inputType &&
        item.options.length === prior.options.length &&
        item.options.every((option, i) => option === prior.options[i])
      )
    })
  )
}

export function confirmed(task: Task, draft: Draft) {
  const event = task.history[draft.task.version]
  return (
    compatibleDraft(task, draft) &&
    task.version > draft.task.version &&
    event?.action === 'submit' &&
    event.note === draft.note.trim() &&
    sameAnswers(draft.task.inspectionItems ?? [], draft.answers, event.answers)
  )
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
        const value: Draft = JSON.parse(localStorage.getItem(key) ?? 'null')
        if (
          isTask(value?.task) &&
          editable(value.task) &&
          key === prefix + value.task.id &&
          typeof value.note === 'string' &&
          value.note.length <= LIMIT &&
          validDraftAnswers(value.task.inspectionItems ?? [], value.answers ?? []) &&
          Number.isFinite(Date.parse(value.savedAt))
        ) {
          drafts.set(value.task.id, { ...value, answers: value.answers ?? value.task.answers ?? [] })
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

export function writeDraft(task: Task, report: Report): Draft {
  const draft = { task, note: report.note, answers: report.answers, savedAt: new Date().toISOString() }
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
