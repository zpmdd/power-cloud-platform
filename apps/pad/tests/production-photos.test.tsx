// @vitest-environment happy-dom

import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { PadRoot } from '../src/PadRoot'
import type { NewPhoto, PhotoInput } from '../src/photos'
import { type ProductionTask, productionDetail, productionList, submission, submitExecution } from '../src/production'
import { ProductionDrafts } from '../src/production-drafts'
import { lastPhotos, type ProductionPhoto, readOriginal } from '../src/production-photos'
import * as cards from '../src/sample-photos'
import { productionRequest } from '../src/tasks'
import { copy, mockCapture } from './capture-fixture'
import { pauseDecode, pickFile, sampleFile } from './local-file'
import { colorBlocks, jpeg, png } from './photo-samples'

// 图卡、色块、身份和工单均为虚构样例。真实组件走两种身份各自的请求封装。
const base = 'http://127.0.0.1:8100/api'
const path = '/stations/S1/production/tasks'
const at = '2026-11-26T11:00:00+08:00'
const fields = { note: '虚构执行说明', values: { summary: '虚构记录' } }
const bytes = (photo: NewPhoto) => Buffer.from(photo.dataUrl.split(',')[1], 'base64')
function assigned(): ProductionTask {
  return {
    id: 'virtual-production',
    stationId: 'S1',
    planId: 'S1-PP1',
    planName: '虚构方案',
    title: '虚构工单',
    category: '资料',
    cycle: '每月',
    startDate: '2026-11-26',
    endDate: '2026-11-27',
    status: 'assigned',
    version: 1,
    result: '',
    itemResults: {},
    items: [{ id: 'summary', label: '虚构记录', type: 'text' }],
    history: [{ at, role: 'operator', action: 'assign', note: '虚构下达' }],
  }
}
let row: ProductionTask
let neighbors: ProductionTask[]
const originals = new Map<string, NewPhoto>()
function meta(photo: NewPhoto): ProductionPhoto {
  const id = randomBytes(16).toString('hex')
  originals.set(id, photo)
  return {
    id,
    name: photo.name,
    mime: photo.dataUrl.startsWith('data:image/png') ? 'image/png' : 'image/jpeg',
    size: bytes(photo).length,
    sha256: createHash('sha256').update(bytes(photo)).digest('hex'),
  }
}
function write(photos: PhotoInput[] = [], note = fields.note, itemResults = fields.values) {
  const refs = photos.map(photo => {
    if (!('id' in photo)) return meta(photo)
    const old = lastPhotos(row).find(item => item.id === photo.id)
    if (!old) throw new Error('虚构工单未找到上轮照片')
    return old
  })
  row = {
    ...row,
    status: 'submitted',
    version: row.version + 1,
    result: note,
    itemResults,
    history: [
      ...row.history,
      { at, role: 'operator', action: 'submit', note, itemResults, ...(refs.length ? { photos: refs } : {}) },
    ],
  }
}
function review(action: 'return' | 'archive') {
  row = {
    ...row,
    version: row.version + 1,
    status: action === 'return' ? 'returned' : 'archived',
    history: [...row.history, { action, role: 'reviewer', note: '虚构审核意见', at }],
  }
}
function image(photo: NewPhoto) {
  const data = bytes(photo)
  const digest = createHash('sha256').update(data).digest('base64')
  return new Response(data, {
    headers: { 'Content-Type': photo.dataUrl.split(';')[0].slice(5), 'Content-Digest': `sha-256=:${digest}:` },
  })
}
const root = document.body.appendChild(document.createElement('div'))
function query<T extends HTMLElement = HTMLElement>(selector: string) {
  const node = root.querySelector<T>(selector)
  if (!node) throw Error(selector)
  return node
}
const wait = (s: string) => vi.waitFor(() => expect(root.textContent).toContain(s), { interval: 6 })
function button(label: string) {
  const target = [...root.querySelectorAll('button')].find(
    b => b.textContent?.trim() === label || b.getAttribute('aria-label') === label,
  )
  if (!target) throw Error(label)
  return target
}
const click = (name: string) => act(() => button(name).click())
const input = () => query<HTMLInputElement>('.photo-picker input[type=file]')
const change = (label: string, value: string) =>
  act(() => {
    const el = query<HTMLTextAreaElement>(`textarea[aria-label=${label}]`)
    el.value = value
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
const fill = async () => {
  await change('虚构记录', fields.values.summary)
  await change('执行说明', fields.note)
}
const sender = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()
const posts = () => sender.mock.calls.filter(([url, init]) => url.includes('/production/') && init.method === 'POST')
const photoReads = () => sender.mock.calls.filter(([url]) => url.includes('/photos/'))
const session = () => ({
  username: randomUUID(),
  password: randomUUID(),
  role: 'operator',
  actorId: randomBytes(16).toString('hex'),
  token: randomBytes(32).toString('base64url'),
  stations: ['S1'],
  expiresAt: new Date(Date.now() + 60000).toISOString(),
})
const first = session(),
  second = session()
let onPost: ((data: ProductionTask) => Response) | undefined
let onRead: ((photo: NewPhoto) => Response | Promise<Response>) | undefined
let reject = 0
let stationName = ''
beforeEach(() => {
  row = assigned()
  neighbors = []
  onPost = undefined
  onRead = undefined
  reject = 0
  stationName = '虚构站'
  originals.clear()
  sender.mockReset().mockImplementation(async (url, init) => {
    const endpoint = url.slice(base.length)
    if (endpoint === '/login') {
      const { password: _, ...account } = JSON.parse(String(init.body)).username === first.username ? first : second
      return Response.json(account)
    }
    if (endpoint === '/logout') return Response.json({ ok: true })
    if (endpoint === '/stations') return Response.json([{ id: 'S1', name: stationName }])
    if (endpoint === '/stations/S1/tasks') return Response.json([])
    if (endpoint === path) return Response.json([...neighbors, row])
    const task = `${path}/${row.id}`
    if (endpoint === task) return Response.json(row)
    if (endpoint.startsWith(`${task}/photos/`)) {
      const original = originals.get(endpoint.split('/').at(-1) ?? '')
      if (original) return onRead ? onRead(original) : image(original)
    }
    if (endpoint === `${task}/submissions` || endpoint === `${task}/actions`) {
      if (reject) return Response.json({}, { status: reject })
      const body = JSON.parse(String(init.body))
      if ('taskRevision' in body && body.taskRevision !== row.taskRevision) return Response.json({}, { status: 409 })
      write(body.photos, body.note, body.itemResults)
      if (row.taskRevision) row.taskRevision = randomBytes(32).toString('hex')
      return onPost ? onPost(structuredClone(row)) : Response.json(row)
    }
    return Response.json({}, { status: 404 })
  })
  vi.stubGlobal('fetch', sender)
  vi.spyOn(cards, 'makeSample').mockReturnValue(png)
  vi.spyOn(HTMLImageElement.prototype, 'decode').mockResolvedValue(undefined)
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:virtual')
  vi.spyOn(URL, 'revokeObjectURL')
})
const unmount = () => act(() => render(null, root))
afterEach(async () => {
  await unmount()
  vi.unstubAllGlobals()
  sessionStorage.clear()
  localStorage.clear()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})
async function open() {
  await click('生产待办')
  await wait(row.title)
  await act(() => query<HTMLButtonElement>('.production .row').click())
  await wait('执行说明')
}
async function login(user = first) {
  query<HTMLInputElement>('[name=username]').value = user.username
  query<HTMLInputElement>('[name=password]').value = user.password
  await click('登录')
  await wait('暂无巡检任务')
}
async function mount(mode = 'demo') {
  vi.stubEnv('VITE_IDENTITY_MODE', mode)
  vi.stubEnv('VITE_API_BASE', base)
  await act(() => render(<PadRoot />, root))
  if (mode === 'local') await login()
  else await wait('暂无巡检任务')
  await open()
}
async function send() {
  await click(row.status === 'returned' ? '重新提交' : '提交执行结果')
  await click('确认提交')
}

const stationLabel = () => query('.start-summary strong').textContent
const reconnect = async () => {
  const before = sender.mock.calls.length
  await act(() => {
    window.dispatchEvent(new Event('offline'))
  })
  expect(stationLabel()).toBe('S1')
  await act(() => {
    window.dispatchEvent(new Event('online'))
  })
  expect(stationLabel()).toBe('S1')
  expect(sender.mock.calls).toHaveLength(before)
}

it('账号生产复联后只读回查本站及当前单，不加载巡检、不改文字与待交照片', async () => {
  await mount('local')
  await fill()
  await click('光伏阵列')
  const saved = JSON.stringify(sessionStorage)
  await click('开工检查')
  expect(stationLabel()).toBe('虚构站 · S1')
  await reconnect()
  const before = sender.mock.calls.length
  stationName = '虚构更名站'
  await click('只读回查')
  await wait('已连接')
  expect(stationLabel()).toBe('虚构更名站 · S1')
  expect(query('.station').textContent).toBe('虚构更名站')
  expect(root.textContent).not.toContain('虚构二站')
  expect(root.querySelector('select[aria-label=作业站点]')).toBeNull()
  expect(sender.mock.calls.slice(before).map(([url, init]) => [init.method, url])).toEqual([
    ['GET', base + '/stations'],
    ['GET', base + path],
    ['GET', base + path + '/' + row.id],
  ])
  expect(query<HTMLTextAreaElement>('[aria-label=执行说明]').value).toBe(fields.note)
  expect(query<HTMLTextAreaElement>('[aria-label=虚构记录]').value).toBe(fields.values.summary)
  expect(query('.picture-open img').getAttribute('src')).toBe(png.dataUrl)
  expect(JSON.stringify(sessionStorage)).toBe(saved)
  expect(posts()).toHaveLength(0)
  await click('巡检任务')
  await click('开工检查')
  expect(stationLabel()).toBe('虚构更名站 · S1')
})

it('账号生产复联前已丢失带图回执，核名不重发也不清除对照稿', async () => {
  await mount('local')
  await fill()
  await click('光伏阵列')
  onPost = () => {
    throw new TypeError('offline')
  }
  await send()
  await wait('提交结果未核实')
  await click('开工检查')
  await reconnect()
  const before = sender.mock.calls.length
  stationName = '虚构恢复站'
  await click('只读回查')
  await wait('无法确认提交人')
  expect(stationLabel()).toBe('虚构恢复站 · S1')
  const detail = `${base}${path}/${row.id}`
  expect(sender.mock.calls.slice(before).map(([url, init]) => [init.method ?? 'GET', url])).toEqual([
    ['GET', base + '/stations'],
    ['GET', base + path],
    ['GET', detail],
    ['GET', `${detail}/photos/${lastPhotos(row)[0].id}`],
  ])
  expect(root.textContent).not.toContain('已核对本次提交')
  expect(root.querySelectorAll('.old-draft .photo-tile')).toHaveLength(1)
  expect(sessionStorage.length).toBe(1)
  expect(posts()).toHaveLength(1)
})

it('账号生产复联时清单暂不可用，保稿留在本页，重新读取及刷新均能核名', async () => {
  await mount('local')
  await fill()
  const saved = JSON.stringify(sessionStorage)
  await click('开工检查')
  await reconnect()
  const before = sender.mock.calls.length
  sender.mockRejectedValueOnce(new TypeError('offline'))
  await click('只读回查')
  await wait('待核对')
  expect(sender.mock.calls.slice(before).map(([url]) => url)).toEqual([base + '/stations'])
  expect(stationLabel()).toBe('S1')
  expect(JSON.stringify(sessionStorage)).toBe(saved)
  await click('返回列表')
  await reconnect()
  sender.mockResolvedValueOnce(Response.json([{ id: 'S2', name: '虚构二站' }, { id: 'S1', name: '虚构恢复站' }]))
  await click('重新读取')
  await wait('已连接')
  expect(stationLabel()).toBe('虚构恢复站 · S1')
  expect(root.textContent).not.toContain('虚构二站')
  expect(root.querySelector('select[aria-label=作业站点]')).toBeNull()
  stationName = '虚构再更名站'
  await click('刷新')
  await wait('已连接')
  expect(stationLabel()).toBe('虚构再更名站 · S1')
  expect(JSON.stringify(sessionStorage)).toBe(saved)
  expect(posts()).toHaveLength(0)
})

it.each(['无本站', '站号重复', '站名为空', '401', '403'])('账号生产复联核名遇到%s时撤下作业页且不取生产单', async cause => {
  await mount('local')
  await fill()
  const saved = JSON.stringify(sessionStorage)
  await click('开工检查')
  await reconnect()
  const before = sender.mock.calls.length
  const site = { id: 'S1', name: '虚构失效站' }
  const rows =
    cause === '站号重复' ? [site, site] : cause === '站名为空' ? [{ ...site, name: ' ' }] : [{ ...site, id: 'S2' }]
  sender.mockResolvedValueOnce(Response.json(rows, { status: Number(cause) || 200 }))
  await click('只读回查')
  await wait('本机账号登录')
  expect(root.querySelector('.production,.start-check')).toBeNull()
  expect(root.textContent).not.toContain(site.name)
  expect(sender.mock.calls.slice(before).map(([url]) => url)).toEqual([base + '/stations', base + '/logout'])
  expect(JSON.stringify(sessionStorage)).toBe(saved)
  expect(posts()).toHaveLength(0)
})

it.each(['再次断网', '退出换人', '返回巡检'])('账号生产复联核名时%s，迟到响应不换名也不再取单', async event => {
  await mount('local')
  await fill()
  await click('开工检查')
  await reconnect()
  const slow = pauseDecode()
  sender.mockImplementationOnce(async () => {
    await slow.result
    return Response.json([{ id: 'S1', name: '虚构迟到站' }])
  })
  await click('只读回查')
  const [url, init] = sender.mock.calls.at(-1)!
  expect(url).toBe(base + '/stations')
  if (event === '再次断网') {
    await reconnect()
    stationName = '虚构恢复站'
    await click('只读回查')
    await wait('已连接')
    expect(stationLabel()).toBe('虚构恢复站 · S1')
  } else if (event === '退出换人') {
    await click('退出登录')
    await wait('已退出登录')
    await login(second)
    await open()
    await click('开工检查')
    expect(stationLabel()).toBe('虚构站 · S1')
    expect(query<HTMLTextAreaElement>('[aria-label=执行说明]').value).toBe('')
  } else {
    await click('巡检任务')
    await click('开工检查')
    expect(stationLabel()).toBe('S1')
  }
  expect(init.signal?.aborted).toBe(true)
  const label = stationLabel()
  const before = sender.mock.calls.length
  await act(async () => {
    slow.finish()
    await slow.result
  })
  expect(stationLabel()).toBe(label)
  expect(sender.mock.calls).toHaveLength(before)
  expect(posts()).toHaveLength(0)
})

it.each(['demo', 'local'])('生产清单 %s 逐单隔离异常，正常待办可以附图提交', async mode => {
  write([png])
  const damaged = { ...row, title: '虚构异常标题' }
  neighbors = [
    { ...damaged, id: 'wrong-results', itemResults: { summary: '虚构矛盾结果' } },
    { ...damaged, id: 'no-items', items: [] },
    { ...damaged, id: 'wrong-flow', history: [{ ...damaged.history[0], role: 'reviewer' }, damaged.history[1]] },
  ]
  row = assigned()
  await mount(mode)
  const issues = query('.production-issues')
  expect(issues.textContent).toContain('已隔离 3 张异常工单')
  for (const bad of neighbors) expect(issues.textContent).toContain(`#${bad.id}`)
  for (const reason of ['末次提交', '执行项', '下达记录']) expect(issues.textContent).toContain(reason)
  expect(root.textContent).not.toContain(damaged.title)
  expect(root.querySelectorAll('.production .row')).toHaveLength(1)
  expect(issues.querySelector('button')).toBeNull()
  expect(photoReads()).toHaveLength(0)
  await fill()
  await click('光伏阵列')
  await click('刷新')
  await vi.waitFor(() => expect(button('提交执行结果').disabled).toBe(false))
  await send()
  await wait('已核对本次提交')
  expect(posts()).toHaveLength(1)
  expect(posts()[0][0]).toBe(`${base}${path}/${row.id}/submissions`)
  expect(lastPhotos(row)).toHaveLength(1)
  expect(sender.mock.calls.some(([url]) => neighbors.some(bad => url.includes(bad.id)))).toBe(false)
})

it.each(['demo', 'local'])('生产执行 %s 图卡、文件、排序、退回混选、原件与归档分轮查看', async mode => {
  await mount(mode)
  const storage = mode === 'demo' ? localStorage : sessionStorage
  await click('光伏阵列')
  await pickFile(input(), sampleFile(jpeg))
  await wait('已选 2 / 3')
  await fill()
  await click('前移第 2 张')
  expect(query('.photo-sequence li').textContent).toContain(jpeg.name)
  await click('提交执行结果')
  expect(query('dialog.execution-confirm li').textContent).toContain(jpeg.name)
  await click('取消')
  expect(posts()).toHaveLength(0)
  expect(JSON.stringify(storage)).not.toContain(jpeg.name)
  await send()
  await wait('执行结果已提交')
  expect(posts()[0][0]).toBe(`${base}${path}/${row.id}/submissions`)
  expect(JSON.parse(String(posts()[0][1].body))).toEqual({
    action: 'submit',
    version: 1,
    note: fields.note,
    itemResults: fields.values,
    photos: [jpeg, png],
  })
  expect(storage.length).toBe(0)
  expect(
    photoReads()
      .slice(0, 2)
      .map(([url]) => url),
  ).toEqual(lastPhotos(row).map(p => `${base}${path}/${row.id}/photos/${p.id}`))
  const keep = lastPhotos(row)[1]
  review('return')
  await click('刷新工单')
  await wait('退回原因')
  expect(query('.photo-picker').textContent).toContain('已选 0 / 3')
  await act(() => root.querySelectorAll<HTMLButtonElement>('.photo-tile [aria-pressed]')[1].click())
  await pickFile(input(), sampleFile(jpeg))
  await wait('已选 2 / 3')
  await click('后移第 1 张')
  await change('执行说明', '虚构补充图卡')
  await send()
  await wait('执行结果已提交')
  expect(JSON.parse(String(posts()[1][1].body))).toMatchObject({
    version: 3,
    note: '虚构补充图卡',
    photos: [jpeg, { id: keep.id }],
  })
  expect(lastPhotos(row)[1]).toEqual(keep)
  review('archive')
  await click('刷新工单')
  await wait('执行结果已归档')
  await act(() => query<HTMLElement>('.timeline summary').click())
  await click('查看第 1 次填报照片（2 张）')
  await click('查看第 2 次填报照片（2 张）')
  await vi.waitFor(() => expect(root.querySelectorAll('.history-photos .picture-open img')).toHaveLength(4))
  await act(() => query<HTMLButtonElement>('.history-photos .picture-open').click())
  expect(query('.history-photos dialog[open] strong').textContent).toContain('第 1 次填报')
  expect(root.querySelector('.production-fields')).toBeNull()
  for (const [, init] of [...posts(), ...photoReads()]) {
    const headers = new Headers(init.headers)
    expect(headers.has('Authorization')).toBe(mode === 'local')
    expect(headers.has('X-Demo-Role')).toBe(mode === 'demo')
    expect(init.cache).toBe('no-store')
  }
  await click('巡检任务')
  expect(URL.revokeObjectURL).toHaveBeenCalled()
  expect(root.querySelector('.photo-tile')).toBeNull()
})

it.each(['demo', 'local'])('生产拍摄 %s 副本须确认，原件、图卡和副本共三张，退回可沿用或替换', async mode => {
  mockCapture()
  await mount(mode)
  await fill()
  const camera = () => query<HTMLInputElement>('input[capture="environment"]')
  const source = sampleFile(png, '虚构待拍纸稿.png')
  await pickFile(input(), source)
  await wait('已选 1 / 3')
  await click('光伏阵列')
  await pickFile(camera(), source)
  await wait('核对拍摄副本')
  expect(button('提交执行结果').disabled).toBe(true)
  expect(button('巡检任务').disabled).toBe(true)
  expect(root.querySelectorAll('.photo-tile')).toHaveLength(2)
  await click('确认添加副本')
  await wait('已选 3 / 3')
  expect(camera().disabled).toBe(true)
  expect(button('拍摄虚构样例').disabled).toBe(true)
  expect(input().disabled).toBe(true)
  expect(button('设备铭牌').disabled).toBe(true)
  expect(JSON.stringify(mode === 'demo' ? localStorage : sessionStorage)).not.toMatch(
    /拍摄副本|待拍纸稿|data:image|blob:/,
  )
  await click('前移第 3 张')
  await click('提交执行结果')
  expect(query('.execution-confirm').textContent).toContain(copy.name)
  expect(posts()).toHaveLength(0)
  await click('确认提交')
  await wait('执行结果已提交')
  expect(JSON.parse(String(posts()[0][1].body)).photos).toEqual([{ ...png, name: source.name }, copy, png])
  const keep = lastPhotos(row)[1]
  review('return')
  await click('刷新工单')
  await wait('退回原因')
  await act(() => root.querySelectorAll<HTMLButtonElement>('.photo-tile [aria-pressed]')[1].click())
  await change('执行说明', '虚构补拍')
  await pickFile(camera(), sampleFile(jpeg))
  await wait('核对拍摄副本')
  await click('确认添加副本')
  await wait('已选 2 / 3')
  expect(posts()).toHaveLength(1)
  await send()
  await wait('执行结果已提交')
  expect(JSON.parse(String(posts()[1][1].body)).photos).toEqual([{ id: keep.id }, copy])
  review('archive')
  await click('刷新工单')
  await wait('执行结果已归档')
  expect(root.querySelector('input[capture]')).toBeNull()
})

it('生产拍摄核对框直接关闭或离页换人，不写入草稿也不交给下一位', async () => {
  mockCapture()
  await mount('local')
  await fill()
  const stored = JSON.stringify(sessionStorage)
  const choose = async () => {
    await pickFile(query<HTMLInputElement>('input[capture]'), sampleFile(png))
    await wait('核对拍摄副本')
  }
  await choose()
  await act(() => query<HTMLDialogElement>('.capture-review').close())
  await vi.waitFor(() => expect(button('提交执行结果').disabled).toBe(false))
  expect(JSON.stringify(sessionStorage)).toBe(stored)
  await choose()
  const stale = button('确认添加副本')
  await act(() => {
    window.dispatchEvent(new Event('pagehide'))
  })
  await wait('登录')
  await login(second)
  await open()
  await act(() => stale.click())
  expect(root.querySelector('.capture-review,.photo-tile')).toBeNull()
  expect(query<HTMLTextAreaElement>('.production-note textarea').value).toBe('')
  expect(JSON.stringify(sessionStorage)).toBe(stored)
  expect(posts()).toHaveLength(0)
})

it('文字稿不落新图和文件名，切页保留顺序，重开需明确补选或放弃，无图仍走原接口', async () => {
  await mount()
  await fill()
  await pickFile(input(), sampleFile(jpeg, '虚构本机文件.jpeg'))
  await wait('已选 1 / 3')
  await click('光伏阵列')
  await click('巡检任务')
  await open()
  expect(query('.photo-sequence li').textContent).toContain('虚构本机文件.jpeg')
  expect(new ProductionDrafts().read(row)).toMatchObject({ note: fields.note, missingPhotos: 2 })
  expect(JSON.stringify(localStorage)).not.toMatch(/虚构本机文件|虚构色块|base64|dataUrl/)
  await unmount()
  await mount()
  await wait('需重选 2 张')
  expect(button('提交执行结果').disabled).toBe(true)
  await click('光伏阵列')
  await click('本次不补这 1 张')
  await click('移除')
  await send()
  await wait('执行结果已提交')
  expect(posts()[0][0]).toBe(`${base}${path}/${row.id}/actions`)
  expect(JSON.parse(String(posts()[0][1].body))).not.toHaveProperty('photos')
  expect(photoReads()).toHaveLength(0)
})

it('读图中锁定操作，取消和退出后迟到文件都不写入下一次选择', async () => {
  await mount('local')
  await fill()
  for (const exit of [false, true]) {
    const slow = pauseDecode()
    vi.mocked(HTMLImageElement.prototype.decode).mockReturnValueOnce(slow.result)
    await pickFile(input(), sampleFile(png))
    await wait('正在读取本机图片')
    for (const label of ['巡检任务', '提交执行结果', '光伏阵列', '刷新']) expect(button(label).disabled).toBe(true)
    if (exit) {
      await click('退出登录')
      await login(second)
      await open()
    } else await click('取消读取')
    await act(async () => {
      slow.finish()
      await slow.result
    })
    expect(root.querySelector('.photo-tile')).toBeNull()
  }
  expect(query<HTMLTextAreaElement>('.production-note textarea').value).toBe('')
  expect(posts()).toHaveLength(0)
})

it.each([404, 409])('不支持带图或版本冲突 %i，保稿，不自动退回无图提交', async status => {
  await mount()
  await fill()
  await click('光伏阵列')
  reject = status
  await send()
  await wait(status === 404 ? '未提供生产照片提交' : '工单版本或流转状态已变更')
  expect(button('提交执行结果').disabled).toBe(true)
  await click('只读回查')
  await wait('已连接')
  expect(posts()).toHaveLength(1)
  expect(query('.photo-picker').textContent).toContain('已选 1 / 3')
  expect(new ProductionDrafts().read(row)?.missingPhotos).toBe(1)
  reject = 0
  await click('移除')
  await send()
  await wait('执行结果已提交')
  expect(posts()[1][0]).toMatch(/\/actions$/)
})

it.each(['丢失', '错单', '漏图', '错序', '假摘要'])('带图回执%s，不清稿、不盲重发，恢复后能够核对', async kind => {
  await mount()
  await fill()
  await click('光伏阵列')
  await pickFile(input(), sampleFile(jpeg))
  await wait('已选 2 / 3')
  onPost = task => {
    if (kind === '丢失') throw new TypeError()
    if (kind === '错单') task.id = 'other'
    if (kind === '漏图') lastPhotos(task).pop()
    if (kind === '错序') lastPhotos(task).reverse()
    if (kind === '假摘要') lastPhotos(task)[0].sha256 = 'b'.repeat(64)
    return Response.json(task)
  }
  await send()
  await wait('提交结果未核实')
  expect(new ProductionDrafts().read(row)).toMatchObject({ missingPhotos: 2, pending: true })
  expect(JSON.stringify(localStorage)).not.toMatch(/虚构色块|base64|dataUrl/)
  await click('只读回查')
  await wait('无法确认提交人')
  expect(root.textContent).not.toContain('已核对本次提交')
  expect(root.querySelectorAll('.old-draft .photo-tile')).toHaveLength(2)
  expect(posts()).toHaveLength(1)
  expect(localStorage.length).toBe(1)
  expect(root.querySelector('.production-fields')).toBeNull()
})

it('新图同名同大小，交换图号和完整元数据后仍按实际字节拒绝，原稿不丢失', async () => {
  const [first, second] = await colorBlocks(9, 7)
  const photos = [first, { ...second, name: first.name }]
  expect(bytes(first)).toHaveLength(bytes(second).length)
  const call = productionRequest
  onPost = task => {
    lastPhotos(row).reverse()
    lastPhotos(task).reverse()
    return Response.json(task)
  }
  await expect(submitExecution(call, row, { ...fields, photos }, new AbortController().signal)).rejects.toThrow('原件')
  expect(photoReads()).toHaveLength(1)
  expect(posts()).toHaveLength(1)
})

it('原件先不符，手动二次回查之前不清稿，正确回执和原件一致才清本轮', async () => {
  await mount()
  await fill()
  await click('光伏阵列')
  onRead = () => image(jpeg)
  await send()
  await wait('提交结果未核实')
  await click('只读回查')
  await wait('照片原件尚未核实')
  expect(localStorage.length).toBe(1)
  expect(root.textContent).not.toContain('已核对本次提交')
  onRead = undefined
  await click('刷新工单')
  await wait('已核对本次提交')
  expect(posts()).toHaveLength(1)
  expect(localStorage.length).toBe(0)
})

it('原图响应与历史摘要不一致，拦截预览，可重读，权限失效撤下旧内容', async () => {
  const [a, b] = await colorBlocks(6, 12)
  write([a])
  onRead = () => image(b)
  await mount()
  await wait('工单记录的摘要不符')
  expect(URL.createObjectURL).not.toHaveBeenCalled()
  onRead = () => new Response(bytes(a), { headers: { 'Content-Type': 'image/png', 'Content-Digest': 'bad' } })
  await act(() => query<HTMLButtonElement>('.picture-error button').click())
  await wait('照片摘要与本次下载不符')
  onRead = undefined
  await act(() => query<HTMLButtonElement>('.picture-error button').click())
  await vi.waitFor(() => expect(URL.createObjectURL).toHaveBeenCalledOnce())
  onRead = () => new Response(null, { status: 403 })
  await click('刷新工单')
  await wait('当前身份无权查看照片')
  expect(root.querySelector('.sheet,.row')).toBeNull()
  expect(URL.revokeObjectURL).toHaveBeenCalled()
})

it('错站、错任务、跨轮回借、重复引用、历史摘要或照片编号畸形均拒绝', async () => {
  const signal = new AbortController().signal
  write([png])
  const [old] = lastPhotos(row)
  const call = vi.fn<typeof productionRequest>()
  await expect(readOriginal(call, { ...row, stationId: 'S2' }, old, signal)).rejects.toThrow('其他站点')
  await expect(readOriginal(call, assigned(), old, signal)).rejects.toThrow('不属于')
  expect(call).not.toHaveBeenCalled()
  for (const change of [
    { sha256: 'x' },
    { id: '../wrong' },
    { name: '虚'.repeat(101) },
    { size: 524289 },
    { dataUrl: '不允许' },
  ]) {
    const bad = structuredClone(row)
    Object.assign(lastPhotos(bad)[0], change)
    await expect(productionDetail(async () => bad, row.id, signal)).rejects.toThrow('不符')
  }
  review('return')
  expect(submission(row, { ...fields, photos: [{ id: old.id }, { id: old.id }] })).toBeUndefined()
  expect(submission(row, { ...fields, photos: [png, jpeg, png, jpeg] })).toBeUndefined()
  write()
  review('return')
  expect(submission(row, { ...fields, photos: [{ id: old.id }] })).toBeUndefined()
  write()
  row.history[row.history.length - 1].photos = [old]
  await expect(productionList(async () => [row], signal)).resolves.toEqual([])
  await expect(productionDetail(async () => row, row.id, signal)).rejects.toThrow('不符')
})

it('服务标记原件损坏时只读文字，保留原稿，正常邻单可办，原件修复后恢复', async () => {
  write([png])
  review('return')
  await mount()
  await change('执行说明', '虚构修订原稿')
  const previous = localStorage.getItem(localStorage.key(0) ?? '')
  const good = row
  row = structuredClone(good)
  lastPhotos(row)[0].sha256 = '数据不符'
  row.photosUnavailable = true
  const signal = new AbortController().signal
  const neighbor = { ...assigned(), id: 'virtual-neighbor' }
  const [damaged, healthy] = await productionList(async () => [row, neighbor], signal)
  expect(lastPhotos(damaged)).toEqual([])
  expect(submission(damaged, fields)).toBeUndefined()
  expect(submission(healthy, fields)).toMatchObject({ action: 'submit' })
  await expect(productionList(async () => [{ ...row, stationId: 'S2' }, neighbor], signal)).rejects.toThrow('不符')
  await click('刷新')
  await wait('照片原件缺失')
  expect(query('.production-issues').textContent).toContain('1 张工单照片异常')
  expect(root.querySelector('.photo-tile,.production-fields,.primary')).toBeNull()
  expect(query('.readback').textContent).toContain(fields.note)
  expect(localStorage.getItem(localStorage.key(0) ?? '')).toBe(previous)
  row = good
  await click('刷新工单')
  await wait('退回原因')
  expect(query<HTMLTextAreaElement>('.production-note textarea').value).toBe('虚构修订原稿')
  expect(posts()).toHaveLength(0)
})

it('生产文件名上限、三张上限、同名顺序和逐张移除', async () => {
  await mount()
  await fill()
  await pickFile(input(), sampleFile(png, '虚'.repeat(101)))
  await wait('100 字以内')
  const [a, b, c] = await colorBlocks(6, 7)
  for (const [index, photo] of [a, b, c].entries()) {
    await pickFile(input(), sampleFile(photo, a.name))
    await wait(`已选 ${index + 1} / 3`)
  }
  expect(input().disabled).toBe(true)
  expect(button('光伏阵列').disabled).toBe(true)
  await click('前移第 3 张')
  await act(() => root.querySelectorAll<HTMLButtonElement>('.photo-tile button[aria-label^=移除]')[2].click())
  await send()
  await wait('执行结果已提交')
  expect(JSON.parse(String(posts()[0][1].body)).photos).toEqual([a, { ...c, name: a.name }])
})

it('已收到回执但原件读取时退出，迟到结果不清稿，原人重登仅恢复文字对照', async () => {
  await mount('local')
  await fill()
  await click('光伏阵列')
  const slow = pauseDecode()
  onRead = async photo => {
    await slow.result
    return image(photo)
  }
  await send()
  await vi.waitFor(() => expect(photoReads()).toHaveLength(1))
  const signal = photoReads()[0][1].signal
  expect(JSON.stringify(sessionStorage)).not.toMatch(/虚构色块|base64|dataUrl/)
  await click('退出登录')
  expect(signal?.aborted).toBe(true)
  await login(second)
  await act(async () => {
    slow.finish()
    await slow.result
  })
  expect(URL.createObjectURL).not.toHaveBeenCalled()
  onRead = undefined
  await open()
  await wait('执行结果已提交')
  expect(root.querySelector('.old-draft')).toBeNull()
  await click('退出登录')
  await login()
  await open()
  await wait('本机未保存 1 张新图')
  expect(root.querySelector('.old-draft img')).toBeNull()
  expect(root.textContent).not.toContain('已核对本次提交')
  expect(posts()).toHaveLength(1)
})

it.each(['demo', 'local'])('生产 %s 退回后切换旧图不能减少待补新图', async mode => {
  write([png])
  review('return')
  await mount(mode)
  await click('保留此图')
  await click('光伏阵列')
  await unmount()
  await mount(mode)
  await wait('需重选 1 张')
  await click('已保留 · 移除')
  await click('保留此图')
  expect(root.textContent).toContain('还有 1 张照片需要重新选择')
  expect(button('重新提交').disabled).toBe(true)
  await click('光伏阵列')
  await send()
  await wait('执行结果已提交')
  expect(posts()).toHaveLength(1)
  expect(JSON.parse(String(posts()[0][1].body)).photos).toHaveLength(2)
})

it('退回稿重开只保留本单引用和待补张数，重排后可只发引用', async () => {
  write([png, jpeg])
  const old = lastPhotos(row)
  review('return')
  await mount()
  await act(() => root.querySelectorAll<HTMLButtonElement>('.photo-tile [aria-pressed]')[1].click())
  await click('光伏阵列')
  await act(() => root.querySelectorAll<HTMLButtonElement>('.photo-tile [aria-pressed]')[0].click())
  await unmount()
  await mount()
  await wait('需重选 1 张')
  expect(button('重新提交').disabled).toBe(true)
  await click('本次不补这 1 张')
  await click('前移第 2 张')
  await send()
  await wait('执行结果已提交')
  expect(JSON.parse(String(posts()[0][1].body)).photos).toEqual(old.map(({ id }) => ({ id })))
  expect(lastPhotos(row)).toEqual(old)
  expect(localStorage.length).toBe(0)
})

it.each(['清除', '改写'])('确认框打开后另一页%s生产稿，确认不发请求，保留本页选图直至主动舍弃', async action => {
  await mount()
  await fill()
  await click('光伏阵列')
  await click('提交执行结果')
  const other = new ProductionDrafts()
  const previous = other.read(row)!
  if (action === '清除') expect(other.remove(previous)).toBe(true)
  else other.save(row, { ...fields, note: '虚构另一页已保存' }, previous)
  const before = JSON.stringify(localStorage)
  await click('确认提交')
  expect(posts()).toHaveLength(0)
  expect(root.textContent).toContain('其他页面')
  expect(root.textContent).toContain('仅暂存本页，请勿关闭')
  expect(root.textContent).not.toContain('已保存本机草稿')
  expect(query('.photo-picker').textContent).toContain('已选 1 / 3')
  expect(button('提交执行结果').disabled).toBe(true)
  await click('舍弃本页修改')
  await click('取消')
  await click('刷新')
  await wait('已连接')
  expect(query('.photo-picker').textContent).toContain('已选 1 / 3')
  await click('舍弃本页修改')
  await click('确认舍弃')
  expect(JSON.stringify(localStorage)).toBe(before)
  await click('只读回查')
  await wait('已连接')
  expect(query<HTMLTextAreaElement>('textarea[aria-label=执行说明]').value).toBe(
    action === '清除' ? '' : '虚构另一页已保存',
  )
  expect(root.textContent).not.toContain('其他页面')
  expect(posts()).toHaveLength(0)
})

it('另一页清稿后只改生产说明不复活旧执行项，继续输入和选图仍留本页', async () => {
  await mount()
  await fill()
  const other = new ProductionDrafts()
  expect(other.remove(other.read(row)!)).toBe(true)
  await change('执行说明', '虚构续改')
  expect(localStorage.length).toBe(0)
  await change('执行说明', '虚构本页后续')
  await click('光伏阵列')
  expect(query<HTMLTextAreaElement>('textarea[aria-label=执行说明]').value).toBe('虚构本页后续')
  expect(query('.photo-picker').textContent).toContain('已选 1 / 3')
  expect(localStorage.length).toBe(0)
  expect(button('提交执行结果').disabled).toBe(true)
  expect(posts()).toHaveLength(0)
})

it('另一页提交待核时本页续填，转为对照稿仍提示仅本页、保留新图并提醒关闭风险', async () => {
  await mount()
  await fill()
  const other = new ProductionDrafts()
  const pending = other.save(row, fields, other.read(row), true)
  await change('执行说明', '虚构本页补记')
  await click('光伏阵列')
  expect(other.read(row)).toEqual(pending)
  write()
  expect(other.remove(pending)).toBe(true)
  await click('刷新')
  await wait('执行结果已提交')
  expect(query('.old-draft').textContent).toContain('虚构本页补记')
  expect(query('.old-draft').textContent).toContain('仅暂存本页，请勿关闭')
  expect(query('.old-draft').textContent).toContain(png.name)
  const close = new Event('beforeunload', { cancelable: true })
  window.dispatchEvent(close)
  expect(close.defaultPrevented).toBe(true)
  expect(localStorage.length).toBe(0)
  await click('舍弃本页修改')
  await click('确认舍弃')
  await click('只读回查')
  await wait('已连接')
  expect(root.querySelector('.old-draft')).toBeNull()
  expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(true)
  expect(posts()).toHaveLength(0)
})

it('生产草稿删除权限故障，回查不丢本页原图，恢复权限后可再舍弃', async () => {
  await mount()
  await fill()
  await click('光伏阵列')
  const store = localStorage
  vi.stubGlobal('localStorage', {
    getItem: store.getItem.bind(store),
    removeItem: () => { throw new DOMException('denied') },
  })
  await click('舍弃草稿')
  await click('确认舍弃')
  vi.stubGlobal('localStorage', store)
  await click('只读回查')
  await wait('已连接')
  expect(query('.photo-picker').textContent).toContain('已选 1 / 3')
  expect(root.textContent).not.toContain('其他页面')
  await click('舍弃草稿')
  await click('确认舍弃')
  expect(localStorage.length).toBe(0)
  expect(posts()).toHaveLength(0)
})

it.each(['demo', 'local'])('生产 %s 写入失败但可读取，带图交后回执中断，顶部明确仅本页', async mode => {
  await mount(mode)
  const key = mode === 'demo' ? 'localStorage' : 'sessionStorage'
  const storage = globalThis[key]
  vi.stubGlobal(key, {
    getItem: storage.getItem.bind(storage),
    setItem: () => { throw new DOMException('quota') },
  })
  await fill()
  await click('光伏阵列')
  onPost = () => { throw new TypeError('虚构回执中断') }
  await send()
  await wait('提交结果未核实')
  const message = query('.notice span').textContent
  expect(message).toContain('仅暂存本页，请勿关闭')
  expect(message).not.toContain('草稿已保留')
  expect(message).toContain('勿重复提交')
  expect(query('.photo-picker').textContent).toContain('已选 1 / 3')
  expect(storage.length).toBe(0)
  vi.stubGlobal(key, storage)
  await click('只读回查')
  await wait('无法确认提交人')
  expect(query('.old-draft').textContent).toContain('仅暂存本页，请勿关闭')
  expect(query('.old-draft').textContent).toContain(png.name)
  expect(posts()).toHaveLength(1)
})

it.each(['demo', 'local'])('生产 %s 刷新时读不到本机稿，保留本页原图与文字，恢复回查不清稿', async mode => {
  await mount(mode)
  await fill()
  await click('光伏阵列')
  const key = mode === 'demo' ? 'localStorage' : 'sessionStorage'
  const store = globalThis[key]
  const raw = JSON.stringify(store)
  vi.stubGlobal(key, { getItem: () => { throw new DOMException('denied') } })
  await click('刷新')
  await wait('无法读取本机生产草稿')
  expect(query<HTMLTextAreaElement>('textarea[aria-label=执行说明]').value).toBe(fields.note)
  expect(button('提交执行结果').disabled).toBe(true)
  expect(query('.photo-picker').textContent).toContain('已选 1 / 3')
  vi.stubGlobal(key, store)
  await click('只读回查')
  await wait('已连接')
  expect(query('.photo-picker').textContent).toContain('已选 1 / 3')
  expect(button('提交执行结果').disabled).toBe(false)
  expect(JSON.stringify(store)).toBe(raw)
  expect(posts()).toHaveLength(0)
})

function withoutUUID() {
  vi.stubGlobal('crypto', { getRandomValues: crypto.getRandomValues.bind(crypto), subtle: crypto.subtle })
}

it.each(['demo', 'local'])('无 randomUUID 时 %s 首次修订退回稿可正常核对、提交和清稿', async mode => {
  withoutUUID()
  write()
  review('return')
  await mount(mode)
  const store = mode === 'demo' ? localStorage : sessionStorage
  await change('执行说明', '虚构补正')
  expect(store.length).toBe(1)
  await click('重新提交')
  expect(query('dialog').textContent).toContain('虚构补正')
  await click('确认提交')
  await wait('已核对本次提交')
  expect(posts()).toHaveLength(1)
  expect(row.result).toBe('虚构补正')
  expect(store.length).toBe(0)
})

it('无 randomUUID 时同一毫秒等量换图可区分，旧稿不能删除新稿', async () => {
  const [a, b] = await colorBlocks(16, 12)
  const replacement = { ...b, name: a.name }
  expect(bytes(a).length).toBe(bytes(replacement).length)
  expect(a.dataUrl).not.toBe(replacement.dataUrl)
  withoutUUID()
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    const page = new ProductionDrafts()
    const first = page.save(row, { ...fields, photos: [a] })
    const original = new ProductionDrafts().read(row)!
    const next = page.save(row, { ...fields, photos: [replacement] }, first)
    expect(next.revision).not.toBe(first.revision)
    expect(page.remove(first)).toBe(false)
    expect(new ProductionDrafts().read(row)).toEqual({ ...original, revision: next.revision })
    expect(original.missingPhotos).toBe(1)
    expect(JSON.stringify(localStorage)).not.toMatch(/dataUrl|base64|虚构色块/)
  } finally {
    vi.useRealTimers()
  }
})

it('无 randomUUID 时读取旧版多轮稿，只清指定轮并更新修订号', () => {
  const seed = new ProductionDrafts()
  const first = seed.save(row, fields, undefined, true)
  write()
  review('return')
  const second = seed.save(row, { ...fields, note: '虚构第二轮' }, first, true)
  write()
  review('return')
  seed.save(row, { ...fields, note: '虚构第三轮' }, second)
  const key = localStorage.key(0)!
  const old = JSON.parse(localStorage.getItem(key)!)
  old.revision = randomUUID()
  for (const copy of old.retained) copy.revision = randomUUID()
  localStorage.setItem(key, JSON.stringify(old))

  withoutUUID()
  const page = new ProductionDrafts()
  const saved = page.read(row)!
  expect(saved).toEqual(old)
  expect(page.remove(saved, 3)).toBe(true)
  const remaining = new ProductionDrafts().read(row)!
  expect(remaining.revision).not.toBe(old.revision)
  expect(remaining).toEqual({ ...old, revision: remaining.revision, retained: [old.retained[0]] })
})

const originalRevision = '01abcdef'.repeat(8)
const otherRevision = 'b'.repeat(64)

it.each([
  ['意见', 'actions'],
  ['意见', 'submissions'],
  ['旧图', 'actions'],
  ['旧图', 'submissions'],
])('原单依据在确认框后切换同版不同%s的副本，%s 仅发一次且不改另一单', async (difference, route) => {
  const [a, b] = await colorBlocks(8, 8)
  write(difference === '旧图' ? [a] : [], '虚构首报')
  review('return')
  row.taskRevision = originalRevision
  const original = row
  await mount()
  await fill()
  if (route === 'submissions') await click('光伏阵列')
  await click('重新提交')
  row = structuredClone(original)
  row.taskRevision = otherRevision
  if (difference === '意见') row.history[2].note = '虚构另一退回意见'
  else row.history[1].photos = [meta({ ...b, name: a.name })]
  const before = structuredClone(row)
  const count = originals.size
  await click('确认提交')
  await vi.waitFor(() => expect(posts()).toHaveLength(1))
  const [url, init] = posts()[0]
  expect(url).toBe(`${base}${path}/${row.id}/${route}`)
  expect(JSON.parse(String(init.body))).toEqual({
    action: 'submit',
    version: 3,
    taskRevision: originalRevision,
    note: fields.note,
    itemResults: fields.values,
    ...(route === 'submissions' ? { photos: [png] } : {}),
  })
  await wait('工单版本或流转状态已变更')
  expect(button('重新提交').disabled).toBe(true)
  await click('只读回查')
  await wait('请核对旧稿')
  expect(button('重新提交').disabled).toBe(true)
  expect(query('.old-draft').textContent).toContain(fields.note)
  const saved = new ProductionDrafts().read(row)
  expect(saved).toMatchObject({ taskRevision: originalRevision, note: fields.note, pending: false })
  expect(saved?.missingPhotos ?? 0).toBe(route === 'submissions' ? 1 : 0)
  expect(row).toEqual(before)
  expect(originals.size).toBe(count)
  expect(posts()).toHaveLength(1)
})

it('原单依据非法时隔离清单单项，详情及直接提交均拒绝', async () => {
  const signal = new AbortController().signal
  const invalidValues = [undefined, null, '', 1, [originalRevision], 'A'.repeat(64), 'z'.repeat(64), '1'.repeat(63), 'a'.repeat(65)]
  for (const value of invalidValues) {
    const invalid = { ...row, id: 'invalid', taskRevision: value } as ProductionTask
    expect(await productionList(async () => [invalid, row], signal)).toEqual([row])
    await expect(productionDetail(async () => invalid, invalid.id, signal)).rejects.toThrow('不符')
    expect(submission(invalid, fields)).toBeUndefined()
    await expect(submitExecution(productionRequest, invalid, fields, signal)).rejects.toThrow('不符')
  }
  expect(posts()).toHaveLength(0)
})

it.each(['demo', 'local'])('原单依据 %s 同版仅摘要变化，不误用原说明及新图', async mode => {
  row.taskRevision = originalRevision
  await mount(mode)
  await fill()
  await click('光伏阵列')
  const store = mode === 'demo' ? localStorage : sessionStorage
  const raw = JSON.stringify(store)
  row.taskRevision = otherRevision
  await click('刷新')
  await wait('请核对旧稿')
  expect(query<HTMLTextAreaElement>('[aria-label=执行说明]').value).toBe('')
  expect(button('提交执行结果').disabled).toBe(true)
  expect(JSON.stringify(store)).toBe(raw)
  await unmount()
  await mount(mode)
  expect(button('提交执行结果').disabled).toBe(true)
  expect(query('.old-draft').textContent).toContain('本机未保存 1 张新图')
  row.taskRevision = originalRevision
  await click('刷新')
  await wait('需重选 1 张')
  await click('光伏阵列')
  await send()
  await wait('已核对本次提交')
  expect(JSON.parse(String(posts()[0][1].body)).taskRevision).toBe(originalRevision)
  expect(posts()).toHaveLength(1)
  expect(store.length).toBe(0)
})

it('原单依据清单与详情不符时不开表，重新读取一致后可办理', async () => {
  row.taskRevision = originalRevision
  vi.stubEnv('VITE_IDENTITY_MODE', 'demo')
  vi.stubEnv('VITE_API_BASE', base)
  await act(() => render(<PadRoot />, root))
  await wait('暂无巡检任务')
  await click('生产待办')
  await wait(row.title)
  row.taskRevision = otherRevision
  await act(() => query<HTMLButtonElement>('.production .row').click())
  await wait('清单与详情不一致')
  expect(root.querySelector('.production-fields')).toBeNull()
  await click('只读回查')
  await wait('执行说明')
  await fill()
  await send()
  await wait('已核对本次提交')
  expect(JSON.parse(String(posts()[0][1].body)).taskRevision).toBe(otherRevision)
})

it.each(['旧值', '非法', '缺失'])('原单依据回执%s时不认成功，也不因同结果重读清稿', async fault => {
  row.taskRevision = originalRevision
  await mount()
  await fill()
  onPost = receipt => {
    if (fault === '缺失') delete receipt.taskRevision
    else receipt.taskRevision = fault === '旧值' ? originalRevision : 'invalid'
    return Response.json(receipt)
  }
  await send()
  await wait('提交结果未核实')
  await click('只读回查')
  await wait('无法确认提交人')
  expect(localStorage.length).toBe(1)
  expect(posts()).toHaveLength(1)
})

it('原单依据同版回执和回查不同不能清稿，重开仍保稿，归档后按前缀核实', async () => {
  row.taskRevision = originalRevision
  await mount()
  await fill()
  onPost = receipt => {
    row.taskRevision = otherRevision
    return Response.json(receipt)
  }
  await send()
  await wait('提交结果未核实')
  await unmount()
  await mount()
  expect(localStorage.length).toBe(1)
  expect(root.textContent).not.toContain('已核对本次提交')
  review('archive')
  delete row.taskRevision
  await click('刷新工单')
  await wait('已核对本次提交')
  expect(localStorage.length).toBe(0)
  expect(posts()).toHaveLength(1)
})

it('原单依据不同的存稿不可直接提交，旧格式草稿在新服务仍能沿当前工单提交', async () => {
  const store = new ProductionDrafts()
  const old = store.save(row, fields)
  row.taskRevision = originalRevision
  expect(submission(row, old)?.taskRevision).toBe(originalRevision)
  const saved = store.save(row, fields, old)
  const other = { ...row, taskRevision: otherRevision }
  expect(submission(other, saved)).toBeUndefined()
  await expect(submitExecution(productionRequest, other, saved, new AbortController().signal)).rejects.toThrow('请检查')
  expect(posts()).toHaveLength(0)
})

it('原单依据变化后同版待核稿不能改绑，回原单只读核实后恢复', async () => {
  row.taskRevision = originalRevision
  await mount()
  await fill()
  await click('提交执行结果')
  sender.mockRejectedValueOnce(new TypeError('虚构回执中断'))
  await click('确认提交')
  await wait('提交结果未核实')
  const raw = JSON.stringify(localStorage)
  row.taskRevision = otherRevision
  await click('只读回查')
  await wait('请核对旧稿')
  expect(JSON.stringify(localStorage)).toBe(raw)
  expect(button('提交执行结果').disabled).toBe(true)
  row.taskRevision = originalRevision
  await click('刷新')
  await wait('只读回查未见工单变更')
  expect(button('提交执行结果').disabled).toBe(false)
  expect(posts()).toHaveLength(1)
})
