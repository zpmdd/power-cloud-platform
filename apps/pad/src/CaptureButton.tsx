import { Camera } from 'lucide-preact'
import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import { type CaptureCopy, CaptureError, captureCopy } from './capture-photo'
import type { FileSelection } from './local-photo'
import type { NewPhoto } from './photos'

interface Props {
  task: { id: string; stationId: string }
  selection: FileSelection
  disabled: boolean
  add: (photo: NewPhoto) => void
  report: (message: string) => void
}

interface Review {
  copy: CaptureCopy
  decide: (accept: boolean) => void
}

export function CaptureButton({ task, selection, disabled, add, report }: Props) {
  const input = useRef<HTMLInputElement>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const [review, setReview] = useState<Review>()

  useLayoutEffect(() => {
    const modal = dialog.current
    if (!modal || !review) return
    try {
      modal.showModal()
    } catch {
      review.decide(false)
      report('无法打开副本预览，请检查浏览器是否支持弹窗。')
    }
    return () => {
      if (modal.open) modal.close()
    }
  }, [review, report])

  // 核对仍属于同一次读图。取消、离页和身份失效都会结束等待，不会把副本交给下一单。
  function confirmCopy(copy: CaptureCopy, signal: AbortSignal) {
    return new Promise<NewPhoto | undefined>(resolve => {
      let settled = false
      const cancel = () => decide(false)
      function decide(accept: boolean) {
        if (settled) return
        settled = true
        signal.removeEventListener('abort', cancel)
        setReview(undefined)
        resolve(accept && !signal.aborted ? copy.photo : undefined)
      }
      signal.addEventListener('abort', cancel, { once: true })
      setReview({ copy, decide })
    })
  }

  async function select(element: HTMLInputElement) {
    const files = Array.from(element.files ?? [])
    element.value = ''
    if (!files.length || disabled || !element.isConnected) return
    if (files.length !== 1) return report('每次只能拍摄或选择一张虚构样例。')
    report('')
    try {
      await selection.read(
        async signal => {
          const copy = await captureCopy(files[0], signal)
          if (signal.aborted || input.current !== element) return
          return confirmCopy(copy, signal)
        },
        photo => {
          if (input.current === element && element.isConnected) add(photo)
        },
      )
    } catch (error) {
      if (input.current === element) {
        report(error instanceof CaptureError ? error.message : '无法处理拍摄图片，请重试或另选虚构样例。')
      }
    }
  }

  return (
    <>
      <input
        ref={input}
        type="file"
        hidden
        accept="image/png,image/jpeg"
        capture="environment"
        aria-label="拍摄纸质虚构样例"
        disabled={disabled}
        onChange={event => void select(event.currentTarget)}
      />
      {!selection.reading && (
        <button type="button" class="outline" disabled={disabled} onClick={() => input.current?.click()}>
          <Camera size={18} />
          拍摄虚构样例
        </button>
      )}
      {review && (
        <dialog
          class="capture-review"
          ref={dialog}
          aria-label="核对拍摄副本"
          onCancel={() => review.decide(false)}
          onClose={() => review.decide(false)}
        >
          <h2>核对拍摄副本</h2>
          <p>
            站点 {task.stationId} · 工单 #{task.id}
          </p>
          <img
            alt="待确认的拍摄副本"
            src={review.copy.photo.dataUrl}
            onError={() => {
              review.decide(false)
              report('副本无法预览，请重新拍摄。')
            }}
          />
          <strong>
            JPEG · {review.copy.width} × {review.copy.height} · {Math.ceil(review.copy.size / 1024)} KiB
          </strong>
          <p>已在本机重新编码，不保留原文件名和位置元数据。请确认画面只含纸质虚构样例。</p>
          <p>当前未上传。确认后加入本单，提交时才发送副本。</p>
          <div>
            <button type="button" class="outline" onClick={() => review.decide(false)}>
              取消
            </button>
            <button type="button" class="primary" onClick={() => review.decide(true)}>
              确认添加副本
            </button>
          </div>
        </dialog>
      )}
    </>
  )
}
