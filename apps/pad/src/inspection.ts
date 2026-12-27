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
}

export interface Answer {
  itemId: string
  value: string | string[]
}

export type PhotoItems = (string | null)[]

export interface Report {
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
