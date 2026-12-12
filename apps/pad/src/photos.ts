export interface PhotoRef {
  id: string
  name: string
  mime: 'image/png' | 'image/jpeg'
  size: number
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
        ref.id.length > 0 &&
        typeof ref.name === 'string' &&
        (ref.mime === 'image/png' || ref.mime === 'image/jpeg') &&
        Number.isInteger(ref.size) &&
        ref.size > 0 &&
        ref.size <= MAX_BYTES &&
        !('dataUrl' in ref),
    ) &&
    new Set(refs.map(ref => ref.id)).size === refs.length
  )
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
    sent.length === received.length &&
    sent.every((photo, index) => {
      const ref = received[index]
      if ('id' in photo) return ref.id === photo.id
      const info = photoInfo(photo.dataUrl)
      return ref.name === photo.name && ref.mime === info.mime && ref.size === info.size
    })
  )
}
