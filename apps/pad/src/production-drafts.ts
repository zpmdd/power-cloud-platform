import { demoDraftPrefix } from './api-base'
import { MAX_PHOTOS } from './photos'
import { type Execution, type ProductionTask, taskKey } from './production'
import { ROLE, STATION } from './tasks'

interface DraftCopy extends Execution {
  id: string
  stationId: string
  version: number
  key: string
  labels: Record<string, string>
  pending: boolean
  receiptKey?: string
  revision: string
}

export interface ProductionDraft extends DraftCopy {
  retained?: DraftCopy[]
  temporary?: boolean
}

// 新图和含其文件名的待核回执仅在本页内存中使用。持久化时逐轮剔除，并保留需补选的数量。
function textCopy(copy: DraftCopy) {
  const selected = copy.photos ?? []
  const photos = selected.flatMap(photo => ('id' in photo ? [{ id: photo.id }] : []))
  const missingPhotos = (copy.missingPhotos ?? 0) + selected.length - photos.length
  return {
    ...copy,
    photos: photos.length ? photos : undefined,
    missingPhotos: missingPhotos || undefined,
    receiptKey: missingPhotos ? undefined : copy.receiptKey,
  }
}

function valid(draft: DraftCopy, id: string, stationId: string) {
  const { photos = [], missingPhotos = 0 } = draft ?? {}
  const ids = new Set<string>()
  return (
    draft?.id === id &&
    draft.stationId === stationId &&
    Number.isSafeInteger(draft.version) &&
    draft.version > 0 &&
    Number.isInteger(missingPhotos) &&
    missingPhotos >= 0 &&
    Array.isArray(photos) &&
    photos.length + missingPhotos <= MAX_PHOTOS &&
    photos.every(photo => {
      if (
        !photo ||
        typeof photo !== 'object' ||
        Object.keys(photo).length !== 1 ||
        !('id' in photo) ||
        typeof photo.id !== 'string' ||
        !/^[a-f0-9]{32}$/.test(photo.id) ||
        ids.has(photo.id)
      )
        return false
      ids.add(photo.id)
      return true
    }) &&
    typeof draft.key === 'string' &&
    typeof draft.note === 'string' &&
    typeof draft.pending === 'boolean' &&
    (draft.receiptKey === undefined || (draft.pending && typeof draft.receiptKey === 'string')) &&
    typeof draft.revision === 'string' &&
    !!draft.revision &&
    draft.labels &&
    draft.values &&
    Object.keys(draft.labels).length > 0 &&
    Object.keys(draft.values).length === Object.keys(draft.labels).length &&
    Object.entries(draft.labels).every(
      ([key, label]) => typeof label === 'string' && typeof draft.values[key] === 'string',
    )
  )
}

// 原版本之后确有一次执行，原稿独立保留供对照。新一轮退回只带入工单上的结果。
export function splitDraft(task?: ProductionTask, saved?: ProductionDraft) {
  const retained = saved?.retained ?? []
  if (task && saved && task.history[saved.version]?.action === 'submit' && taskKey(task, saved.version) === saved.key) {
    const { retained: _, temporary: _temporary, ...copy } = saved
    return { draft: undefined, retained: [...retained, copy] }
  }
  return { draft: saved, retained }
}

// 仅在本站单号及预审资料均已核准后恢复。存储不可用时，页内切回巡检也保留本次输入。
export class ProductionDrafts {
  private memory = new Map<string, ProductionDraft>()
  private edited = new Set<string>()
  constructor(
    private scope?: string,
    private stationId: string = STATION,
  ) {}

  hasDrafts() {
    return this.edited.size > 0
  }

  private key(id: string) {
    const scope =
      this.scope === undefined
        ? `demo:${demoDraftPrefix()}${ROLE}:${this.stationId}`
        : `account:${encodeURIComponent(this.scope)}`
    return `power-cloud-platform:pad:production:v1:${scope}:${id}`
  }
  private storage() {
    return this.scope === undefined ? localStorage : sessionStorage
  }

  private persist(draft: ProductionDraft) {
    const { retained, ...current } = draft
    const saved = { ...textCopy(current), retained: retained?.map(textCopy) }
    this.storage().setItem(this.key(draft.id), JSON.stringify(saved))
    if ([current, ...(retained ?? [])].some(copy => copy.photos?.some(photo => 'dataUrl' in photo))) {
      this.memory.set(draft.id, draft)
    } else this.memory.delete(draft.id)
  }

  read(task: ProductionTask): ProductionDraft | undefined {
    if (task.stationId !== this.stationId) return
    const local = this.memory.get(task.id)
    if (local?.temporary) return local
    let raw: string | null
    try {
      raw = this.storage().getItem(this.key(task.id))
    } catch {
      return local
    }
    if (raw === null) {
      this.memory.delete(task.id)
      this.edited.delete(task.id)
      return
    }
    const draft: ProductionDraft = JSON.parse(raw)
    if (
      !valid(draft, task.id, this.stationId) ||
      (draft.retained !== undefined &&
        (!Array.isArray(draft.retained) ||
          !draft.retained.every(
            (copy, i, all) =>
              valid(copy, task.id, this.stationId) &&
              copy.version < draft.version &&
              (i === 0 || copy.version > all[i - 1].version),
          )))
    )
      throw new Error('生产草稿资料不完整，请核对本机存储。')
    this.edited.add(task.id)
    if (draft.revision === local?.revision) return local
    this.memory.delete(task.id)
    return draft
  }

  save(task: ProductionTask, input: Execution, previous?: ProductionDraft, pending = false, receiptKey?: string) {
    if (
      task.stationId !== this.stationId ||
      (previous && (previous.stationId !== this.stationId || previous.id !== task.id))
    )
      throw new Error('不能沿用其他站点或工单的草稿。')
    this.edited.add(task.id)
    const { retained } = splitDraft(task, previous)
    const draft: ProductionDraft = {
      stationId: task.stationId,
      id: task.id,
      version: task.version,
      key: taskKey(task),
      labels: Object.fromEntries(task.items.map(item => [item.id, item.label])),
      values: input.values,
      note: input.note,
      photos: input.photos,
      missingPhotos: input.missingPhotos,
      pending,
      receiptKey,
      retained: retained.length ? retained : undefined,
      revision: crypto.randomUUID(),
    }
    try {
      const storage = this.storage()
      const key = this.key(task.id)
      const raw = storage.getItem(key)
      // 其他标签页已更新的草稿留在原位置，本页输入暂存在内存。
      if (raw && JSON.parse(raw)?.revision !== previous?.revision) throw new Error('本机草稿已变更')
      this.persist(draft)
    } catch {
      draft.temporary = true
      this.memory.set(task.id, draft)
    }
    return draft
  }

  // 按版本移除，确认本轮或舍弃某一份对照稿都不影响其他轮次。
  remove(draft: ProductionDraft, version = draft.version) {
    if (draft.stationId !== this.stationId) return false
    const { retained = [], ...current } = draft
    const remaining = [...retained, current].filter(copy => copy.version !== version)
    if (remaining.length === retained.length + 1) return false
    const latest = remaining.pop()
    const next = latest && { ...latest, retained: remaining, revision: crypto.randomUUID() }
    if (draft.temporary && this.memory.get(draft.id) === draft) {
      if (next) this.memory.set(draft.id, { ...next, temporary: true })
      else {
        this.memory.delete(draft.id)
        this.edited.delete(draft.id)
      }
      return true
    }
    try {
      const storage = this.storage()
      const key = this.key(draft.id)
      const raw = storage.getItem(key)
      if (raw === null || JSON.parse(raw)?.revision !== draft.revision) return false
      if (next) this.persist(next)
      else {
        storage.removeItem(key)
        this.memory.delete(draft.id)
        this.edited.delete(draft.id)
      }
      return true
    } catch {
      return false
    }
  }
}
