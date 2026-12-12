import { AlertTriangle, ArrowRight, LoaderCircle, LockKeyhole } from 'lucide-preact'
import type { ComponentChildren, TargetedSubmitEvent } from 'preact'
import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import { App } from './App'
import { accountMode, openAccount, type PadAccount } from './account'
import './account.css'

function LoginPage({ children }: { children: ComponentChildren }) {
  return (
    <main class="signin">
      <section class="signin-panel" aria-label="现场巡检">
        <div class="signin-brand">
          <div class="line">
            <img src="/mark.svg" width="42" height="42" alt="" />
            电力云平台
          </div>
          <h1>现场巡检</h1>
          <img class="signin-station" src="/station.svg" alt="" />
        </div>
        <div class="signin-content">{children}</div>
      </section>
    </main>
  )
}

type Attempt = { controller: AbortController; account?: PadAccount }
type Notice = { text: string; error?: boolean }

function AccountPage() {
  const current = useRef<Attempt>()
  const loginForm = useRef<HTMLFormElement>(null)
  const [notice, setNotice] = useState<Notice>()
  const [busy, setBusy] = useState(false)
  const [signedIn, setSignedIn] = useState<Attempt & { account: PadAccount }>()

  useLayoutEffect(() => {
    function leave() {
      // 账号客户端只接管登录成功后的页面离开。待登录时也不能带回上次输入或接受迟到回执。
      loginForm.current?.reset()
      const attempt = current.current
      if (attempt && !attempt.account && !attempt.controller.signal.aborted) {
        attempt.controller.abort()
        setBusy(false)
      }
    }
    window.addEventListener('pagehide', leave)
    return () => {
      window.removeEventListener('pagehide', leave)
      current.current?.controller.abort()
      void current.current?.account?.logout()
      current.current = undefined
    }
  }, [])

  function reset(next?: Notice) {
    if (current.current) {
      current.current.controller.abort()
      current.current.account = undefined
    }
    setSignedIn(undefined)
    setBusy(false)
    setNotice(next)
  }

  async function login(event: TargetedSubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (current.current && !current.current.controller.signal.aborted) return
    const form = event.currentTarget
    const fields = new FormData(form)
    form.reset()
    const attempt: Attempt = { controller: new AbortController() }
    const { signal } = attempt.controller
    current.current = attempt
    setNotice(undefined)
    setBusy(true)
    try {
      const account = await openAccount(
        String(fields.get('username') ?? ''),
        String(fields.get('password') ?? ''),
        text => {
          if (!signal.aborted) reset({ text, error: true })
        },
        signal,
      )
      if (signal.aborted) {
        void account.logout()
        return
      }
      attempt.account = account
      setSignedIn({ ...attempt, account })
      setBusy(false)
    } catch (error) {
      if (!signal.aborted) reset({ text: error instanceof Error ? error.message : '登录失败，请重试。', error: true })
    }
  }

  if (signedIn) {
    const { account, controller } = signedIn
    function logout() {
      if (controller.signal.aborted) return
      reset({ text: '已退出本页，正在确认服务端注销…' })
      void account.logout().then(ok => {
        if (current.current?.controller !== controller) return
        setNotice(ok ? { text: '已退出登录。' } : { text: '已退出本页，服务端注销未确认。', error: true })
      })
    }
    return <App session={{ account, signal: controller.signal, logout }} />
  }

  return (
    <LoginPage>
      <h2>本机账号登录</h2>
      <p>请使用获本站授权的运行员账号。</p>
      <form ref={loginForm} method="post" autoComplete="off" aria-busy={busy} onSubmit={login}>
        <label>
          账号
          <input name="username" autoComplete="off" autoCapitalize="none" spellcheck={false} required disabled={busy} />
        </label>
        <label>
          密码
          <input name="password" type="password" autoComplete="off" required disabled={busy} />
        </label>
        {notice && (
          <p class="signin-notice" role={notice.error ? 'alert' : 'status'}>
            {notice.error && <AlertTriangle size={18} />}
            {notice.text}
          </p>
        )}
        <button type="submit" class="primary" disabled={busy}>
          {busy ? <LoaderCircle class="spin" size={21} /> : <ArrowRight size={21} />}
          {busy ? '正在登录…' : '登录'}
        </button>
        {busy && (
          <button type="button" class="outline" onClick={() => reset()}>
            取消登录
          </button>
        )}
      </form>
      <p class="signin-help">
        <LockKeyhole size={16} /> 仅使用虚构资料。草稿仅保留在当前标签页，重新登录后需重选新照片。
      </p>
    </LoginPage>
  )
}

export function PadRoot() {
  try {
    return accountMode() === 'local' ? <AccountPage /> : <App />
  } catch (error) {
    return (
      <LoginPage>
        <h2>暂时无法进入巡检</h2>
        <p role="alert">{error instanceof Error ? error.message : '请检查现场巡检配置。'}</p>
      </LoginPage>
    )
  }
}
