import { demoDraftPrefix } from './api-base'
import { type Report, sameAnswers, validDraftAnswers } from './inspection'
import { MAX_PHOTOS, photoReceiptMatches, samePhoto } from './photos'
import { editable, isStationTask, LIMIT, ROLE, STATION, samePeriod, type Task } from './tasks'

function draftPrefix(scope?: string, stationId: string = STATION) {
  return scope === undefined
    ? `power-cloud-platform:pad:v1:${demoDraftPrefix()}${ROLE}:${stationId}:`
    : `power-cloud-platform:pad:account:v1:${encodeURIComponent(scope)}:`
}

function storage(scope?: string) {
  return scope === undefined ? localStorage : sessionStorage
}

// 账号草稿只保留表单、核对版本所需的任务字段及旧图引用。服务端附加的身份信息不随响应落盘。
const draftFields = [
  'task',
  'savedAt',
  'note',
  'answers',
  'itemId',
  'value',
  'photos',
  'missingPhotos',
  'missingReferences',
  'id',
  'stationId',
  'planId',
  'planVersion',
  'title',
  'status',
  'result',
  'version',
  'plannedDate',
  'plannedEndDate',
  'history',
  'at',
  'action',
  'role',
  'mime',
  'size',
  'sha256',
  'name',
  'inspectionItems',
  'itemsUnverified',
  'standardId',
  'standardVersion',
  'standardName',
  'target',
  'standard',
  'method',
  'inputType',
  'options',
  'example',
]

export interface Draft extends Report {
  task: Task
  savedAt: string
  revision?: string
  temporary?: boolean
  diverged?: boolean
}

// 不同页面可能在同一毫秒保存。用实际读写的存储内容判断是否仍是同一稿，不含新图原文。
const snapshots = new WeakMap<Draft, string>()

export function compatibleDraft(task: Task, draft: Draft) {
  const items = task.inspectionItems ?? []
  const saved = draft.task.inspectionItems ?? []
  return (
    task.stationId === draft.task.stationId &&
    task.id === draft.task.id &&
    samePeriod(task, draft.task) &&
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

// 仅匹配流转、文字和引用。清稿前还须按本轮编号读取全部照片，核对新图字节和已有摘要。
export function confirmed(task: Task, draft: Draft) {
  const event = task.history[draft.task.version]
  return (
    !draft.diverged &&
    compatibleDraft(task, draft) &&
    task.version > draft.task.version &&
    event?.action === 'submit' &&
    event.note === draft.note.trim() &&
    !draft.missingPhotos &&
    photoReceiptMatches(draft.task, draft.photos ?? [], task) &&
    sameAnswers(draft.task.inspectionItems ?? [], draft.answers, event.answers)
  )
}

// 任务退回后只允许保留最近一次提交中的引用。
export function adoptReport(task: Task, draft: Draft): Report {
  const { note, answers, photos = [], missingPhotos = 0 } = draft
  const available = photos.filter(photo => {
    if (!('id' in photo)) return true
    const kept = draft.task.photos?.find(ref => ref.id === photo.id)
    return kept && task.photos?.some(ref => samePhoto(kept, ref))
  })
  const expired = photos.length - available.length
  return {
    note, answers, photos: available,
    missingPhotos: missingPhotos + expired,
    missingReferences: (draft.missingReferences ?? 0) + expired || undefined,
  }
}

function validSavedPhotos(draft: Draft) {
  const { photos = [], missingPhotos = 0, missingReferences = 0 } = draft
  if (
    !Array.isArray(photos) ||
    !Number.isInteger(missingPhotos) ||
    missingPhotos < 0 ||
    !Number.isInteger(missingReferences) ||
    missingReferences < 0 ||
    missingReferences > missingPhotos ||
    photos.length + missingPhotos > MAX_PHOTOS
  )
    return false
  const prior = new Set(draft.task.photos?.map(ref => ref.id))
  return photos.every(photo => photo && 'id' in photo && Object.keys(photo).length === 1 && prior.delete(photo.id))
}

// 仅缓存实际编辑过的任务，可在页面已加载但 API 暂不可用时继续填写。
export function readDrafts(verified?: { scope?: string; stationId?: string; tasks: Task[] }) {
  const drafts = new Map<string, Draft>()
  const missing = new Set<string>()
  let warning = ''
  try {
    const stationId = verified?.scope === undefined ? (verified?.stationId ?? STATION) : STATION
    const store = storage(verified?.scope)
    const base = draftPrefix(verified?.scope, stationId)
    // 账号和演示试建站只按本站已核实的完整任务号读取。
    const keys = verified
      ? verified.tasks.filter(task => task.stationId === stationId).map(task => base + task.id)
      : Array.from({ length: store.length }, (_, index) => store.key(index))
    for (const key of keys) {
      if (!key?.startsWith(base)) continue
      try {
        const raw = store.getItem(key)
        if (raw === null) {
          missing.add(key.slice(base.length))
          continue
        }
        const value: Draft = JSON.parse(raw)
        if (
          isStationTask(value?.task, stationId) &&
          editable(value.task) &&
          key === base + value.task.id &&
          typeof value.note === 'string' &&
          value.note.length <= LIMIT &&
          validDraftAnswers(value.task.inspectionItems ?? [], value.answers ?? []) &&
          validSavedPhotos(value) &&
          Number.isFinite(Date.parse(value.savedAt))
        ) {
          const draft = { ...value, answers: value.answers ?? value.task.answers ?? [] }
          snapshots.set(draft, raw)
          drafts.set(value.task.id, draft)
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
  return { drafts, warning, missing }
}

export function writeDraft(task: Task, report: Report, previous?: Draft, scope?: string): Draft {
  const { note, answers, photos = [], missingPhotos = 0, missingReferences } = report
  const draft = { task, note, answers, photos, missingPhotos, missingReferences, savedAt: new Date().toISOString() }
  return saveDraft(draft, previous, scope)
}

// 演示页断网重开时仅有草稿。刷新发现核对标记变化时，原样保留输入、照片选择和编辑时间。
export function syncDemoNotice(task: Task, draft: Draft): Draft {
  if (
    draft.temporary ||
    task.itemsUnverified === draft.task.itemsUnverified ||
    task.version !== draft.task.version ||
    !compatibleDraft(task, draft)
  )
    return draft
  const updated = { ...draft, task: { ...draft.task, itemsUnverified: task.itemsUnverified } }
  return saveDraft(updated, draft)
}

export function checkDraft(task: Task, previous?: Draft, scope?: string) {
  if (previous?.diverged) return 'changed'
  try {
    const expected = previous && snapshots.get(previous)
    const raw = storage(scope).getItem(draftPrefix(scope, task.stationId) + task.id)
    return raw === (expected ?? null) ? 'same' : 'changed'
  } catch {
    return 'unavailable'
  }
}

function saveDraft(draft: Draft, previous?: Draft, scope?: string): Draft {
  const { task, photos = [], missingPhotos = 0 } = draft
  // 新图只留在当前页面内存。持久化仅记需要重选的张数和已提交的引用。
  const selected = photos.flatMap(photo => ('id' in photo ? [{ id: photo.id }] : []))
  try {
    const status = checkDraft(task, previous, scope)
    if (status === 'changed') return { ...draft, temporary: true, diverged: true }
    if (status === 'same') {
      // 同毫秒换成等量新图时张数不变。演示稿每次编辑换版，只同步派单提示时沿用原版。
      if (scope === undefined) draft.revision ??= crypto.getRandomValues(new Uint32Array(4)).join('-')
      const stored = { ...draft, photos: selected, missingPhotos: missingPhotos + photos.length - selected.length }
      const raw = JSON.stringify(stored, scope === undefined ? undefined : draftFields)
      storage(scope).setItem(draftPrefix(scope, task.stationId) + task.id, raw)
      snapshots.set(draft, raw)
      return draft
    }
  } catch {
    // 和读取失败一样，只保留在本页。
  }
  // 存储恢复后，仅允许在本页上次成功读写的稿件上续写。
  draft.temporary = true
  const expected = previous && snapshots.get(previous)
  if (expected !== undefined) snapshots.set(draft, expected)
  return draft
}

export function removeDraft(expected: Draft, stationId: string, scope?: string) {
  try {
    if (expected.task.stationId !== stationId) return 'failed'
    if (expected.diverged) return 'changed'
    const store = storage(scope)
    const key = draftPrefix(scope, stationId) + expected.task.id
    const raw = store.getItem(key)
    if (raw === null) return 'removed'
    if (raw !== snapshots.get(expected)) return 'changed'
    store.removeItem(key)
    const remaining = store.getItem(key)
    if (remaining === null) return 'removed'
    return remaining === raw ? 'failed' : 'changed'
  } catch {
    return 'failed'
  }
}
