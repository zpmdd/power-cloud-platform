import { readLocalPhoto } from './local-photo'
import { MAX_BYTES, type NewPhoto } from './photos'

const invalid = '图片损坏或格式不符，请重新拍摄或选择一张 PNG 或 JPEG。'
const tooLarge = '图片尺寸过大，请使用长边不超过 8192 像素、总计不超过 2500 万像素的样例。'
const failed = '本机无法生成拍摄副本，请降低分辨率后重试。'

// 仅将预先写好的提示展示给用户，不回显系统错误中可能带有的原始文件名。
export class CaptureError extends Error {}

export interface CaptureCopy {
  photo: NewPhoto
  width: number
  height: number
  size: number
}

function checkSize(width: number, height: number) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0)
    throw new CaptureError(invalid)
  if (Math.max(width, height) > 8192 || width * height > 25_000_000) throw new CaptureError(tooLarge)
}

// 解码前先限文件大小和像素数。只检查文件头和结束标记，完整解码仍由浏览器完成。
async function checkSource(file: File) {
  if (!file.size || file.size > 16 * 1024 * 1024) throw new CaptureError('拍摄文件须非空且不超过 16 MiB。')
  if (file.type && file.type !== 'image/png' && file.type !== 'image/jpeg') throw new CaptureError(invalid)
  const head = new DataView(await file.slice(0, 1024 * 1024).arrayBuffer())
  const tail = new DataView(await file.slice(-12).arrayBuffer())
  if (head.byteLength < 24 || tail.byteLength !== 12) throw new CaptureError(invalid)
  if (
    (!file.type || file.type === 'image/png') &&
    head.getUint32(0) === 0x89504e47 &&
    head.getUint32(4) === 0x0d0a1a0a &&
    head.getUint32(8) === 13 &&
    head.getUint32(12) === 0x49484452 &&
    tail.getUint32(0) === 0 &&
    tail.getUint32(4) === 0x49454e44 &&
    tail.getUint32(8) === 0xae426082
  ) {
    return checkSize(head.getUint32(16), head.getUint32(20))
  }
  if ((file.type && file.type !== 'image/jpeg') || head.getUint16(0) !== 0xffd8 || tail.getUint16(10) !== 0xffd9)
    throw new CaptureError(invalid)
  // 跳过 JPEG 的应用信息等变长段，读取首个常用顺序或渐进帧的高宽。
  let pos = 2
  while (pos < head.byteLength && head.getUint8(pos) === 0xff) {
    while (pos < head.byteLength && head.getUint8(pos) === 0xff) pos++
    if (pos + 9 > head.byteLength) break
    const marker = head.getUint8(pos++)
    const length = head.getUint16(pos)
    if (length < 2 || pos + length > head.byteLength || marker === 0xda) break
    if (marker >= 0xc0 && marker <= 0xc2) {
      if (length < 11) break
      return checkSize(head.getUint16(pos + 5), head.getUint16(pos + 3))
    }
    pos += length
  }
  throw new CaptureError(invalid)
}

// 只从解码后的像素生成新文件。即使输入已小于 512 KiB，也不沿用原文件名或原图元数据。
export async function captureCopy(file: File, signal: AbortSignal): Promise<CaptureCopy> {
  signal.throwIfAborted()
  await checkSource(file)
  signal.throwIfAborted()
  const image = new Image()
  const canvas = document.createElement('canvas')
  const url = URL.createObjectURL(file)
  function release() {
    image.removeAttribute('src')
    URL.revokeObjectURL(url)
    canvas.width = 0
  }
  signal.addEventListener('abort', release, { once: true })
  try {
    image.src = url
    await image.decode().catch(() => {
      signal.throwIfAborted()
      throw new CaptureError(invalid)
    })
    signal.throwIfAborted()
    const { naturalWidth, naturalHeight } = image
    checkSize(naturalWidth, naturalHeight)
    const context = canvas.getContext('2d')
    if (!context) throw new CaptureError(failed)
    for (const [edge, quality] of [
      [2048, 0.86],
      [1600, 0.8],
      [1280, 0.74],
      [960, 0.68],
      [768, 0.6],
    ]) {
      const ratio = Math.min(1, edge / Math.max(naturalWidth, naturalHeight))
      const width = Math.max(1, Math.round(naturalWidth * ratio))
      const height = Math.max(1, Math.round(naturalHeight * ratio))
      canvas.width = width
      canvas.height = height
      context.fillStyle = '#fff'
      context.fillRect(0, 0, width, height)
      context.drawImage(image, 0, 0, width, height)
      const blob = await new Promise<Blob | null>(done => canvas.toBlob(done, 'image/jpeg', quality))
      signal.throwIfAborted()
      if (!blob?.size || blob.type !== 'image/jpeg') throw new CaptureError(failed)
      if (blob.size > MAX_BYTES) continue
      const copy = new File([blob], '虚构拍摄副本.jpg', { type: blob.type })
      const photo = await readLocalPhoto(copy, signal)
      return { photo, width, height, size: blob.size }
    }
    throw new CaptureError('生成的副本仍超过 512 KiB，请降低分辨率后重拍。')
  } finally {
    signal.removeEventListener('abort', release)
    if (!signal.aborted) release()
  }
}
