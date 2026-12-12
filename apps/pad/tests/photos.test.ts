import { expect, it } from 'vitest'
import { MAX_BYTES, type PhotoRef, photoInfo, photoPayload, photosMatch, validPhotoRefs } from '../src/photos'
import { jpeg, png } from './photo-samples'

const previous: PhotoRef = { id: 'sample', name: png.name, mime: 'image/png', size: 102 }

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
