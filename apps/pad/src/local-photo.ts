import { MAX_BYTES, type NewPhoto } from './photos'

export interface FileSelection {
  reading: boolean
  disabled: boolean
  read: (
    prepare: (signal: AbortSignal) => Promise<NewPhoto | undefined>,
    add: (photo: NewPhoto) => void,
  ) => Promise<void>
  cancel: () => void
}

const unreadable = '照片读取失败，请检查本机文件后重新选择。'
const invalid = '图片格式不符或内容损坏，请重新选择可读的 PNG 或 JPEG 文件。'

function readData(file: File, signal: AbortSignal) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    const cancel = () => reader.abort()
    signal.addEventListener('abort', cancel, { once: true })
    reader.onloadend = () => signal.removeEventListener('abort', cancel)
    reader.onerror = () => reject(new Error(unreadable))
    reader.onabort = () => reject(signal.reason ?? new Error(unreadable))
    reader.onload = () => {
      const result = reader.result
      if (typeof result !== 'string' || !result.includes(';base64,')) return reject(new Error(unreadable))
      resolve(result.slice(result.indexOf(',') + 1))
    }
    reader.readAsDataURL(file)
  })
}

// 原图只读一次。页面解码预览和最终发送共用同一段 Base64，保留原始字节和元信息。
export async function readLocalPhoto(file: File, signal: AbortSignal): Promise<NewPhoto> {
  signal.throwIfAborted()
  const name = file.name.trim()
  // 服务端先检查原名可打印，再去掉首尾空格。
  if (
    !name ||
    name === '.' ||
    name === '..' ||
    /^[a-z]:/i.test(name) ||
    /[/\\\p{C}\p{Z}]/u.test(file.name.replaceAll(' ', ''))
  ) {
    throw new Error('请使用不含路径或不可打印字符的文件名，改名后重新选择。')
  }
  if (!file.size || file.size > MAX_BYTES) throw new Error('请重新选择非空且不超过 512 KiB 的图片。')
  if (file.type && file.type !== 'image/png' && file.type !== 'image/jpeg') throw new Error(invalid)

  const encoded = await readData(file, signal)
  signal.throwIfAborted()
  const bytes = atob(encoded)
  if (bytes.length !== file.size) throw new Error(unreadable)
  const png =
    bytes.startsWith('\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR') && bytes.endsWith('\x00\x00\x00\x00IEND\xaeB\x60\x82')
  const jpeg = bytes.startsWith('\xff\xd8\xff') && bytes.endsWith('\xff\xd9')
  const mime = png ? 'image/png' : jpeg ? 'image/jpeg' : undefined
  if (!mime || (file.type && file.type !== mime)) throw new Error(invalid)
  const dataUrl = `data:${mime};base64,${encoded}`
  const image = new Image()
  const release = () => image.removeAttribute('src')
  signal.addEventListener('abort', release, { once: true })
  try {
    image.src = dataUrl
    await image.decode()
    signal.throwIfAborted()
    return { name, dataUrl }
  } catch {
    signal.throwIfAborted()
    throw new Error(invalid)
  } finally {
    signal.removeEventListener('abort', release)
    release()
  }
}
