import { type PhotoInput, type PhotoRef, photoPayload, photosMatch, samePhoto, validPhotoRefs } from './photos'
import type { Execution, ProductionRequest, ProductionTask } from './production'
import { AccessDenied, STATION } from './tasks'

export interface ProductionPhoto extends PhotoRef {
  sha256: string
}

export function lastPhotos(task: ProductionTask, count = task.version) {
  if (count > task.history.length || task.photosUnavailable) return []
  for (let i = count - 1; i >= 0; i--) {
    const event = task.history[i]
    if (event.action === 'submit') return event.photos ?? []
  }
  return []
}

function validName(name: string) {
  return (
    !!name &&
    name === name.trim() &&
    Array.from(name).length <= 100 &&
    !/[/\\\p{C}\p{Z}]/u.test(name.replaceAll(' ', '')) &&
    !/^[a-z]:/i.test(name) &&
    name !== '.' &&
    name !== '..'
  )
}

function matches(a: ProductionPhoto, b: ProductionPhoto) {
  return samePhoto(a, b) && a.sha256 === b.sha256
}

// 每次都从该轮历史取图。无图提交会清空可沿用的集合，早期原件仍可按原轮次查看。
export function validProductionPhotos(task: ProductionTask) {
  const seen = new Set<string>()
  let previous: ProductionPhoto[] = []
  for (const event of task.history) {
    if (event.action !== 'submit') {
      if (event.photos !== undefined) return false
      continue
    }
    if (!validPhotoRefs(event.photos) || event.photos?.length === 0) return false
    const refs = event.photos ?? []
    for (const ref of refs) {
      if (
        !/^[a-f0-9]{32}$/.test(ref.id) ||
        !validName(ref.name) ||
        typeof ref.sha256 !== 'string' ||
        !/^[a-f0-9]{64}$/.test(ref.sha256) ||
        (seen.has(ref.id) && !previous.some(old => matches(old, ref)))
      )
        return false
      seen.add(ref.id)
    }
    previous = refs
  }
  return true
}

export function executionPhotos(task: ProductionTask, input: Execution) {
  if (input.missingPhotos) return
  try {
    const photos = photoPayload(task.status === 'returned' ? lastPhotos(task) : [], input.photos ?? [])
    if (photos.every(photo => 'id' in photo || validName(photo.name))) return photos
  } catch {
    return
  }
}

export function sameSubmissionPhotos(task: ProductionTask, previous: number, input: Execution) {
  const refs = task.history[previous]?.photos ?? []
  const sent = input.photos ?? []
  if (input.missingPhotos || !photosMatch(sent, refs)) return false
  const prior = lastPhotos(task, previous)
  const ids = new Set(task.history.slice(0, previous).flatMap(event => event.photos?.map(photo => photo.id) ?? []))
  return sent.every((photo, i) => ('id' in photo ? prior.some(old => matches(old, refs[i])) : !ids.has(refs[i].id)))
}

export async function readOriginal(
  request: ProductionRequest,
  task: ProductionTask,
  ref: PhotoRef,
  signal: AbortSignal,
) {
  if (task.stationId !== (request.stationId ?? STATION)) throw new AccessDenied('不能查看其他站点的照片。')
  if (task.photosUnavailable || !/^[a-zA-Z0-9_-]+$/.test(task.id) || !validProductionPhotos(task))
    throw new Error('工单照片资料不完整。')
  const saved = task.history.flatMap(event => event.photos ?? []).find(photo => samePhoto(photo, ref))
  if (!saved || !('sha256' in ref) || ref.sha256 !== saved.sha256) throw new Error('该照片不属于本工单。')
  signal.throwIfAborted()
  const file = await request(`tasks/${encodeURIComponent(task.id)}/photos/${saved.id}`, signal, undefined, saved)
  signal.throwIfAborted()
  if (!(file instanceof Blob)) throw new Error('生产照片原件不可用。')
  return file
}

// 在提交回执与工单历史相符后独立按号读取，不能以同名、同大小或预览缓存替代原件。
export async function verifyOriginals(
  request: ProductionRequest,
  task: ProductionTask,
  previous: number,
  photos: PhotoInput[],
  signal: AbortSignal,
) {
  const refs = task.history[previous]?.photos ?? []
  for (const [index, photo] of photos.entries()) {
    const file = await readOriginal(request, task, refs[index], signal)
    if ('id' in photo) continue
    const sent = atob(photo.dataUrl.split(',')[1])
    const bytes = new Uint8Array(await file.arrayBuffer())
    signal.throwIfAborted()
    if (bytes.length !== sent.length || bytes.some((byte, i) => byte !== sent.charCodeAt(i)))
      throw new Error('工单照片原件与本次填报不符，请只读回查。')
  }
}
