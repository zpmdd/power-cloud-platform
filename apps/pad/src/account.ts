import { AccessDenied, ROLE, STATION, taskClient } from './tasks'

export type PadAccount = {
  username: string
  actorId: string
  expiresAt: number
  draftScope: string
  client: ReturnType<typeof taskClient>
  logout: () => Promise<boolean>
}

const options: RequestInit = {
  credentials: 'omit',
  redirect: 'error',
  referrerPolicy: 'no-referrer',
  cache: 'no-store',
}
const expired = '登录已失效，请重新登录。'
const denied = '现场巡检仅限获得本站授权的运行员。'

function accountBase() {
  const raw = import.meta.env.VITE_API_BASE
  if (typeof raw === 'string' && /^http:\/\/(?:127\.0\.0\.1|localhost)(?::[1-9]\d{0,4})?\/api\/?$/.test(raw)) {
    if (URL.canParse(raw)) return `${new URL(raw).origin}/api`
  }
  throw new Error('请配置本机账号服务地址后重新启动。')
}

export function accountMode(): 'demo' | 'local' {
  const mode = import.meta.env.VITE_IDENTITY_MODE
  if (mode === 'demo' || mode === undefined || mode === '') return 'demo'
  if (mode !== 'local') throw new Error('无法识别现场巡检的登录模式。')
  accountBase()
  return 'local'
}

async function revoke(base: string, token: string) {
  try {
    const response = await fetch(`${base}/logout`, {
      ...options,
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: '{}',
      keepalive: true,
      signal: AbortSignal.timeout(5000),
    })
    return response.status === 401 || (response.ok && (await response.json())?.ok === true)
  } catch {
    return false
  }
}

export async function openAccount(
  username: string,
  password: string,
  onEnd: (message: string) => void,
  signal?: AbortSignal,
): Promise<PadAccount> {
  if (accountMode() !== 'local') throw new Error('请从本机账号入口登录。')
  const base = accountBase()
  if (!username.trim() || !password.trim()) throw new Error('请填写账号和密码。')
  const deadline = AbortSignal.timeout(10000)
  const request = signal ? AbortSignal.any([signal, deadline]) : deadline
  const response = await fetch(`${base}/login`, {
    ...options,
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
    signal: request,
  }).catch(() => {
    throw new Error('未能连接本机账号服务，请检查服务状态。')
  })
  if (!response.ok) {
    if ([400, 401, 403].includes(response.status)) throw new Error('账号或密码有误，请重新输入。')
    throw new Error('本机账号服务暂不可用。')
  }
  const data = await response.json().catch(() => null)
  const invalid = '登录信息不完整，请重新登录。'
  const token = data?.token
  if (typeof token !== 'string' || !/^[\w-]{43}$/.test(token)) throw new Error(invalid)
  const { actorId, role, stations } = data
  const expiresAt = typeof data.expiresAt === 'string' ? Date.parse(data.expiresAt) : NaN
  if (
    request.aborted ||
    data.username !== username ||
    typeof actorId !== 'string' ||
    !/^[a-f0-9]{32}$/.test(actorId) ||
    !Number.isFinite(expiresAt) ||
    expiresAt <= Date.now()
  ) {
    void revoke(base, token)
    throw new Error(invalid)
  }
  if (role !== ROLE || !Array.isArray(stations) || !stations.includes(STATION)) {
    void revoke(base, token)
    throw new AccessDenied(denied)
  }

  const lifetime = new AbortController()
  let revoking: Promise<boolean> | undefined
  function logout(): Promise<boolean> {
    if (revoking) return revoking
    clearTimeout(timer)
    lifetime.abort()
    globalThis.removeEventListener?.('pagehide', leave)
    globalThis.removeEventListener?.('pageshow', checkTime)
    globalThis.document?.removeEventListener('visibilitychange', checkTime)
    revoking = revoke(base, token)
    return revoking
  }

  function end(message: string) {
    if (lifetime.signal.aborted) return
    void logout()
    onEnd(message)
  }
  function checkTime() {
    if (Date.now() >= expiresAt) end(expired)
  }
  function leave() {
    // 离开页面后，即使通过浏览器历史恢复，也需要重新登录。
    end('已离开现场巡检页，请重新登录。')
  }
  const timer = setTimeout(() => end(expired), expiresAt - Date.now())
  globalThis.addEventListener?.('pagehide', leave)
  globalThis.addEventListener?.('pageshow', checkTime)
  globalThis.document?.addEventListener('visibilitychange', checkTime)

  // 任务、提交、附件共用本次登录的有效期；退出时断开在途请求。
  const client = taskClient(base, token, async (url, init) => {
    checkTime()
    lifetime.signal.throwIfAborted()
    const signals = init.signal ? [init.signal, lifetime.signal] : [lifetime.signal]
    const active = AbortSignal.any(signals)
    const result = await fetch(url, { ...init, ...options, signal: active })
    checkTime()
    active.throwIfAborted()
    if (result.status === 401 || result.status === 403) {
      const message = result.status === 401 ? expired : denied
      end(message)
      throw new AccessDenied(message)
    }
    return result
  })
  const loadBoard = async (signal?: AbortSignal) => {
    try {
      return await client.loadBoard(signal)
    } catch (error) {
      if (error instanceof AccessDenied) end(error.message)
      throw error
    }
  }
  return {
    username,
    actorId,
    expiresAt,
    draftScope: `${base}:${actorId}:${ROLE}:${STATION}:`,
    client: { ...client, loadBoard },
    logout,
  }
}
