const defaultDemo = 'http://127.0.0.1:8100/api'

function localApi(raw: unknown, mode: string) {
  if (typeof raw === 'string' && /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::[1-9]\d{0,4})?\/api\/?$/.test(raw)) {
    if (URL.canParse(raw)) return `${new URL(raw).origin}/api`
  }
  throw new Error(`请配置本机${mode}服务地址后重新启动。`)
}

export function accountBase() {
  return localApi(import.meta.env.VITE_API_BASE, '账号')
}

export function demoBase() {
  const raw = import.meta.env.VITE_API_BASE
  return raw === undefined ? defaultDemo : localApi(raw, '演示')
}

// 默认服务继续读原来的键。其他演示服务用独立前缀，避免读到同站、同单号的旧草稿。
export function demoDraftPrefix() {
  const base = demoBase()
  return base === defaultDemo ? '' : `service:${encodeURIComponent(base)}:`
}
