import { type Report, sameAnswers, validDraftAnswers } from './inspection'
import { MAX_PHOTOS, photosMatch } from './photos'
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
    task.plannedDate === draft.task.plannedDate &&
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
    !draft.missingPhotos &&
    photosMatch(draft.photos ?? [], event.photos) &&
    sameAnswers(draft.task.inspectionItems ?? [], draft.answers, event.answers)
  )
}

// 任务退回后只允许保留最近一次提交中的引用。
export function adoptReport(task: Task, draft: Draft): Report {
  const { note, answers, photos = [], missingPhotos = 0 } = draft
  const available = photos.filter(photo => !('id' in photo) || task.photos?.some(ref => ref.id === photo.id))
  return { note, answers, photos: available, missingPhotos: missingPhotos + photos.length - available.length }
}

function validSavedPhotos(draft: Draft) {
  const { photos = [], missingPhotos = 0 } = draft
  if (
    !Array.isArray(photos) ||
    !Number.isInteger(missingPhotos) ||
    missingPhotos < 0 ||
    photos.length + missingPhotos > MAX_PHOTOS
  )
    return false
  const prior = new Set(draft.task.photos?.map(ref => ref.id))
  return photos.every(photo => photo && 'id' in photo && Object.keys(photo).length === 1 && prior.delete(photo.id))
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
          validSavedPhotos(value) &&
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
  const { note, answers, photos = [], missingPhotos = 0 } = report
  const draft = { task, note, answers, photos, missingPhotos, savedAt: new Date().toISOString() }
  // 新图只留在当前页面内存。持久化仅记需要重选的张数和已提交的引用。
  const selected = photos.flatMap(photo => ('id' in photo ? [{ id: photo.id }] : []))
  const stored = { ...draft, photos: selected, missingPhotos: missingPhotos + photos.length - selected.length }
  try {
    localStorage.setItem(prefix + task.id, JSON.stringify(stored))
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
