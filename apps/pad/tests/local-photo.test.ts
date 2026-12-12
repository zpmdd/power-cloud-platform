// @vitest-environment happy-dom

import { crc32 } from 'node:zlib'
import { afterEach, expect, it, vi } from 'vitest'
import { readLocalPhoto } from '../src/local-photo'
import { MAX_BYTES } from '../src/photos'
import { sampleFile } from './local-file'
import { jpeg, png } from './photo-samples'

afterEach(() => {
  vi.restoreAllMocks()
})

const read = (file: File) => readLocalPhoto(file, new AbortController().signal)

it('色块 PNG 和 JPEG 保留原字节，去除名称首尾空格，系统未给类型时核实内容', async () => {
  const decode = vi.spyOn(HTMLImageElement.prototype, 'decode')
  await expect(read(sampleFile(png, '  虚构  图.png  '))).resolves.toEqual({ ...png, name: '虚构  图.png' })
  await expect(read(sampleFile(jpeg))).resolves.toEqual(jpeg)
  await expect(read(sampleFile(png, '虚构色块', ''))).resolves.toEqual({ ...png, name: '虚构色块' })
  expect(decode).toHaveBeenCalledTimes(3)
})

it('恰好 512 KiB 的虚构 PNG 保留附加文本，空文件及多一字节均不读', async () => {
  const source = Buffer.from(png.dataUrl.split(',')[1], 'base64')
  const chunk = Buffer.alloc(MAX_BYTES - source.length, 32)
  chunk.writeUInt32BE(chunk.length - 12)
  chunk.write('tEXtSample\0', 4)
  chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4)
  const image = Buffer.concat([source.subarray(0, -12), chunk, source.subarray(-12)])
  const reader = vi.spyOn(FileReader.prototype, 'readAsDataURL')
  const result = await read(new File([image], png.name, { type: 'image/png' }))
  expect(Buffer.from(result.dataUrl.split(',')[1], 'base64').equals(image)).toBe(true)
  for (const file of [new File([], png.name), new File([image, 'x'], png.name)]) {
    await expect(read(file)).rejects.toThrow('512 KiB')
  }
  expect(reader).toHaveBeenCalledOnce()
})

it('拒绝空名、路径、控制字符、不可打印和非普通空格，先检查原名再去首尾空格', async () => {
  const reader = vi.spyOn(FileReader.prototype, 'readAsDataURL')
  for (const name of ['   ', 'a/b.png', 'a\\b.jpg', 'C:a.png', 'a\n', 'a\tb', '\u00a0a', 'a\u200b', 'a\u202e.png']) {
    await expect(read(sampleFile(png, name))).rejects.toThrow('文件名')
  }
  expect(reader).not.toHaveBeenCalled()
})

it('扩展名或声明类型不能代替文件内容，截断或浏览器解码失败不可选', async () => {
  const decode = vi.spyOn(HTMLImageElement.prototype, 'decode')
  for (const file of [
    new File(['虚构内容'], '虚构.png', { type: 'image/png' }),
    sampleFile(png, jpeg.name, 'image/jpeg'),
    sampleFile(jpeg, png.name, 'image/png'),
    sampleFile(jpeg, '虚构.gif', 'image/gif'),
    new File([sampleFile(jpeg).slice(0, -2)], jpeg.name),
    new File([sampleFile(png).slice(0, -1)], png.name),
  ]) {
    await expect(read(file)).rejects.toThrow('PNG 或 JPEG')
  }
  expect(decode).not.toHaveBeenCalled()
  decode.mockRejectedValueOnce(new DOMException('解码失败'))
  await expect(read(sampleFile(png))).rejects.toThrow('PNG 或 JPEG')
})

it('读取可中止，取消时不继续解码，重选同一文件仍可继续', async () => {
  const file = sampleFile(png)
  const cancel = vi.spyOn(FileReader.prototype, 'abort')
  const decode = vi.spyOn(HTMLImageElement.prototype, 'decode')
  const controller = new AbortController()
  const pending = readLocalPhoto(file, controller.signal)
  controller.abort()
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  expect(cancel).toHaveBeenCalledOnce()
  expect(decode).not.toHaveBeenCalled()
  await expect(read(file)).resolves.toEqual(png)
})
