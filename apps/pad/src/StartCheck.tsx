import { ChevronDown } from 'lucide-preact'
import { useId, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { captureCopy } from './capture-photo'
import './start-check.css'

const storageFailure = '未完成写入、读回或清理。请检查本站的存储权限和剩余空间，离开前核对未交内容。'
const imageFailure = '未通过。请核对未交内容，改用支持图片解码和 JPEG 导出的浏览器重试。'

function checkStorage(signedIn: boolean) {
  try {
    const store = signedIn ? sessionStorage : localStorage
    // 与所有草稿前缀分离。只操作本轮新键，即使读回失败也要尝试清理。
    const key = `pad-start-check:${crypto.getRandomValues(new Uint32Array(4)).join('-')}`
    if (store.getItem(key) !== null) return storageFailure
    let matched = false
    try {
      store.setItem(key, 'check')
      matched = store.getItem(key) === 'check'
    } finally {
      store.removeItem(key)
    }
    if (store.getItem(key) !== null) return '临时值未清理。请检查本站的存储权限后重试。'
    return matched ? '已写入、读回并清理临时值' : storageFailure
  } catch {
    return storageFailure
  }
}

async function checkCopy(signal: AbortSignal) {
  const canvas = document.createElement('canvas')
  canvas.width = 16
  canvas.height = 12
  const context = canvas.getContext('2d')
  if (!context) return imageFailure
  context.fillStyle = '#00735f'
  context.fillRect(0, 0, canvas.width, canvas.height)
  const sample = await new Promise<Blob | null>(done => canvas.toBlob(done, 'image/png'))
  if (!sample || signal.aborted) return imageFailure
  // 和现场拍摄共用解码、压缩、大小限制及副本读回。只展示尺寸和字节数。
  const { width, height, size } = await captureCopy(new File([sample], '虚构色块.png', { type: 'image/png' }), signal)
  return `已生成并读回 JPEG · ${width} × ${height} 像素 · ${size} 字节`
}

type Props = { station: string; connection: string; session?: AbortSignal }
type Results = { storage?: string; image?: string }

export function StartCheck({ station, connection, session }: Props) {
  const id = useId()
  const toggle = useRef<HTMLButtonElement>(null)
  const attempt = useRef<AbortController>()
  const [results, setResults] = useState<Results>()
  const running = !!results?.storage && !results.image

  function close() {
    attempt.current?.abort()
    attempt.current = undefined
    setResults(undefined)
  }

  useLayoutEffect(() => {
    close()
    session?.addEventListener('abort', close)
    window.addEventListener('pagehide', close)
    return () => {
      attempt.current?.abort()
      session?.removeEventListener('abort', close)
      window.removeEventListener('pagehide', close)
    }
  }, [session])

  function escape(event: KeyboardEvent) {
    if (event.key !== 'Escape' || !results) return
    close()
    toggle.current?.focus()
  }

  async function run() {
    if (attempt.current || session?.aborted) return
    const controller = new AbortController()
    attempt.current = controller
    const storage = checkStorage(!!session)
    setResults({ storage })
    const timeout = window.setTimeout(() => {
      controller.abort()
      attempt.current = undefined
      setResults({ storage, image: '处理超时。请关闭闲置页面后重试。' })
    }, 10000)
    controller.signal.addEventListener('abort', () => window.clearTimeout(timeout), { once: true })
    const image = await checkCopy(controller.signal).catch(() => imageFailure)
    window.clearTimeout(timeout)
    if (controller.signal.aborted) return
    attempt.current = undefined
    setResults({ storage, image })
  }

  return (
    <>
      <button
        type="button"
        class="start-toggle"
        ref={toggle}
        aria-expanded={!!results}
        aria-controls={id}
        disabled={session?.aborted}
        onKeyDown={escape}
        onClick={() => (results ? close() : setResults({}))}
      >
        开工检查
        <ChevronDown size={17} aria-hidden="true" />
      </button>
      <section id={id} class="start-check" aria-label="开工检查" tabIndex={0} hidden={!results} onKeyDown={escape}>
        {results && (
          <>
            <div class="start-summary">
              <div>
                <strong>{station}</strong>
                <p>任务页最近状态 · {connection === '已连接' ? '上次通信正常' : connection || '待核对'}（本次不测网络）</p>
              </div>
              <button type="button" class="outline" aria-disabled={running} onClick={run}>
                {running ? '检查中…' : results.storage ? '重新检查' : '检查本机'}
              </button>
            </div>
            <div role="status" aria-live="polite" aria-atomic="true">
              <p>
                <strong>草稿存储</strong>（{session ? '账号 · 当前标签页' : '演示 · 本地存储'}）{results.storage ?? '未检查'}
              </p>
              <p>
                <strong>拍摄副本</strong> · {results.image ?? (running ? '正在处理虚构色块…' : '未检查')}
              </p>
            </div>
            <p>仅在内存里试做小图，不调用相机、不上传。请在指定终端另行实拍验证。可随时收起继续作业。</p>
          </>
        )}
      </section>
    </>
  )
}
