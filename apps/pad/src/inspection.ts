import type { PhotoInput } from './photos'
import type { Task } from './tasks'

export interface InspectionItem {
  id: string
  standardId: string
  standardVersion: number
  standardName: string
  target: string
  name: string
  standard: string
  method: string
  inputType: 'text' | 'number' | 'choice' | 'multiChoice'
  options: string[]
  example: string
  photoMark?: boolean
  inspectionObject?: { kind: 'device'; id: string; name?: string } | { kind: 'area'; name: string }
}

export interface Answer {
  itemId: string
  value: string | string[]
}

export type PhotoItems = (string | null)[]

export interface InspectionExecution {
  start?: string
  end?: string
  objectCompletion?: { itemId: string; completed: boolean }[]
}

export type InspectionRecord = InspectionExecution & { photoItems?: PhotoItems }

export interface Report {
  execution?: InspectionExecution
  note: string
  answers: Answer[]
  photos?: PhotoInput[]
  photoItems?: PhotoItems
  missingPhotos?: number
  // 待补总数中，因跨版采用草稿而失效的旧图引用可改选当前照片。
  missingReferences?: number
}

export const inputLabels = { choice: '单选', multiChoice: '多选', number: '数字', text: '文本' }

export function validItems(items: InspectionItem[]) {
  return (
    Array.isArray(items) &&
    items.every(
      item =>
        item &&
        typeof item.id === 'string' &&
        item.id.trim().length > 0 &&
        [item.standardId, item.standardName, item.target, item.name, item.standard, item.method, item.example].every(
          field => typeof field === 'string',
        ) &&
        item.name.trim().length > 0 &&
        Number.isInteger(item.standardVersion) &&
        item.standardVersion > 0 &&
        typeof item.inputType === 'string' &&
        Object.hasOwn(inputLabels, item.inputType) &&
        Array.isArray(item.options) &&
        item.options.every(option => typeof option === 'string' && option.trim().length > 0) &&
        new Set(item.options).size === item.options.length &&
        ((item.inputType !== 'choice' && item.inputType !== 'multiChoice') || item.options.length > 0),
    ) &&
    new Set(items.map(item => item.id)).size === items.length
  )
}

// 草稿可以未填完或数字尚未输完，但不能混入别的任务的键或重复答案。
export function validDraftAnswers(items: InspectionItem[], answers: Answer[]) {
  if (!Array.isArray(answers)) return false
  const byId = new Map(items.map(item => [item.id, item]))
  return answers.every(answer => {
    const item = byId.get(answer?.itemId)
    if (!item) return false
    byId.delete(item.id)
    const value = answer.value
    if (item.inputType === 'multiChoice') {
      return (
        Array.isArray(value) &&
        value.every(option => item.options.includes(option)) &&
        new Set(value).size === value.length
      )
    }
    return typeof value === 'string' && (item.inputType !== 'choice' || item.options.includes(value))
  })
}

export function answerError(item: InspectionItem, value?: Answer['value']): string {
  if (item.inputType === 'multiChoice') {
    if (!Array.isArray(value) || !value.length) return '请至少选择一项'
    if (new Set(value).size !== value.length || !value.every(v => item.options.includes(v))) return '请核对多选结果'
    return ''
  }
  if (typeof value !== 'string' || !value.trim()) return item.inputType === 'choice' ? '请选择一项' : '请填写此项'
  if (item.inputType === 'choice' && !item.options.includes(value)) return '请选择列表中的选项'
  if (item.inputType === 'number' && !/^-?[0-9]{1,12}(?:\.[0-9]{1,6})?$/.test(value.trim())) {
    return '请输入普通十进制数，可带负号，整数最多 12 位，小数最多 6 位'
  }
  if (item.inputType === 'text' && [...value.trim()].length > 300) return '去除首尾空格后最多 300 字'
  return ''
}

// 按快照顺序提交。数字保留字符串精度，选项只接受快照原文。
export function submissionAnswers(items: InspectionItem[], answers: Answer[]) {
  if (!validDraftAnswers(items, answers)) throw new Error('项目编号或答案无效，请核对巡检项目。')
  const values = new Map(answers.map(answer => [answer.itemId, answer.value]))
  return items.map((item, index): Answer => {
    const value = values.get(item.id)
    const error = answerError(item, value)
    if (error || value === undefined) throw new Error(`第 ${index + 1} 项「${item.name}」${error}`)
    if (Array.isArray(value)) return { itemId: item.id, value: item.options.filter(option => value.includes(option)) }
    return { itemId: item.id, value: item.inputType === 'choice' ? value : value.trim() }
  })
}

export function sameAnswers(items: InspectionItem[], expected: Answer[], received: Answer[] = []) {
  try {
    return JSON.stringify(submissionAnswers(items, expected)) === JSON.stringify(submissionAnswers(items, received))
  } catch {
    return false
  }
}

// 新图按本页选图对象、沿用图按图号找回选择。显式改为整次巡检的空位也要保留。
export function selectedPhotoItems(task: Task, photos: PhotoInput[], report?: Report): PhotoItems {
  if (!photos.length) return []
  const last = task.history.filter(step => step.action === 'submit').at(-1)
  const previous = last?.photos ?? task.photos ?? []
  const links = last?.inspectionRecord?.photoItems
  return photos.map(photo => {
    const index =
      report?.photos?.findIndex(
        prior => prior === photo || ('id' in photo && 'id' in prior && prior.id === photo.id),
      ) ?? -1
    if (index >= 0 && report?.photoItems) return report.photoItems[index]
    if (!('id' in photo) || !Array.isArray(links) || links.length !== previous.length) return null
    const id = links[previous.findIndex(ref => ref.id === photo.id)]
    return task.inspectionItems?.some(item => item.id === id) ? id : null
  })
}

export function validPhotoItems(items: InspectionItem[], count: number, links?: PhotoItems) {
  if (links === undefined) return true
  return (
    Array.isArray(links) &&
    links.length === count &&
    links.every(id => id === null || items.some(item => item.id === id))
  )
}

export function photoRecord(items: InspectionItem[], count: number, links?: PhotoItems) {
  if (!validPhotoItems(items, count, links)) throw new Error('请按本次照片顺序核对巡检项目。')
  return links?.some(Boolean) ? { photoItems: links } : undefined
}

export function samePhotoItems(expected?: PhotoItems, actual?: PhotoItems) {
  if (!expected?.some(Boolean)) return actual === undefined || (Array.isArray(actual) && actual.every(id => id === null))
  return Array.isArray(actual) && expected.length === actual.length && expected.every((id, i) => id === actual[i])
}

// 同一标准版本下，设备按编号、区域按名称归组，只登记快照里的首项。
export function completionGroups(items: InspectionItem[]) {
  const seen = new Set<string>()
  return items.flatMap(item => {
    const owner = item.inspectionObject
    if (!owner || (owner.kind !== 'device' && owner.kind !== 'area')) return []
    const id = owner.kind === 'device' ? owner.id : owner.name
    if (!item.standardId.trim() || typeof id !== 'string' || !id.trim()) return []
    const key = JSON.stringify([item.standardId, item.standardVersion, owner.kind, id])
    if (seen.has(key)) return []
    seen.add(key)
    const name = owner.kind === 'device' && typeof owner.name === 'string' ? owner.name.trim() : ''
    const label = owner.kind === 'area' ? `区域 · ${id}` : `设备 · ${name && name !== id ? name + ' · ' : ''}${id}`
    const standard = `${item.standardName} · 第 ${item.standardVersion} 版 · ${item.standardId}`
    return [{ itemId: item.id, label, standard }]
  })
}

export function completionValues(value?: InspectionExecution) {
  const choices = new Map<string, boolean>()
  if (Array.isArray(value?.objectCompletion)) {
    for (const entry of value.objectCompletion) {
      if (typeof entry?.completed === 'boolean') choices.set(entry.itemId, entry.completed)
    }
  }
  return choices
}

export function toSeconds(value: string) {
  return value.length === 16 ? `${value}:00` : value
}

export function executionTimeError({ start, end }: InspectionExecution = {}) {
  if (!start && !end) return ''
  if (!start || !end) return '请同时填写实际开始和结束时间，或两项都留空。'
  for (const time of [toSeconds(start), toSeconds(end)]) {
    // 仅检查日历和时分秒，不按终端所在时区换算北京时间。
    const date = new Date(time + 'Z')
    if (
      !/^(?!0000)\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(time) ||
      !Number.isFinite(date.getTime()) ||
      date.toISOString().slice(0, 19) !== time
    )
      return '请核对实际执行日期和时间。'
  }
  return toSeconds(start) > toSeconds(end) ? '实际结束时间不能早于开始时间。' : ''
}

export function validDraftExecution(items: InspectionItem[], value?: InspectionExecution) {
  if (value === undefined) return true
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const { start, end, objectCompletion } = value
  if ((start !== undefined && typeof start !== 'string') || (end !== undefined && typeof end !== 'string')) return false
  if (objectCompletion === undefined) return true
  const available = new Set(completionGroups(items).map(group => group.itemId))
  return (
    Array.isArray(objectCompletion) &&
    objectCompletion.every(entry => typeof entry?.completed === 'boolean' && available.delete(entry.itemId))
  )
}

export function recordForSubmit(
  items: InspectionItem[],
  photoCount: number,
  links?: PhotoItems,
  execution: InspectionExecution = {},
): InspectionRecord | undefined {
  if (!validDraftExecution(items, execution)) throw new Error('请核对本次巡检执行记录。')
  const problem = executionTimeError(execution)
  if (problem) throw new Error(problem)
  const record: InspectionRecord = photoRecord(items, photoCount, links) ?? {}
  if (execution.start && execution.end) {
    record.start = toSeconds(execution.start)
    record.end = toSeconds(execution.end)
  }
  if (execution.objectCompletion?.length) {
    const choices = completionValues(execution)
    record.objectCompletion = completionGroups(items).flatMap(({ itemId }) => {
      const completed = choices.get(itemId)
      return completed === undefined ? [] : [{ itemId, completed }]
    })
  }
  return record.start || record.objectCompletion || record.photoItems ? record : undefined
}

export function sameExecution(expected?: InspectionExecution, actual?: InspectionExecution) {
  const entries = expected?.objectCompletion ?? []
  const received = actual?.objectCompletion ?? []
  const values = completionValues(actual)
  return (
    (expected?.start ? toSeconds(expected.start) : undefined) === actual?.start &&
    (expected?.end ? toSeconds(expected.end) : undefined) === actual?.end &&
    Array.isArray(received) &&
    entries.length === received.length &&
    entries.every(({ itemId, completed }) => values.get(itemId) === completed)
  )
}
