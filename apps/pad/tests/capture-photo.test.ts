// @vitest-environment happy-dom

import { afterEach, expect, it, vi } from 'vitest'
import { captureCopy } from '../src/capture-photo'
import { MAX_BYTES } from '../src/photos'
import { copy, mockCapture } from './capture-fixture'
import { sampleFile } from './local-file'
import { colorBlocks, jpeg, png } from './photo-samples'

afterEach(() => vi.restoreAllMocks())

const convert = (file: File) => captureCopy(file, new AbortController().signal)
const bytes = (dataUrl: string) => Buffer.from(dataUrl.split(',')[1], 'base64')
const oversized = () => new Blob([new Uint8Array(MAX_BYTES + 1)], { type: 'image/jpeg' })

it('小 JPEG 仍从像素生成副本，舍弃原名和附加信息，不改动输入', async () => {
  const { draw, encode } = mockCapture()
  const source = bytes(jpeg.dataUrl)
  const marker = Buffer.from('Exif\0\0GPS-virtual')
  const file = new File(
    [source.subarray(0, 2), Buffer.of(255, 225, 0, marker.length + 2), marker, source.subarray(2)],
    '虚构私有原名.jpeg',
    { type: 'image/jpeg' },
  )
  const original = new Uint8Array(await file.arrayBuffer())
  const result = await convert(file)
  expect(result).toEqual({ photo: copy, width: 16, height: 12, size: source.length })
  expect(draw).toHaveBeenCalledWith(expect.any(HTMLImageElement), 0, 0, 16, 12)
  expect(encode).toHaveBeenCalledWith(expect.any(Function), 'image/jpeg', expect.any(Number))
  expect(new Uint8Array(await file.arrayBuffer())).toEqual(original)
  expect(bytes(result.photo.dataUrl).includes(marker)).toBe(false)
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:virtual-capture')
})

it('大 PNG 按解码方向等比缩小，副本超过 512 KiB 则降档重试', async () => {
  const { draw, encode } = mockCapture(3000, 4000)
  const [sample] = await colorBlocks(420, 560)
  const file = sampleFile(sample, '虚构无类型', '')
  expect(file.size).toBeGreaterThan(MAX_BYTES)
  encode.mockImplementationOnce(done => done(oversized()))
  const result = await convert(file)
  expect(draw.mock.calls.map(call => call.slice(-2))).toEqual([
    [1536, 2048],
    [1200, 1600],
  ])
  expect(encode.mock.calls[1][2]).toBeLessThan(encode.mock.calls[0][2] as number)
  expect(result).toMatchObject({ photo: copy, width: 1200, height: 1600 })
  expect(result.size).toBeLessThanOrEqual(MAX_BYTES)
})

it('解码前拒绝空文件、超大、类型矛盾、截断、错误帧、异常像素和超长边', async () => {
  const { decode, encode } = mockCapture()
  for (const file of [new File([], '空'), new File([new Uint8Array(16 * 1024 * 1024 + 1)], '过大')])
    await expect(convert(file)).rejects.toThrow('16 MiB')
  const badFrame = bytes(jpeg.dataUrl)
  badFrame.writeUInt16BE(1, 4)
  for (const file of [
    sampleFile(jpeg, '虚构.png', 'image/png'),
    sampleFile(png, '虚构.gif', 'image/gif'),
    new File([sampleFile(png).slice(0, -1)], '虚构.png'),
    new File([badFrame], '虚构.jpg'),
  ])
    await expect(convert(file)).rejects.toThrow('PNG 或 JPEG')
  const large = bytes(png.dataUrl)
  large.writeUInt32BE(6000, 16)
  large.writeUInt32BE(5000, 20)
  await expect(convert(new File([large], '虚构.png'))).rejects.toThrow('尺寸过大')
  const wide = bytes(jpeg.dataUrl)
  wide.writeUInt16BE(8193, wide.indexOf(Buffer.of(255, 192)) + 7)
  await expect(convert(new File([wide], '虚构.jpg'))).rejects.toThrow('尺寸过大')
  expect(decode).not.toHaveBeenCalled()
  expect(encode).not.toHaveBeenCalled()
  expect(URL.createObjectURL).not.toHaveBeenCalled()
})

it('解码后复核尺寸，编码失败、内容不符或多次超限不退回原件', async () => {
  const { decode, encode } = mockCapture()
  const file = sampleFile(png)
  decode.mockRejectedValueOnce(new DOMException('虚构解码失败'))
  await expect(convert(file)).rejects.toThrow('PNG 或 JPEG')
  vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValueOnce(10000)
  await expect(convert(file)).rejects.toThrow('尺寸过大')
  expect(encode).not.toHaveBeenCalled()
  encode.mockImplementationOnce(done => done(null))
  await expect(convert(file)).rejects.toThrow('无法生成')
  encode.mockImplementationOnce(done => done(sampleFile(png, '虚构.jpg', 'image/jpeg')))
  await expect(convert(file)).rejects.toThrow('PNG 或 JPEG')
  encode.mockImplementation(done => done(oversized()))
  await expect(convert(file)).rejects.toThrow('仍超过 512 KiB')
  expect(URL.revokeObjectURL).toHaveBeenCalledTimes(5)
})

it('写出副本期间取消立即释放临时链接，迟到编码不再继续处理', async () => {
  const { encode, decode } = mockCapture()
  let finish!: BlobCallback
  encode.mockImplementationOnce(done => {
    finish = done
  })
  const controller = new AbortController()
  const result = captureCopy(sampleFile(png), controller.signal)
  await vi.waitFor(() => expect(encode).toHaveBeenCalledOnce(), { interval: 5 })
  controller.abort()
  expect(URL.revokeObjectURL).toHaveBeenCalledOnce()
  finish(sampleFile(jpeg))
  await expect(result).rejects.toMatchObject({ name: 'AbortError' })
  expect(decode).toHaveBeenCalledOnce()
  expect(URL.revokeObjectURL).toHaveBeenCalledOnce()
})
