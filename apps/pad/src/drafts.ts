import { demoDraftPrefix } from './api-base'
import {
  type Answer,
  type Report,
  sameAnswers,
  sameExecution,
  samePhotoItems,
  selectedPhotoItems,
  validDraftAnswers,
  validDraftExecution,
  validPhotoItems,
} from './inspection'
import { MAX_PHOTOS, type PhotoRef, photoReceiptMatches, samePhoto } from './photos'
import { compatibleRevision, editable, isStationTask, LIMIT, ROLE, STATION, samePeriod, type Task } from './tasks'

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
  'photoMark',
  'photoItems',
  'inspectionRecord',
  'inspectionObject',
  'kind',
  'execution',
  'start',
  'end',
  'objectCompletion',
  'completed',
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
  'taskRevision',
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

function sameItems(task: Task, draft: Draft) {
  const items = task.inspectionItems ?? []
  const saved = draft.task.inspectionItems ?? []
  return (
    task.stationId === draft.task.stationId &&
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

// 旧记录可能只有部分答案，不能按一份待提交的完整表单校验。答案按项目比对，照片保留顺序。
function sameRecordedAnswers(a: Answer[] = [], b: Answer[] = []) {
  if (a.length !== b.length) return false
  if (!a.length) return true
  const values = new Map(b.map(answer => [answer.itemId, answer.value]))
  return a.every(({ itemId, value }) => {
    const other = values.get(itemId)
    return Array.isArray(value)
      ? Array.isArray(other) && value.length === other.length && value.every(option => other.includes(option))
      : value === other
  })
}

function samePhotos(a: PhotoRef[] = [], b: PhotoRef[] = []) {
  return a.length === b.length && a.every((photo, index) => samePhoto(photo, b[index]))
}

function sameHistory(task: Task, saved: Task) {
  if (task.version < saved.version) return false
  // 同版核对当前结果。版本推进后，顶层已是新结果，只比较原提交轮仍有记录的字段。
  if (task.version === saved.version) {
    if (
      task.result !== saved.result ||
      !sameRecordedAnswers(saved.answers, task.answers) ||
      !samePhotos(saved.photos, task.photos)
    )
      return false
  } else if (saved.status === 'returned') {
    const prior = task.history[saved.version - 2]
    if (
      saved.result !== prior?.note ||
      (saved.answers && prior.answers && !sameRecordedAnswers(saved.answers, prior.answers)) ||
      (saved.photos && prior.photos && !samePhotos(saved.photos, prior.photos))
    )
      return false
  }
  return saved.history.every((entry, index) => {
    const step = task.history[index]
    return (
      entry.action === step?.action &&
      entry.role === step.role &&
      entry.at === step.at &&
      entry.note === step.note &&
      (entry.action !== 'reschedule' ||
        (step.action === 'reschedule' && samePeriod(entry.before, step.before) && samePeriod(entry.after, step.after))) &&
      sameRecordedAnswers(entry.answers, step.answers) &&
      samePhotos(entry.photos, step.photos)
    )
  })
}

function recordMismatch(task: Task, draft: Draft) {
  if (!samePeriod(task, draft.task)) return '计划日期已变更'
  // 即使又调回了原日期，旧稿也只属于调期前的版本。
  if (task.history[draft.task.version]?.action === 'reschedule') return '计划曾调整'
  if (!sameItems(task, draft)) return '巡检项目已变更'
  if (!sameHistory(task, draft.task)) return '办理记录已变更'
}

// 归档清单可能不再出具取单依据。只允许按原历史核对照片，不据此确认回执。
export function canCompareOriginals(task: Task, draft: Draft) {
  return !recordMismatch(task, draft) && photoReceiptMatches(draft.task, draft.photos ?? [], task)
}

export function draftMismatch(task: Task, draft: Draft) {
  const mismatch = recordMismatch(task, draft)
  if (mismatch) return mismatch
  if (!compatibleRevision(task, draft.task))
    return task.status === 'archived' && !task.taskRevision ? '归档记录未提供取单依据' : '取单依据不符'
}

export function compatibleDraft(task: Task, draft: Draft) {
  return !draftMismatch(task, draft)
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
    samePhotoItems(draft.photoItems, event.inspectionRecord?.photoItems) &&
    sameExecution(draft.execution, event.inspectionRecord) &&
    photoReceiptMatches(draft.task, draft.photos ?? [], task) &&
    sameAnswers(draft.task.inspectionItems ?? [], draft.answers, event.answers) &&
    (!task.answers ||
      task.history.slice(draft.task.version + 1).some(step => step.action === 'submit') ||
      sameRecordedAnswers(event.answers, task.answers))
  )
}

// 跨轮采用草稿时，时间和对象完成状态由本轮重新登记；照片只允许保留最近一次提交中的引用。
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
    photoItems: selectedPhotoItems(task, available, draft),
    missingPhotos: missingPhotos + expired,
    missingReferences: (draft.missingReferences ?? 0) + expired || undefined,
  }
}

function validSavedPhotos(draft: Draft) {
  const { photos = [], missingPhotos = 0, missingReferences = 0 } = draft
  if (
    !Array.isArray(photos) ||
    !validPhotoItems(draft.task.inspectionItems ?? [], photos.length, draft.photoItems) ||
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

// 账号草稿不存调期前后日期。仅从已核准的同一单、同一版次事件取回，保留草稿自己的计划、版本和结果。
export function readDraftPlan(saved: Task, current: Task) {
  if (
    saved.stationId !== current.stationId ||
    saved.id !== current.id ||
    saved.planId !== current.planId ||
    saved.planVersion !== current.planVersion ||
    saved.version > current.version ||
    !Array.isArray(saved.history) ||
    saved.history[1]?.action !== 'reschedule' ||
    Object.hasOwn(saved.history[1], 'before')
  )
    return saved
  const history = saved.history.map((event, index) => {
    const source = current.history[index]
    return event?.action === 'reschedule' &&
      source?.action === 'reschedule' &&
      !Object.hasOwn(event, 'before') &&
      !Object.hasOwn(event, 'after') &&
      event.role === source.role &&
      event.at === source.at &&
      event.note === source.note
      ? { ...event, before: source.before, after: source.after }
      : event
  })
  return { ...saved, workYear: saved.workYear ?? current.workYear, history }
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
        if (verified?.scope !== undefined && value?.task?.history?.[1]?.action === 'reschedule') {
          const current = verified.tasks.find(task => task.id === value.task.id && task.stationId === stationId)
          if (current) value.task = readDraftPlan(value.task, current)
        }
        if (
          isStationTask(value?.task, stationId) &&
          editable(value.task) &&
          key === base + value.task.id &&
          typeof value.note === 'string' &&
          value.note.length <= LIMIT &&
          validDraftAnswers(value.task.inspectionItems ?? [], value.answers ?? []) &&
          validSavedPhotos(value) &&
          validDraftExecution(value.task.inspectionItems ?? [], value.execution) &&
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
  const draft = {
    task, note, answers, photos, photoItems: report.photoItems, execution: report.execution,
    missingPhotos, missingReferences, savedAt: new Date().toISOString(),
  }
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
  if (previous && (previous.diverged || !compatibleDraft(task, previous))) return 'changed'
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
      const stored = {
        ...draft,
        photos: selected,
        photoItems: selected.length ? draft.photoItems?.filter((_, index) => 'id' in photos[index]) : undefined,
        missingPhotos: missingPhotos + photos.length - selected.length,
      }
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
