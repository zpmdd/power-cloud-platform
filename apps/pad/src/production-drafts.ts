import { demoDraftPrefix } from './api-base'
import { MAX_PHOTOS } from './photos'
import { type Execution, matchesRevision, type ProductionTask, taskKey, validRevision } from './production'
import { ROLE, STATION } from './tasks'

interface DraftCopy extends Execution {
  id: string
  stationId: string
  version: number
  taskRevision?: string
  key: string
  labels: Record<string, string>
  pending: boolean
  receiptKey?: string
  receiptRevision?: string
  revision: string
}

export interface ProductionDraft extends DraftCopy {
  retained?: DraftCopy[]
  temporary?: boolean
  diverged?: boolean
}

// 比对本页实际读写的内容。即使存储暂时不可用，也不能把原先有稿当成从未保存。
const snapshots = new WeakMap<ProductionDraft, string>()
const nextRevision = () => crypto.getRandomValues(new Uint32Array(4)).join('-')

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
    receiptRevision: missingPhotos ? undefined : copy.receiptRevision,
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
    (draft.taskRevision === undefined || validRevision(draft.taskRevision)) &&
    (draft.receiptRevision === undefined || (draft.receiptKey && validRevision(draft.receiptRevision))) &&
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

export function isCurrentDraft(task: ProductionTask, saved: ProductionDraft) {
  return (
    task.version === saved.version &&
    matchesRevision(task, saved.version, saved.taskRevision) &&
    taskKey(task) === saved.key
  )
}

export function matchesDraftRevisions(task: ProductionTask, saved: ProductionDraft) {
  return (
    matchesRevision(task, saved.version, saved.taskRevision) &&
    matchesRevision(task, saved.version + 1, saved.receiptRevision)
  )
}

// 原版本之后确有一次执行，原稿独立保留供对照。新一轮退回只带入工单上的结果。
export function splitDraft(task?: ProductionTask, saved?: ProductionDraft) {
  const retained = saved?.retained ?? []
  if (
    task &&
    saved &&
    task.history[saved.version]?.action === 'submit' &&
    matchesDraftRevisions(task, saved) &&
    taskKey(task, saved.version) === saved.key
  ) {
    const { retained: _, temporary: _temporary, diverged: _diverged, ...copy } = saved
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

  hasTemporary() {
    return [...this.memory.values()].some(draft => draft.temporary)
  }

  private conflict(draft: ProductionDraft) {
    draft.temporary = true
    draft.diverged = true
    this.memory.set(draft.id, draft)
    return draft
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
    const raw = JSON.stringify(saved)
    this.storage().setItem(this.key(draft.id), raw)
    snapshots.set(draft, raw)
    this.memory.set(draft.id, draft)
  }

  // 清除一轮后直接取本页剩余稿，不能把存储读取失败当成空稿。
  inMemory(task: ProductionTask) {
    if (task.stationId === this.stationId) return this.memory.get(task.id)
  }

  read(task: ProductionTask): ProductionDraft | undefined {
    if (task.stationId !== this.stationId) return
    const local = this.memory.get(task.id)
    if (local?.diverged) return local
    let raw: string | null
    try {
      raw = this.storage().getItem(this.key(task.id))
    } catch {
      throw new Error('无法读取本机生产草稿，请检查存储权限后只读回查。')
    }
    if (local) return raw === (snapshots.get(local) ?? null) ? local : this.conflict({ ...local })
    if (raw === null) {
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
    snapshots.set(draft, raw)
    return draft
  }

  save(
    task: ProductionTask,
    input: Execution,
    previous?: ProductionDraft,
    pending = false,
    receiptKey?: string,
    receiptRevision?: string,
  ) {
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
      taskRevision: task.taskRevision,
      key: taskKey(task),
      labels: Object.fromEntries(task.items.map(item => [item.id, item.label])),
      values: input.values,
      note: input.note,
      photos: input.photos,
      missingPhotos: input.missingPhotos,
      pending,
      receiptKey,
      receiptRevision,
      retained: retained.length ? retained : undefined,
      revision: nextRevision(),
    }
    const expected = previous && snapshots.get(previous)
    let checked = false
    try {
      if (previous?.diverged || this.storage().getItem(this.key(task.id)) !== (expected ?? null)) {
        // 确认框打开后存稿也可能变化。未发出的请求不能标成待核回执。
        if (!receiptKey) draft.pending = false
        return this.conflict(draft)
      }
      checked = true
      this.persist(draft)
    } catch {
      if (expected !== undefined) snapshots.set(draft, expected)
      // 读不到就不能确认是否有他页改动。已核对但写入失败，或已有回执时，仍沿用原流程。
      if (!checked && !receiptKey) draft.pending = false
      draft.temporary = true
      this.memory.set(task.id, draft)
    }
    return draft
  }

  // 仅释放当前页面持有的这一份，不改动其他页面的存稿和持久化的旧轮。
  forget(draft: ProductionDraft) {
    if (this.memory.get(draft.id) !== draft) return
    this.memory.delete(draft.id)
    this.edited.delete(draft.id)
  }

  // 按版本移除，确认本轮或舍弃某一份对照稿都不影响其他轮次。
  remove(draft: ProductionDraft, version = draft.version) {
    if (draft.stationId !== this.stationId) return false
    const { retained = [], ...current } = draft
    const remaining = [...retained, current].filter(copy => copy.version !== version)
    if (remaining.length === retained.length + 1) return false
    const latest = remaining.pop()
    const next = latest && { ...latest, retained: remaining, revision: nextRevision() }
    if (draft.temporary && this.memory.get(draft.id) === draft) {
      if (next) {
        const kept = { ...next, temporary: true }
        const expected = snapshots.get(draft)
        if (expected !== undefined) snapshots.set(kept, expected)
        this.memory.set(draft.id, kept)
      } else {
        this.memory.delete(draft.id)
        this.edited.delete(draft.id)
      }
      return true
    }
    try {
      const storage = this.storage()
      const key = this.key(draft.id)
      const raw = storage.getItem(key)
      if (raw !== snapshots.get(draft)) {
        // 已确认舍弃或提交已核实，只退出本页这一稿，不触碰其他页面的存储。
        if (!retained.length) this.forget(draft)
        return false
      }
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
