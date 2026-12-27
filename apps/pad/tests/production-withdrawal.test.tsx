// @vitest-environment happy-dom

import { render } from 'preact'
import { expect, it, vi } from 'vitest'
import { ProductionSheet } from '../src/ProductionSheet'
import {
  canExecute,
  matchesWithdrawnTask,
  type ProductionTask,
  productionDetail,
  productionList,
  taskKey,
} from '../src/production'
import { isCurrentDraft, type ProductionDraft, splitDraft } from '../src/production-drafts'

// 只读虚构的已存记录，不调用业务动作和本机存储。
const original = { startDate: '2026-04-29', endDate: '2026-04-30' }
const scheduled = { startDate: '2026-05-01', endDate: '2026-05-02' }
const snapshot = { project: '虚构项目部', description: '', planVersion: 2 }
const first: ProductionTask = {
  ...original,
  ...snapshot,
  id: 'demo-original',
  stationId: 'S1',
  planId: 'demo-plan',
  planName: '虚构资料整理',
  title: '虚构图例核对',
  category: '资料',
  cycle: '月度',
  items: [{ id: 'remark', label: '虚构说明', type: 'text' }],
  status: 'assigned',
  result: '',
  itemResults: {},
  version: 1,
  history: [{ ...snapshot, action: 'assign', role: 'operator', at: '2026-04-20T08:00:00+08:00', note: '虚构资料整理' }],
}
const retained: ProductionTask = {
  ...first,
  ...scheduled,
  withdrawn: true,
  readOnly: true,
  originalSchedule: original,
  version: 3,
  history: [
    ...first.history,
    {
      action: 'reschedule',
      role: 'operator',
      at: '2026-04-21T08:00:00+08:00',
      note: '虚构计划调整',
      before: original,
      after: scheduled,
    },
    { action: 'withdraw', role: 'operator', at: '2026-04-22T08:00:00+08:00', note: '虚构重复安排', before: scheduled },
  ],
}
const saved: ProductionDraft = {
  stationId: first.stationId,
  id: first.id,
  version: first.version,
  key: taskKey(first),
  labels: { remark: '虚构说明' },
  values: { remark: '虚构图例' },
  note: '虚构原号草稿',
  pending: false,
  revision: 'demo',
}

it('生产有效清单和原号详情分开读取，调期后撤派仍可核对首派版本', async () => {
  const signal = new AbortController().signal
  const active = { ...first, id: 'demo-active' }
  const list = await productionList(async () => [active], signal)
  const detail = await productionDetail(async () => retained, first.id, signal)
  expect(list).toEqual([active])
  expect(matchesWithdrawnTask(detail, first)).toBe(true)
  expect(detail.originalSchedule).toEqual(original)
  expect([detail, ...list].filter(canExecute)).toEqual([active])
})

it('生产原号旧稿按首派版本保留，不作为同题新号的当前稿', () => {
  const { draft, retained: copies } = splitDraft(retained, saved)
  expect(draft).toBe(saved)
  expect(copies).toEqual([])
  expect(isCurrentDraft(first, saved)).toBe(true)
  expect(isCurrentDraft(retained, saved)).toBe(false)
  expect(isCurrentDraft({ ...first, id: 'demo-active' }, saved)).toBe(false)
})

it('生产撤派只读详情显示原号、两个计划、撤派时间原因和原版草稿', () => {
  const root = document.createElement('div')
  render(
    <ProductionSheet
      task={retained}
      source={{ ...retained, photos: [], readOriginal: vi.fn() }}
      fileSelection={{ disabled: true, reading: false, read: vi.fn(), cancel: vi.fn() }}
      draft={saved}
      retained={[]}
      stale
      locked
      problem={false}
      busy={null}
      notice=""
      onEdit={vi.fn()}
      onDiscard={vi.fn()}
      onClose={vi.fn()}
      onRead={vi.fn()}
      onSubmit={vi.fn()}
    />,
    root,
  )
  expect(root.textContent).toContain('#demo-original')
  expect(root.textContent).toContain('已撤派 · 只读')
  expect(root.textContent).toContain('首派计划　2026-04-29 至 2026-04-30')
  expect(root.textContent).toContain('撤派前计划　2026-05-01 至 2026-05-02')
  expect(root.querySelector('[role=status] time')?.getAttribute('datetime')).toBe(retained.history[2].at)
  expect(root.textContent).toContain('撤派原因　虚构重复安排')
  expect(root.textContent).toContain('保留了第 1 版草稿')
  expect(root.textContent).toContain(saved.note)
  expect(root.textContent).not.toMatch(/待执行|已归档|提交执行结果|舍弃旧稿/)
  expect(root.querySelector('input, textarea')).toBeNull()
  render(null, root)
})
