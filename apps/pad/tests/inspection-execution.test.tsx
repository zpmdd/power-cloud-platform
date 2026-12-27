// @vitest-environment happy-dom

import { render } from 'preact'
import { expect, it } from 'vitest'
import { ExecutionFields } from '../src/InspectionExecution'
import { completionGroups, type InspectionItem, recordForSubmit, sameExecution } from '../src/inspection'
import { items } from './samples'

const device = { kind: 'device', id: 'sample-unit', name: '虚构设备' } as const
const snapshot: InspectionItem[] = [
  { ...items[0], inspectionObject: device },
  { ...items[1], inspectionObject: device },
  { ...items[2], inspectionObject: { kind: 'area', name: '虚构区域' } },
  { ...items[3], standardVersion: 3, inspectionObject: device },
  { ...items[0], id: 'sample-other', standardId: 'sample-other-standard', inspectionObject: device },
  { ...items[3], id: 'sample-text' },
]

const execution = {
  start: '2026-11-20T09:12',
  end: '2026-11-20T09:28:07',
  objectCompletion: [
    { itemId: items[2].id, completed: false },
    { itemId: items[0].id, completed: true },
  ],
}

it('按派单首项登记同标准同版本的明确对象，未指定归属不推测', () => {
  expect(completionGroups(snapshot).map(group => group.itemId)).toEqual([
    items[0].id,
    items[2].id,
    items[3].id,
    'sample-other',
  ])
  expect(recordForSubmit(items, 0)).toBeUndefined()
})

it('实际时间按北京时间补足秒，显式对象状态与照片项目编号同次保留', () => {
  const links = [null, items[1].id]
  const record = recordForSubmit(snapshot, links.length, links, execution)
  expect(record).toEqual({
    start: '2026-11-20T09:12:00',
    end: '2026-11-20T09:28:07',
    objectCompletion: [execution.objectCompletion[1], execution.objectCompletion[0]],
    photoItems: links,
  })
  expect(sameExecution(execution, record)).toBe(true)
})

it('核对与历史展示本次登记，新一轮表单保留空时间和未登记选项', () => {
  const root = document.createElement('div')
  render(<ExecutionFields items={snapshot} value={execution} />, root)
  expect(root.textContent).toContain('北京时间')
  expect(root.textContent).toContain('2026-11-20 09:12:00')
  expect(root.textContent).toContain('2026-11-20 09:28:07')
  expect([...root.querySelectorAll('.object-status strong')].map(node => node.textContent)).toEqual([
    '已完成',
    '未完成',
    '未登记',
    '未登记',
  ])
  render(<ExecutionFields items={snapshot} onChange={() => undefined} />, root)
  expect([...root.querySelectorAll('input')].map(node => node.value)).toEqual(['', ''])
  expect([...root.querySelectorAll('select')].map(node => node.value)).toEqual(['', '', '', ''])
  render(null, root)
})
