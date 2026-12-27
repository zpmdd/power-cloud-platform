// @vitest-environment happy-dom

import { render } from 'preact'
import { expect, it } from 'vitest'
import { type PhotoItems, photoRecord, selectedPhotoItems } from '../src/inspection'
import { AnswerSummary, InspectionFields, inspectFields, PhotoItemFields } from '../src/InspectionFields'
import type { Task } from '../src/tasks'
import { answers, items } from './samples'

// 仅用虚构编号核对表单，不读取或创建图片。
it('巡检相机提示逐项显示，照片默认整次巡检，选定后只标注对应结果', () => {
  const root = document.createElement('div')
  const marked = [{ ...items[0], photoMark: true }, items[1]]
  let links: PhotoItems = [null, null]
  render(
    <>
      <InspectionFields fields={inspectFields(marked, answers)} locked={false} />
      <PhotoItemFields
        items={marked}
        names={['虚构甲', '虚构乙']}
        photoItems={links}
        locked={false}
        onChange={next => {
          links = next
        }}
      />
    </>,
    root,
  )
  expect(root.querySelectorAll('.photo-mark')).toHaveLength(1)
  expect(root.querySelector('.checklist legend')?.textContent).toContain('照片选填')
  const selects = root.querySelectorAll('select')
  expect(selects[0].value).toBe('')
  expect(photoRecord(marked, 2, links)).toBeUndefined()
  selects[1].value = marked[1].id
  selects[1].dispatchEvent(new Event('change', { bubbles: true }))
  expect(photoRecord(marked, 2, links)).toEqual({ photoItems: [null, marked[1].id] })
  render(<AnswerSummary items={marked} answers={answers} photoItems={links} />, root)
  const results = root.querySelectorAll('dd')
  expect(results[0].textContent).toBe('相符')
  expect(results[1].textContent).toContain('对应第 2 张照片')
  render(null, root)
})

it('巡检退回后按图号延续项目，换序仍保留本次选择的整单空位', () => {
  const photos = ['sample-a', 'sample-b'].map(id => ({ id, name: '虚构图', mime: 'image/png' as const, size: 1 }))
  const at = '2026-11-20T08:00:00+08:00'
  const task: Task = {
    id: 'sample-task',
    stationId: 'S1',
    planId: 'sample-plan',
    title: '虚构巡检',
    result: '虚构初报',
    status: 'returned',
    version: 3,
    inspectionItems: items,
    photos,
    history: [
      { at, action: 'assign', role: 'operator', note: '虚构巡检' },
      {
        at, action: 'submit', role: 'operator', note: '虚构初报', photos,
        inspectionRecord: { photoItems: [items[0].id, items[1].id] },
      },
      { at, action: 'return', role: 'reviewer', note: '虚构补正' },
    ],
  }
  const selected = [{ id: 'sample-b' }, { id: 'sample-a' }]
  expect(selectedPhotoItems(task, selected)).toEqual([items[1].id, items[0].id])
  const links = selectedPhotoItems(task, photos, {
    note: '虚构补正',
    answers,
    photos: selected,
    photoItems: [null, items[2].id],
  })
  expect(photoRecord(items, 2, links)).toEqual({ photoItems: [items[2].id, null] })
})
