import { createHash } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import { confirmed } from '../src/drafts'
import { MAX_BYTES, type PhotoRef, photoInfo, photoPayload, photosMatch, validPhotoRefs } from '../src/photos'
import { isTask, type Task, taskClient } from '../src/tasks'
import { jpeg, png } from './photo-samples'

const previous: PhotoRef = { id: 'sample', name: png.name, mime: 'image/png', size: 102 }
const other = { ...previous, id: 'other' }
const removed = { ...previous, id: 'removed' }
const fresh = { ...previous, id: 'fresh' }
const event = { at: '2026-12-01T01:00:00Z', role: 'operator', note: '虚构填报' }
const returned: Task = {
  id: 'sample-task',
  title: '虚构色块核对',
  stationId: 'S1',
  planId: 'S1-P1',
  status: 'returned',
  result: event.note,
  version: 5,
  photos: [previous, other],
  history: [
    { ...event, action: 'assign' },
    { ...event, action: 'submit', photos: [previous, removed, other] },
    { ...event, action: 'return', role: 'reviewer' },
    { ...event, action: 'submit', photos: [previous, other] },
    { ...event, action: 'return', role: 'reviewer' },
  ],
}

function receipt(photos?: PhotoRef[], historyPhotos?: PhotoRef[]): Task {
  return {
    ...returned,
    status: 'submitted',
    version: 6,
    photos,
    history: [...returned.history, { ...event, action: 'submit', photos: historyPhotos }],
  }
}

// 仅由测试传输函数提供响应，不连接开发服务。
const base = 'http://127.0.0.1/api'
const bytes = Buffer.from(png.dataUrl.split(',')[1], 'base64')
const digest = `sha-256=:${createHash('sha256').update(bytes).digest('base64')}:`

it('旧图可省略摘要，有摘要按本次字节严格核对，同长度替换、坏摘要和引用冲突均不读图', async () => {
  const send = vi.fn<() => Promise<Response>>()
  const api = taskClient(base, undefined, send)
  const get = (value?: string, content = bytes, mime = previous.mime) => {
    const headers = new Headers({ 'Content-Type': mime })
    if (value !== undefined) headers.set('Content-Digest', value)
    send.mockResolvedValueOnce(new Response(content, { headers }))
    return api.readPhoto(returned, previous)
  }
  for (const header of [undefined, digest]) expect(await (await get(header)).bytes()).toEqual(new Uint8Array(bytes))
  for (const header of ['', 'sha-256=:bad:', digest.slice(0, -1), `${digest}, ${digest}`, 'sha-512=:AA==:']) {
    await expect(get(header)).rejects.toThrow('照片摘要')
  }
  await expect(get(digest, Buffer.alloc(bytes.length))).rejects.toThrow('照片摘要')
  await expect(get(undefined, bytes.subarray(1))).rejects.toThrow('与记录不符')
  await expect(get(digest, bytes, 'image/jpeg')).rejects.toThrow('与记录不符')
  send.mockClear()
  await expect(api.readPhoto(returned, { ...previous, size: 1 })).rejects.toThrow('不属于本任务')
  await expect(api.readPhoto({ ...returned, stationId: 'S2' }, previous)).rejects.toThrow('其他站点')
  expect(send).not.toHaveBeenCalled()
})

it('允许原图连续沿用，明确移除后不能重新出现，旧版仅有一处附图仍可核对', async () => {
  const refs = [other, previous, fresh]
  const chosen = [{ id: other.id }, { id: previous.id }, png]
  for (const result of [receipt(refs, refs), receipt(refs), receipt(undefined, refs)]) {
    const api = taskClient(base, undefined, async () => Response.json(result))
    expect(await api.submitTask(returned, event.note, [], chosen)).toEqual(result)
  }
  expect(isTask(receipt())).toBe(true)
  expect(isTask(receipt([], [previous]))).toBe(false)
  expect(isTask(receipt([removed], [removed]))).toBe(false)
  expect(isTask(receipt([previous, other], [other, previous]))).toBe(false)
  expect(validPhotoRefs([{ ...previous, name: ' ' }])).toBe(false)
  expect(validPhotoRefs([{ ...previous, id: ' ' }])).toBe(false)
})

it('重提回执逐位检查新旧编号、元数据和历史，错误回执与随后重读均不得确认草稿', async () => {
  const photos = [{ id: other.id }, png]
  const draft = { task: returned, savedAt: event.at, note: event.note, answers: [], photos }
  const good = [other, fresh]
  expect(confirmed(receipt(good, good), draft)).toBe(true)
  for (const wrong of [
    [other, previous],
    [other, removed],
    [previous, fresh],
    [other, other],
    [other, { ...fresh, size: 12 }],
    [{ ...other, mime: 'image/jpeg' as const }, fresh],
    [{ ...other, name: '虚构变更.png' }, fresh],
  ]) {
    const result = receipt(wrong, wrong)
    const api = taskClient(base, undefined, async () => Response.json(result))
    await expect(api.submitTask(returned, event.note, [], photos)).rejects.toThrow('服务可能已保存')
    if (isTask(result)) expect(confirmed(result, draft)).toBe(false)
  }
})

it('旧单仅顶层留图，移除后同名同大小新图不得复用旧编号', async () => {
  const old = {
    ...returned,
    photos: [previous],
    history: returned.history.map(entry => ({ ...entry, photos: undefined })),
  }
  const draft = { task: old, savedAt: event.at, note: event.note, answers: [], photos: [png] }
  for (const ref of [previous, fresh]) {
    const result = {
      ...receipt([ref], [ref]),
      history: [...old.history, { ...event, action: 'submit' as const, photos: [ref] }],
    }
    const api = taskClient(base, undefined, async () => Response.json(result))
    const response = api.submitTask(old, event.note, [], [png])
    if (ref === previous) await expect(response).rejects.toThrow('服务可能已保存')
    else expect(await response).toEqual(result)
    expect(confirmed(result, draft)).toBe(ref === fresh)
  }
})

it('照片按顺序核对原引用与新图名称、类型和实际字节数', () => {
  expect(photoInfo(png.dataUrl)).toEqual({ mime: 'image/png', size: 102 })
  expect(photoInfo(jpeg.dataUrl)).toEqual({ mime: 'image/jpeg', size: 270 })
  expect(validPhotoRefs([previous])).toBe(true)
  expect(validPhotoRefs([previous, previous])).toBe(false)
  expect(photosMatch([png], [previous])).toBe(true)
  expect(photosMatch([jpeg], [previous])).toBe(false)
  expect(photosMatch([{ id: previous.id }], [previous])).toBe(true)
  expect(photosMatch([{ id: 'other' }], [previous])).toBe(false)
  expect(photosMatch([png], [])).toBe(false)
  expect(photosMatch([], undefined)).toBe(true)
})

it('混合提交最多三张，仅复用上次明确选择的不同引用', () => {
  const mixed = [{ id: previous.id }, jpeg, png]
  expect(photoPayload([previous], mixed)).toEqual(mixed)
  expect(() => photoPayload([previous], [...mixed, jpeg])).toThrow('最多附 3 张')
  expect(() => photoPayload([previous], [{ id: previous.id }, { id: previous.id }])).toThrow('重复')
  expect(() => photoPayload([], [{ id: previous.id }])).toThrow('不属于')
  expect(photoPayload([previous], [])).toEqual([])
})

it('压缩上限按解码后的大小核对，不接受错误的类型', () => {
  const url = (size: number) => `data:image/png;base64,${Buffer.alloc(size).toString('base64')}`
  expect(photoInfo(url(MAX_BYTES)).size).toBe(MAX_BYTES)
  expect(() => photoPayload([], [{ name: '虚构图例.png', dataUrl: url(MAX_BYTES + 1) }])).toThrow('512 KiB')
  expect(() => photoInfo('data:text/plain;base64,QQ==')).toThrow('格式异常')
})
