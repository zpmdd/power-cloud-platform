import { act } from 'preact/test-utils'
import type { NewPhoto } from '../src/photos'

// 只把测试色块交给模拟 DOM 的文件输入框，不访问设备文件。
export function sampleFile(photo: NewPhoto, name = photo.name, type = photo.dataUrl.split(';')[0].slice(5)) {
  return new File([Buffer.from(photo.dataUrl.split(',')[1], 'base64')], name, { type })
}

export function pickFile(input: HTMLInputElement, ...files: File[]) {
  const transfer = new DataTransfer()
  for (const file of files) transfer.items.add(file)
  return act(() => {
    input.files = transfer.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })
}

export function pauseDecode() {
  let finish!: () => void
  const result = new Promise<void>(resolve => {
    finish = resolve
  })
  return { result, finish }
}
