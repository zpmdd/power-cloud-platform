// @vitest-environment happy-dom

import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { PadHeader, type Session } from '../src/PadHeader'
import { MAX_BYTES } from '../src/photos'
import { taskClient } from '../src/tasks'
import { mockCapture } from './capture-fixture'
import { pauseDecode, sampleFile } from './local-file'
import { jpeg, png } from './photo-samples'

const root = document.body.appendChild(document.createElement('div'))
const panel = () => root.querySelector<HTMLElement>('.start-check')!
const toggle = () => root.querySelector<HTMLButtonElement>('.start-toggle')!
const run = () => panel().querySelector('button')!
const click = (button: HTMLButtonElement) => act(() => button.click())
const wait = (text: string) => vi.waitFor(() => expect(panel().textContent).toContain(text), { interval: 5 })
const switchMode = vi.fn()

function signedIn(): Session {
  const controller = new AbortController()
  return {
    signal: controller.signal,
    logout: () => controller.abort(),
    account: {
      actorId: crypto.randomUUID(),
      draftScope: crypto.randomUUID(),
      username: '虚构运行员',
      expiresAt: Date.now() + 60000,
      client: taskClient('http://127.0.0.1:8101/api'),
      logout: async () => true,
    },
  }
}

function mount({ session, production = false, site = 'S1', connection = '连接中' }: {
  session?: Session
  production?: boolean
  site?: string
  connection?: string
} = {}) {
  const choices = [{ id: 'S1', name: '虚构一站' }, { id: 'T2', name: '虚构二站' }]
  const sites = { current: site, choices, disabled: false, onPick: vi.fn(), hasDrafts: vi.fn() }
  return act(() => render(
    <PadHeader
      session={session}
      sites={session ? undefined : sites}
      station="虚构一站"
      connection={connection}
      production={production}
      problem={connection === '已离线'}
      locked={false}
      onSwitch={switchMode}
    />, root,
  ))
}

function observeStorage(name: 'localStorage' | 'sessionStorage') {
  const data = new Map([['power-cloud-platform:pad:v1:虚构草稿', '未提交']])
  const store = {
    getItem: vi.fn((key: string) => data.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => { data.set(key, value) }),
    removeItem: vi.fn((key: string) => { data.delete(key) }),
  }
  vi.stubGlobal(name, store)
  return { ...store, data }
}

function prepareCopy() {
  const capture = mockCapture()
  capture.encode.mockImplementation((done, type) => done(sampleFile(type === 'image/png' ? png : jpeg)))
  return capture
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn())
  switchMode.mockClear()
})

afterEach(() => {
  render(null, root)
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it.each([
  { production: false, account: false },
  { production: true, account: false },
  { production: false, account: true },
  { production: true, account: true },
])('巡检和生产按当前身份检查，不碰草稿、网络、文件控件或相机 %o', async ({ production, account }) => {
  const local = observeStorage('localStorage')
  const tab = observeStorage('sessionStorage')
  const [used, other] = account ? [tab, local] : [local, tab]
  const { encode, draw, decode } = prepareCopy()
  const open = vi.spyOn(HTMLInputElement.prototype, 'click')
  const getUserMedia = vi.fn()
  const query = vi.fn()
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia }, permissions: { query } })
  const options = { production, session: account ? signedIn() : undefined }
  await mount(options)
  expect(panel().hidden).toBe(true)
  await click(toggle())
  expect(toggle().getAttribute('aria-controls')).toBe(panel().id)
  expect(toggle().getAttribute('aria-expanded')).toBe('true')
  expect(panel().textContent).toContain('虚构一站 · S1')
  expect(panel().textContent).toContain(account ? '当前标签页' : '本地存储')
  expect(panel().textContent?.match(/未检查/g)).toHaveLength(2)
  expect(panel().textContent).toContain('连接中')
  expect(panel().textContent).not.toContain('已连接')
  expect(used.getItem).not.toHaveBeenCalled()
  expect(encode).not.toHaveBeenCalled()
  await act(() => {
    run().click()
    run().click()
  })
  await wait('已生成并读回 JPEG')
  expect(panel().textContent).toContain(`16 × 12 像素 · ${sampleFile(jpeg).size} 字节`)
  expect(panel().textContent).toContain('已写入、读回并清理')
  expect(panel().textContent).toContain('指定终端另行实拍')
  const [[key]] = used.setItem.mock.calls
  expect(key).toMatch(/^pad-start-check:[\d-]+$/)
  expect(used.setItem.mock.calls).toEqual([[key, 'check']])
  expect(used.getItem.mock.calls).toEqual([[key], [key], [key]])
  expect(used.removeItem.mock.calls).toEqual([[key]])
  expect(used.data).toEqual(other.data)
  expect(other.getItem).not.toHaveBeenCalled()
  expect(other.setItem).not.toHaveBeenCalled()
  expect(other.removeItem).not.toHaveBeenCalled()
  expect(encode.mock.calls.map(call => call[1])).toEqual(['image/png', 'image/jpeg'])
  expect(draw).toHaveBeenCalledOnce()
  expect(decode).toHaveBeenCalledTimes(2)
  expect(URL.revokeObjectURL).toHaveBeenCalledOnce()
  expect(fetch).not.toHaveBeenCalled()
  expect(open).not.toHaveBeenCalled()
  expect(getUserMedia).not.toHaveBeenCalled()
  expect(query).not.toHaveBeenCalled()
  await mount({ ...options, connection: '已连接' })
  expect(panel().textContent).toContain('上次通信正常')
  expect(panel().textContent).not.toContain('已连接')
  await mount({ ...options, connection: '已离线' })
  expect(panel().textContent).toContain('已离线')
  expect(panel().textContent).toContain('本次不测网络')
  expect(panel().textContent).toContain('已生成并读回 JPEG')
  await click(root.querySelector<HTMLButtonElement>('.pad-modes [aria-pressed="false"]')!)
  expect(switchMode).toHaveBeenCalledOnce()
})

it.each(['键已存在', '无法写入', '读回中断', '读回不同', '清理出错', '清理无效'])('存储%s时不误报，副本独立核对', async error => {
  const store = observeStorage('localStorage')
  const fail = () => { throw new Error('虚构内部错误') }
  if (error === '键已存在') store.getItem.mockReturnValueOnce('占用')
  if (error === '无法写入') store.setItem.mockImplementationOnce(fail)
  if (error === '读回中断') store.getItem.mockReturnValueOnce(null).mockImplementationOnce(fail)
  if (error === '读回不同') store.getItem.mockReturnValueOnce(null).mockReturnValueOnce('不同')
  if (error === '清理出错') store.removeItem.mockImplementationOnce(fail)
  if (error === '清理无效') store.removeItem.mockImplementationOnce(() => {})
  prepareCopy()
  await mount()
  await click(toggle())
  await click(run())
  await wait('已生成并读回 JPEG')
  expect(panel().textContent).toContain('存储权限')
  expect(panel().textContent).not.toContain('已写入')
  expect(panel().textContent).not.toContain('虚构内部错误')
  if (error === '键已存在') {
    expect(store.setItem).not.toHaveBeenCalled()
    expect(store.removeItem).not.toHaveBeenCalled()
  } else expect(store.removeItem).toHaveBeenCalledOnce()
  expect(store.data.size).toBe(error.startsWith('清理') ? 2 : 1)
})

it('没有服务状态、站名和可用画布时不以本机存储成功代替其他结果', async () => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  await mount({ site: 'T3', connection: '' })
  await click(toggle())
  await click(run())
  await wait('JPEG 导出')
  expect(panel().textContent).toContain('T3')
  expect(panel().textContent).not.toContain('虚构一站')
  expect(panel().textContent).toContain('待核对')
  expect(panel().textContent).not.toContain('已连接')
  expect(panel().textContent).toContain('已写入')
  expect(fetch).not.toHaveBeenCalled()
})

it('沿用原副本上限，失败可重试，按 Esc 收起并把焦点还给入口', async () => {
  const { encode } = prepareCopy()
  const large = new Blob([new Uint8Array(MAX_BYTES + 1)], { type: 'image/jpeg' })
  encode.mockImplementation((done, type) => done(type === 'image/png' ? sampleFile(png) : large))
  await mount()
  await click(toggle())
  await click(run())
  await wait('JPEG 导出')
  expect(panel().textContent).not.toContain('已生成')
  expect(panel().textContent).toContain('已写入')
  encode.mockImplementation((done, type) => done(sampleFile(type === 'image/png' ? png : jpeg)))
  await click(run())
  await wait('已生成并读回 JPEG')
  run().focus()
  await act(() => { run().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
  expect(document.activeElement).toBe(toggle())
  expect(panel().hidden).toBe(true)
  await click(toggle())
  expect(panel().textContent?.match(/未检查/g)).toHaveLength(2)
})

it.each(['收起', '切站', '切任务类型', '离页', '退出', '更换会话', '卸载'])('%s后迟到的解码不会回填', async event => {
  const { decode, draw } = prepareCopy()
  const pending = pauseDecode()
  decode.mockImplementationOnce(() => pending.result)
  const session = event === '退出' || event === '更换会话' ? signedIn() : undefined
  await mount({ session })
  await click(toggle())
  await click(run())
  await vi.waitFor(() => expect(decode).toHaveBeenCalledOnce(), { interval: 5 })
  expect(run().getAttribute('aria-disabled')).toBe('true')
  await click(run())
  if (event === '收起') await click(toggle())
  if (event === '切站') await mount({ site: 'T2' })
  if (event === '切任务类型') await mount({ production: true })
  if (event === '离页') await act(() => { window.dispatchEvent(new Event('pagehide')) })
  if (event === '退出') await click(root.querySelector<HTMLButtonElement>('.logout')!)
  if (event === '更换会话') await mount({ session: signedIn() })
  if (event === '卸载') await act(() => render(null, root))
  expect(URL.revokeObjectURL).toHaveBeenCalledOnce()
  if (event === '卸载' || event === '退出') await mount()
  expect(panel().hidden).toBe(true)
  await click(toggle())
  if (event === '切站') expect(panel().textContent).toContain('虚构二站 · T2')
  await act(async () => { pending.finish(); await pending.result })
  expect(draw).not.toHaveBeenCalled()
  expect(panel().textContent?.match(/未检查/g)).toHaveLength(2)
})

it('画布编码无响应时允许超时重试，不让迟到的回调启动原图处理', async () => {
  const { encode, draw } = prepareCopy()
  let finish!: BlobCallback
  encode.mockImplementationOnce(done => { finish = done })
  await mount()
  await click(toggle())
  vi.useFakeTimers()
  await click(run())
  await act(async () => { await vi.advanceTimersByTimeAsync(10000) })
  expect(panel().textContent).toContain('超时')
  vi.useRealTimers()
  await click(run())
  await wait('已生成并读回 JPEG')
  await act(async () => { finish(sampleFile(png)) })
  expect(draw).toHaveBeenCalledOnce()
  expect(panel().textContent).toContain('已生成并读回 JPEG')
})
