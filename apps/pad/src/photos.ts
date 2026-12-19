import type { Task } from './tasks'

export interface PhotoRef {
  id: string
  name: string
  mime: 'image/png' | 'image/jpeg'
  size: number
  sha256?: string
}

export interface NewPhoto {
  name: string
  dataUrl: string
}

export type PhotoInput = NewPhoto | { id: string }

export const MAX_PHOTOS = 3
export const MAX_BYTES = 512 * 1024

export function validPhotoRefs(refs: PhotoRef[] | undefined) {
  if (refs === undefined) return true
  return (
    Array.isArray(refs) &&
    refs.length <= MAX_PHOTOS &&
    refs.every(
      ref =>
        ref &&
        typeof ref.id === 'string' &&
        ref.id.trim().length > 0 &&
        typeof ref.name === 'string' &&
        ref.name.trim().length > 0 &&
        (ref.mime === 'image/png' || ref.mime === 'image/jpeg') &&
        Number.isInteger(ref.size) &&
        ref.size > 0 &&
        ref.size <= MAX_BYTES &&
        (ref.sha256 === undefined || (typeof ref.sha256 === 'string' && /^[a-f0-9]{64}$/.test(ref.sha256))) &&
        !('dataUrl' in ref),
    ) &&
    new Set(refs.map(ref => ref.id)).size === refs.length
  )
}

// 新巡检图的每处引用均有摘要。旧服务的图号及生产附图另按原约定校验。
const needsDigest = (photo: PhotoRef) => /^[0-9a-f]{12}8[0-9a-f]{19}$/.test(photo.id)

export function validTaskPhotos(refs: PhotoRef[] | undefined) {
  return validPhotoRefs(refs) && !refs?.some(ref => !ref.sha256 && needsDigest(ref))
}

export function samePhoto(a: PhotoRef, b: PhotoRef) {
  return (
    a.id === b.id &&
    a.name === b.name &&
    a.mime === b.mime &&
    a.size === b.size &&
    (!a.sha256 || !b.sha256 || a.sha256 === b.sha256)
  )
}

// 旧服务没有历史摘要。仅一处带摘要时也不能因另一处省略而跳过核对。
export function photoDigest(task: Task, id: string) {
  for (const group of [task, ...task.history]) {
    const digest = group.photos?.find(ref => ref.id === id)?.sha256
    if (digest) return digest
  }
}

function sameGroup(a: PhotoRef[], b: PhotoRef[]) {
  return a.length === b.length && a.every((photo, index) => samePhoto(photo, b[index]))
}

// 旧单可能只记录一处附图。两处齐备时逐位比对，显式空数组也表示一次选择。
export function consistentPhotos(photos: PhotoRef[] | undefined, history: Task['history']) {
  const rounds = history.filter(entry => entry.action === 'submit')
  const latest = rounds.at(-1)?.photos
  if (photos && latest) {
    if (!sameGroup(photos, latest)) return false
  } else if ((photos ?? latest)?.some(needsDigest)) return false
  const known = new Map<string, PhotoRef>()
  let previous: PhotoRef[] | undefined
  for (const round of rounds) {
    const refs = round.photos ?? (round === rounds.at(-1) ? photos : undefined)
    if (!refs) continue
    for (const ref of refs) {
      const prior = known.get(ref.id)
      if (prior && (!samePhoto(prior, ref) || (previous && !previous.some(photo => photo.id === ref.id)))) return false
      if (!prior?.sha256) known.set(ref.id, ref)
    }
    previous = refs
  }
  return !photos || photos.every(ref => samePhoto(known.get(ref.id) ?? ref, ref))
}

export function photoInfo(dataUrl: string) {
  const match = /^data:(image\/(?:png|jpeg));base64,([a-zA-Z0-9+/]+={0,2})$/.exec(dataUrl)
  if (!match || match[2].length % 4 !== 0) throw new Error('样例图片格式异常，请移除并重新选择。')
  const encoded = match[2]
  const padding = encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0
  return { mime: match[1], size: (encoded.length * 3) / 4 - padding }
}

// 只允许复用本任务上次提交的引用，不能从旧历史或其他任务引入照片。
export function photoPayload(previous: PhotoRef[], photos: PhotoInput[]) {
  if (photos.length > MAX_PHOTOS) throw new Error('每次提交最多附 3 张虚构样例。')
  const allowed = new Set(previous.map(ref => ref.id))
  return photos.map(photo => {
    if ('id' in photo) {
      if (!allowed.delete(photo.id)) throw new Error('照片重复或不属于本任务上次提交，请重新选择。')
      return { id: photo.id }
    }
    if (photoInfo(photo.dataUrl).size > MAX_BYTES) throw new Error('单张照片不能超过 512 KiB。')
    return { name: photo.name, dataUrl: photo.dataUrl }
  })
}

export function photosMatch(sent: PhotoInput[], received: PhotoRef[] = []) {
  return (
    validPhotoRefs(received) &&
    sent.length === received.length &&
    sent.every((photo, index) => {
      const ref = received[index]
      if ('id' in photo) return ref.id === photo.id
      const info = photoInfo(photo.dataUrl)
      return ref.name === photo.name && ref.mime === info.mime && ref.size === info.size
    })
  )
}

// 退回或归档不改变提交轮次。若之后又提交过，顶层照片已不能用于核对这一轮。
export function receiptPhotos(version: number, after: Task) {
  const event = after.history[version]
  if (event?.action !== 'submit') return
  const latest = !after.history.slice(version + 1).some(entry => entry.action === 'submit')
  if (latest && event.note !== after.result) return
  if (latest && after.photos && event.photos && !sameGroup(after.photos, event.photos)) return
  return event.photos ?? (latest ? after.photos : undefined) ?? []
}

// 新图不得占用旧编号，沿用图必须连同原资料一起匹配。
export function photoReceiptMatches(before: Task, sent: PhotoInput[], after: Task) {
  const refs = receiptPhotos(before.version, after)
  if (!refs || !photosMatch(sent, refs)) return false
  const prior = new Set(before.photos?.map(photo => photo.id))
  for (const [index, entry] of before.history.entries()) {
    const step = after.history[index]
    if (sent.length && (!step || step.action !== entry.action || step.at !== entry.at || step.note !== entry.note))
      return false
    const saved = step?.photos
    if (entry.photos && saved && !sameGroup(entry.photos, saved)) return false
    for (const ref of entry.photos ?? saved ?? []) prior.add(ref.id)
  }
  return sent.every((photo, index) => {
    if (!('id' in photo)) return !prior.has(refs[index].id)
    const original = photoDigest(before, photo.id)
    const reported = photoDigest(after, photo.id)
    return (!original || !reported || original === reported) && before.photos?.some(old => samePhoto(old, refs[index]))
  })
}
