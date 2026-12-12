import { vi } from 'vitest'
import { sampleFile } from './local-file'
import { jpeg } from './photo-samples'

// 模拟浏览器的像素解码和 JPEG 编码，输入输出均为虚构色块。测试不连接相机。
export const copy = { name: '虚构拍摄副本.jpg', dataUrl: jpeg.dataUrl }
export function mockCapture(width = 16, height = 12) {
  const decode = vi.spyOn(HTMLImageElement.prototype, 'decode').mockResolvedValue(undefined)
  vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(width)
  vi.spyOn(HTMLImageElement.prototype, 'naturalHeight', 'get').mockReturnValue(height)
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:virtual-capture')
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  const draw = vi.fn()
  const context = { fillRect: vi.fn(), drawImage: draw } as unknown as CanvasRenderingContext2D
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context)
  const encode = vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(done => done(sampleFile(jpeg)))
  return { decode, draw, encode }
}
