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

function valid(draft: DraftCopy, id: string) {
  return (
    draft?.id === id &&
    draft.stationId === STATION &&
    Number.isSafeInteger(draft.version) &&
    draft.version > 0 &&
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
  constructor(private scope?: string) {}

  private key(id: string) {
    const scope = this.scope === undefined ? `demo:${ROLE}:${STATION}` : `account:${encodeURIComponent(this.scope)}`
    return `power-cloud-platform:pad:production:v1:${scope}:${id}`
  }
  private storage() {
    return this.scope === undefined ? localStorage : sessionStorage
  }

  read(task: ProductionTask): ProductionDraft | undefined {
    const local = this.memory.get(task.id)
    if (local) return local
    let raw: string | null
    try {
      raw = this.storage().getItem(this.key(task.id))
    } catch {
      return
    }
    if (raw === null) return
    const draft: ProductionDraft = JSON.parse(raw)
    if (
      !valid(draft, task.id) ||
      (draft.retained !== undefined &&
        (!Array.isArray(draft.retained) ||
          !draft.retained.every(
            (copy, i, all) =>
              valid(copy, task.id) && copy.version < draft.version && (i === 0 || copy.version > all[i - 1].version),
          )))
    )
      throw new Error('生产草稿资料不完整，请核对本机存储。')
    return draft
  }

  save(task: ProductionTask, input: Execution, previous?: ProductionDraft, pending = false, receiptKey?: string) {
    const { retained } = splitDraft(task, previous)
    const draft: ProductionDraft = {
      stationId: task.stationId,
      id: task.id,
      version: task.version,
      key: taskKey(task),
      labels: Object.fromEntries(task.items.map(item => [item.id, item.label])),
      values: input.values,
      note: input.note,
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
      storage.setItem(key, JSON.stringify(draft))
      this.memory.delete(task.id)
    } catch {
      draft.temporary = true
      this.memory.set(task.id, draft)
    }
    return draft
  }

  // 按版本移除，确认本轮或舍弃某一份对照稿都不影响其他轮次。
  remove(draft: ProductionDraft, version = draft.version) {
    const { retained = [], ...current } = draft
    const remaining = [...retained, current].filter(copy => copy.version !== version)
    if (remaining.length === retained.length + 1) return false
    const latest = remaining.pop()
    const next = latest && { ...latest, retained: remaining, revision: crypto.randomUUID() }
    if (this.memory.get(draft.id) === draft) {
      if (next) this.memory.set(draft.id, { ...next, temporary: true })
      else this.memory.delete(draft.id)
      return true
    }
    try {
      const storage = this.storage()
      const key = this.key(draft.id)
      const raw = storage.getItem(key)
      if (raw === null || JSON.parse(raw)?.revision !== draft.revision) return false
      if (next) storage.setItem(key, JSON.stringify(next))
      else storage.removeItem(key)
      return true
    } catch {
      return false
    }
  }
}
