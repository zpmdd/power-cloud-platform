/// <reference types="node" />
import { randomBytes, randomUUID } from 'node:crypto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { accountMode, openAccount } from '../src/account'

const base = 'http://127.0.0.1:8101/api'
const username = randomUUID()
const password = randomUUID()
const actorId = randomUUID().replaceAll('-', '')

function response(fields: Record<string, unknown> = {}) {
  return Response.json({
    actorId,
    username,
    token: randomBytes(32).toString('base64url'),
    role: 'operator',
    stations: ['S1'],
    expiresAt: new Date(Date.now() + 30000).toISOString(),
    ...fields,
  })
}

beforeEach(() => {
  vi.stubEnv('VITE_IDENTITY_MODE', 'local')
  vi.stubEnv('VITE_API_BASE', base)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.useRealTimers()
})

it('默认和演示入口不发登录请求，账号入口只接受明确的本机 API 根地址', async () => {
  const send = vi.fn()
  vi.stubGlobal('fetch', send)
  for (const mode of [undefined, 'demo']) {
    vi.stubEnv('VITE_IDENTITY_MODE', mode)
    expect(accountMode()).toBe('demo')
    await expect(openAccount(username, password, vi.fn())).rejects.toThrow()
  }
  vi.stubEnv('VITE_IDENTITY_MODE', 'unexpected')
  expect(accountMode).toThrow()
  vi.stubEnv('VITE_IDENTITY_MODE', 'local')
  for (const url of [
    undefined,
    '',
    '/api',
    'https://example.invalid/api',
    `${base}?q=1`,
    `${base}#s`,
    `${base}/stations`,
  ]) {
    vi.stubEnv('VITE_API_BASE', url)
    await expect(openAccount(username, password, vi.fn())).rejects.toThrow('请配置')
  }
  expect(send).not.toHaveBeenCalled()
})

it('角色、站点、账号、业务编号和到期时间不符时不加载任务', async () => {
  const calls: string[] = []
  for (const fields of [
    { role: 'manager' },
    { stations: [] },
    { stations: ['S2'] },
    { username: randomUUID() },
    { actorId: '' },
    { expiresAt: null },
    { expiresAt: new Date(0).toISOString() },
  ]) {
    const login = response(fields)
    vi.stubGlobal('fetch', async (url: string) => {
      calls.push(url)
      return url === `${base}/login` ? login : Response.json({ ok: true })
    })
    await expect(openAccount(username, password, vi.fn())).rejects.toThrow()
  }
  expect(calls.filter((url) => url.endsWith('/logout'))).toHaveLength(7)
  expect(calls.every((url) => url === `${base}/login` || url === `${base}/logout`)).toBe(true)
})

it('同一操作人重新登录可匹配自己的草稿，另一人和另一服务分别隔离', async () => {
  let actor = actorId
  vi.stubGlobal('fetch', async (url: string) =>
    url.endsWith('/login') ? response({ actorId: actor }) : Response.json({ ok: true }),
  )
  async function scope() {
    const account = await openAccount(username, password, vi.fn())
    expect(account.draftScope.includes(account.username)).toBe(false)
    expect(account.draftScope.includes(password)).toBe(false)
    await account.logout()
    return account.draftScope
  }
  const first = await scope()
  vi.stubEnv('VITE_API_BASE', `${base}/`)
  expect(await scope()).toBe(first)
  vi.stubEnv('VITE_API_BASE', 'https://127.0.0.1:8101/api')
  expect(await scope()).not.toBe(first)
  vi.stubEnv('VITE_API_BASE', base)
  actor = randomUUID().replaceAll('-', '')
  expect(await scope()).not.toBe(first)
  actor = actorId
  vi.stubEnv('VITE_API_BASE', 'http://127.0.0.1:8102/api')
  expect(await scope()).not.toBe(first)
})

it('到期时退出一次，已有请求即使迟到也不能再加载任务', async () => {
  vi.useFakeTimers()
  let finish!: (response: Response) => void
  const stations = new Promise<Response>((resolve) => {
    finish = resolve
  })
  const send = vi.fn(async (url: string) => {
    if (url.endsWith('/login')) return response()
    if (url.endsWith('/logout')) return Response.json({ ok: true })
    return stations
  })
  vi.stubGlobal('fetch', send)
  const ended = vi.fn()
  const account = await openAccount(username, password, ended)
  const board = account.client.loadBoard()
  await vi.advanceTimersByTimeAsync(30000)
  expect(ended).toHaveBeenCalledTimes(1)
  finish(Response.json([{ id: 'S1', name: '演示一站（虚构）' }]))
  await expect(board).rejects.toThrow()
  await expect(account.client.loadBoard()).rejects.toThrow()
  expect(await account.logout()).toBe(true)
  expect(send).toHaveBeenCalledTimes(3)
})

it('服务拒绝或已无所属站时撤下工作页，注销未确认也不允许再次访问', async () => {
  for (const status of [401, 403, 200]) {
    const send = vi.fn(async (url: string) => {
      if (url.endsWith('/login')) return response()
      if (url.endsWith('/logout')) return new Response(null, { status: 503 })
      return Response.json([], { status })
    })
    vi.stubGlobal('fetch', send)
    const ended = vi.fn()
    const account = await openAccount(username, password, ended)
    await expect(account.client.loadBoard()).rejects.toThrow()
    expect(ended).toHaveBeenCalledTimes(1)
    expect(await account.logout()).toBe(false)
    await expect(account.client.loadBoard()).rejects.toThrow()
    expect(send).toHaveBeenCalledTimes(3)
  }
})

it('离开页面即撤下任务，历史返回时不能沿用上一次身份', async () => {
  const pages = new EventTarget()
  vi.stubGlobal('addEventListener', pages.addEventListener.bind(pages))
  vi.stubGlobal('removeEventListener', pages.removeEventListener.bind(pages))
  const send = vi.fn(async (url: string) =>
    url.endsWith('/login') ? response() : Response.json({ ok: true }),
  )
  vi.stubGlobal('fetch', send)
  const ended = vi.fn()
  const account = await openAccount(username, password, ended)
  pages.dispatchEvent(new Event('pagehide'))
  pages.dispatchEvent(new Event('pageshow'))
  pages.dispatchEvent(new Event('pagehide'))
  expect(ended).toHaveBeenCalledTimes(1)
  expect(await account.logout()).toBe(true)
  await expect(account.client.loadBoard()).rejects.toThrow()
  expect(send).toHaveBeenCalledTimes(2)
})

it('取消登录时丢弃迟到的结果并注销，服务错误不带回请求内容', async () => {
  const controller = new AbortController()
  const send = vi.fn(async (url: string) => {
    if (url.endsWith('/logout')) return Response.json({ ok: true })
    controller.abort()
    return response()
  })
  vi.stubGlobal('fetch', send)
  const ended = vi.fn()
  await expect(openAccount(username, password, ended, controller.signal)).rejects.toThrow('请重新登录')
  expect(send).toHaveBeenCalledTimes(2)
  expect(ended).not.toHaveBeenCalled()
  vi.stubGlobal('fetch', async () => Response.json({ error: username }, { status: 401 }))
  await expect(openAccount(username, password, ended)).rejects.toThrow('账号或密码有误，请重新输入。')
})
