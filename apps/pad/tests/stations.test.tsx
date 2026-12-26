// @vitest-environment happy-dom

import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { compatibleDraft, readDrafts } from '../src/drafts'
import { PadRoot } from '../src/PadRoot'
import { type ProductionTask, productionDetail, productionList, submitExecution } from '../src/production'
import { ProductionDrafts } from '../src/production-drafts'
import * as cards from '../src/sample-photos'
import { demoClient, type Task } from '../src/tasks'
import { copy, mockCapture } from './capture-fixture'
import { pauseDecode, pickFile, sampleFile } from './local-file'
import { colorBlocks, jpeg, png } from './photo-samples'

// 两站的虚构任务故意共用完整单号、版本、计划编号和执行项。
const first = { id: 'S1', name: '虚构一站' }
const trial = { id: 'T0123456789ab', name: '虚构试建站', trial: true }
const other = { id: 'T001122334455', name: '虚构另一站', trial: true }
const base = 'http://127.0.0.1:18008/api'
const at = '2026-12-02T12:00:00+08:00'
const same = 'demo-identical'
const inspection = (stationId: string): Task => ({
  id: same,
  stationId,
  planId: 'sample',
  title: `虚构巡检-${stationId}`,
  version: 1,
  status: 'assigned',
  result: '',
  history: [{ action: 'assign', role: 'operator', note: '虚构巡检', at }],
})
const job = (stationId: string): ProductionTask => ({
  ...inspection(stationId),
  title: `虚构生产-${stationId}`,
  planName: '虚构方案',
  category: '记录',
  cycle: '每月',
  startDate: '2026-12-02',
  endDate: '2026-12-03',
  items: [{ type: 'text', id: 'summary', label: '虚构执行项' }],
  itemResults: {},
  history: [{ action: 'assign', role: 'operator', note: '虚构生产', at }],
})
const root = document.body.appendChild(document.createElement('div'))
const field = <T extends HTMLElement = HTMLElement>(selector: string) => {
  const el = root.querySelector<T>(selector)
  if (!el) throw Error(`找不到 ${selector}`)
  return el
}
const picker = () => field<HTMLSelectElement>('select[aria-label=作业站点]')
const input = (sel = '#result') => field<HTMLTextAreaElement>(sel)
const note = '[aria-label=执行说明]'
const title = (id: string) => `虚构巡检-${id}`
const text = () => root.textContent ?? ''
const wait = (s: string) => vi.waitFor(() => expect(text()).toContain(s), { interval: 5 })
const button = (name: string) => {
  const el = [...root.querySelectorAll('button')].find(b => b.textContent?.trim() === name)
  if (!el) throw Error(name)
  return el
}
const click = (caption: string) => act(() => button(caption).click())
const fill = (value: string, sel = '#result') =>
  act(() => {
    const el = input(sel)
    el.value = value
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
const choose = (id: string) =>
  act(() => {
    const el = picker()
    el.value = id
    el.dispatchEvent(new Event('change', { bubbles: true }))
  })
async function switchTo(id: string) {
  await choose(id)
  if (root.querySelector('.station-confirm[open]')) await click('确认切站')
}
async function openProduction(id: string) {
  await wait(`虚构生产-${id}`)
  await act(() => field<HTMLButtonElement>('.production .row').click())
  await wait('执行说明')
}
const mount = async () => {
  await act(() => render(<PadRoot />, root))
  await wait(title(first.id))
  await wait('已连接')
}
const unmount = () => act(() => render(null, root))
const send = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()
const posts = () => send.mock.calls.filter(([, init]) => init.method === 'POST')
const pause = () => {
  let finish!: (response: Response) => void
  const pending = new Promise<Response>(resolve => {
    finish = resolve
  })
  return { pending, finish }
}
let catalog: unknown
let wrong: string
let picture: ReturnType<typeof pause> | undefined
beforeEach(() => {
  vi.stubEnv('VITE_API_BASE', base)
  vi.stubEnv('VITE_IDENTITY_MODE', 'demo')
  vi.spyOn(cards, 'makeSample').mockReturnValue(png)
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:virtual')
  vi.spyOn(URL, 'revokeObjectURL')
  catalog = [first, trial]
  wrong = ''
  picture = undefined
  send.mockReset().mockImplementation(async (url, init) => {
    const path = new URL(url).pathname.slice(4)
    expect(init.headers).toMatchObject({ 'X-Demo-Role': 'operator' })
    if (path === '/stations') return Response.json(catalog)
    for (const { id } of [first, trial, other]) {
      const prefix = `/stations/${id}`
      if (path === `${prefix}/tasks`) {
        const row = inspection(wrong || id)
        if (picture && id === trial.id) {
          const refs = [
            {
              id: 'previous',
              name: png.name,
              mime: 'image/png' as const,
              size: atob(png.dataUrl.split(',')[1]).length,
            },
          ]
          row.status = 'submitted'
          row.version = 2
          row.result = '虚构已填'
          row.photos = refs
          row.history.push({ action: 'submit', role: 'operator', at, note: row.result, photos: refs })
        }
        return Response.json([row])
      }
      if (picture && path === `${prefix}/evidence/${same}/previous`) return picture.pending
      const work = `${prefix}/production/tasks`
      if (path === work) return Response.json([job(wrong || id)])
      if (path === `${work}/${same}`) return Response.json(job(wrong || id))
    }
    return Response.json({}, { status: 404 })
  })
  vi.stubGlobal('fetch', send)
})
afterEach(async () => {
  await unmount()
  localStorage.clear()
  sessionStorage.clear()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('无合法试建站时保留原入口，新增后仅列本站授权的有效站号，不能注入外来值', async () => {
  const bad = [
    null,
    { ...trial, id: 'S2' },
    { ...trial, id: 'T0123456789AB' },
    { ...trial, id: 'T0123456789a' },
    { ...trial, id: 'T0123456789ab/../S2' },
    { ...trial, id: 'T333333333333', name: ' ' },
    { ...trial, id: 'T111111111111', trial: 'true' },
    { ...trial, id: 'T222222222222', status: 'inactive' },
    { ...trial, id: 'T555555555555', enabled: false },
  ]
  catalog = [first, ...bad, { ...other, trial: false }, trial, trial]
  await mount()
  expect(root.querySelector('select')).toBeNull()
  catalog = [other, ...bad, first, trial]
  await click('刷新')
  await wait(trial.name)
  expect([...picker().options].map(option => option.value)).toEqual([first.id, other.id, trial.id])
  expect(picker().value).toBe(first.id)
  const option = document.createElement('option')
  option.value = 'T999999999999'
  picker().append(option)
  await choose(option.value)
  expect(picker().value).toBe(first.id)
  await switchTo(other.id)
  await wait(title(other.id))
  expect(picker().value).toBe(other.id)
  expect(
    send.mock.calls.every(
      ([url]) =>
        url === `${base}/stations` ||
        url === `${base}/stations/S1/tasks` ||
        url === `${base}/stations/${other.id}/tasks`,
    ),
  ).toBe(true)
})

const capture = () => field<HTMLInputElement>('input[capture="environment"]')

it('巡检拍摄入口只在手动点击时调用文件控件，确认前不添图，确认后仅提交副本', async () => {
  mockCapture()
  const open = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {})
  await mount()
  const camera = capture()
  expect(camera.accept).toBe('image/png,image/jpeg')
  expect(camera.multiple).toBe(false)
  expect(open).not.toHaveBeenCalled()
  await click('拍摄虚构样例')
  expect(open.mock.contexts).toEqual([camera])
  await fill('虚构拍摄记录')
  const saved = JSON.stringify(localStorage)
  const file = sampleFile(png, '虚构原名.png')
  await pickFile(camera)
  await pickFile(camera, file, file)
  await wait('每次只能拍摄')
  await pickFile(camera, new File(['虚构无效'], '虚构.png'))
  await wait('图片损坏')
  await pickFile(camera, file)
  await wait('核对拍摄副本')
  expect(field('.capture-review[open] img').getAttribute('src')).toBe(copy.dataUrl)
  expect(field('.capture-review').textContent).toContain(same)
  expect(text()).not.toContain(file.name)
  expect(text()).toContain('已选 0 / 3')
  expect(camera.files?.length).toBe(0)
  expect(picker().disabled).toBe(true)
  expect(field<HTMLButtonElement>('.actions .primary').disabled).toBe(true)
  await click('取消')
  await wait('提交审核')
  expect(root.querySelector('.capture-review,.photo-tile')).toBeNull()
  expect(JSON.stringify(localStorage)).toBe(saved)
  await pickFile(camera, file)
  await wait('核对拍摄副本')
  await click('确认添加副本')
  await wait('已选 1 / 3')
  expect(send.mock.calls).toHaveLength(2)
  expect(JSON.stringify(localStorage)).not.toMatch(/虚构原名|拍摄副本|data:image|blob:/)
  expect(readDrafts().drafts.get(same)?.missingPhotos).toBe(1)
  expect(field('.picture-open img').getAttribute('src')).toBe(copy.dataUrl)

  const bytes = Buffer.from(copy.dataUrl.split(',')[1], 'base64')
  const row = inspection(first.id)
  row.status = 'submitted'
  row.version = 2
  row.result = '虚构拍摄记录'
  row.photos = [{ id: 'copy', name: copy.name, size: bytes.length, mime: 'image/jpeg' }]
  row.history.push({ action: 'submit', role: 'operator', note: row.result, at, photos: row.photos })
  const image = () => new Response(bytes, { headers: { 'Content-Type': 'image/jpeg' } })
  send.mockResolvedValueOnce(Response.json(row)).mockResolvedValueOnce(image()).mockResolvedValueOnce(image())
  await click('提交审核')
  await click('确认提交')
  await wait('已提交，等待审核')
  expect(posts()).toHaveLength(1)
  expect(JSON.parse(String(posts()[0][1].body)).photos).toEqual([copy])
  expect(send.mock.calls[3][0]).toBe(`${base}/stations/S1/evidence/${same}/copy`)
  expect(root.querySelector('input[capture]')).toBeNull()
  expect(localStorage.length).toBe(0)
})

it('试建站同号任务不接收已取消的慢拍摄、旧控件或离页时待确认的副本', async () => {
  const { decode } = mockCapture()
  const slow = pauseDecode()
  decode.mockReturnValueOnce(slow.result)
  await mount()
  const old = capture()
  await pickFile(old, sampleFile(png))
  await vi.waitFor(() => expect(decode).toHaveBeenCalledOnce(), { interval: 5 })
  expect(picker().disabled).toBe(true)
  expect(field<HTMLButtonElement>('.row').disabled).toBe(true)
  await click('取消读取')
  await switchTo(trial.id)
  await wait(title(trial.id))
  await pickFile(old, sampleFile(jpeg))
  await act(async () => {
    slow.finish()
    await slow.result
  })
  expect(root.querySelector('.capture-review,.photo-tile')).toBeNull()
  await pickFile(capture(), sampleFile(png))
  await wait('核对拍摄副本')
  expect(field('.capture-review').textContent).toContain(trial.id)
  await act(() => {
    window.dispatchEvent(new Event('pagehide'))
  })
  await wait('本机读图已取消')
  expect(root.querySelector('.capture-review,.photo-tile')).toBeNull()
  expect(localStorage.length).toBe(0)
  expect(posts()).toHaveLength(0)
})

it('巡检同号草稿切站前可取消，切回保留本站文字与选图，重开按端口及站号恢复文字', async () => {
  await mount()
  await fill('原站输入')
  await click('光伏阵列')
  await choose(trial.id)
  expect(picker().value).toBe('S1')
  expect(field('dialog[open]').textContent).toContain('未提交')
  await click('留在本站')
  expect(input().value).toBe('原站输入')
  await switchTo(trial.id)
  await wait(title(trial.id))
  expect(input().value).toBe('')
  expect(root.querySelector('.picture-open')).toBeNull()
  await fill('试建输入')
  vi.mocked(cards.makeSample).mockReturnValue(jpeg)
  await click('光伏阵列')
  await switchTo(first.id)
  await wait(title(first.id))
  expect(input().value).toBe('原站输入')
  expect(field('.picture-open img').getAttribute('src')).toBe(png.dataUrl)
  await switchTo(trial.id)
  await wait(title(trial.id))
  expect(input().value).toBe('试建输入')
  expect(field('.picture-open img').getAttribute('src')).toBe(jpeg.dataUrl)
  expect(localStorage.length).toBe(2)
  const saved = readDrafts().drafts.get(same)
  if (!saved) throw Error('未保存一站草稿')
  expect(compatibleDraft(inspection(trial.id), saved)).toBe(false)
  await unmount()
  vi.stubEnv('VITE_API_BASE', 'http://127.0.0.1:18009/api')
  await mount()
  expect(input().value).toBe('')
  await switchTo(trial.id)
  await wait(title(trial.id))
  expect(input().value).toBe('')
  await unmount()
  vi.stubEnv('VITE_API_BASE', base)
  await mount()
  expect(input().value).toBe('原站输入')
  await switchTo(trial.id)
  await wait(title(trial.id))
  expect(input().value).toBe('试建输入')
  expect(text()).toContain('需重选 1 张照片')
  expect(posts()).toHaveLength(0)
})

it.each(['初次建站', '停用后重新启用'])('一站生产待办直接刷新能发现试建站（%s），原单与图稿隔离', async state => {
  const resume = state === '停用后重新启用'
  catalog = resume ? [first, trial] : [first]
  await mount()
  await click('生产待办')
  await wait(`虚构生产-${first.id}`)
  if (resume) {
    await switchTo(trial.id)
    await openProduction(trial.id)
    await fill('虚构停用前原稿', note)
    await click('光伏阵列')
    catalog = [first]
    await click('刷新')
    await wait('试建站已停用')
    expect(root.querySelector('.row,.sheet,.picture-open')).toBeNull()
    await click('返回一站')
    await click('确认切站')
  }
  await openProduction(first.id)
  expect(root.querySelector('select[aria-label=作业站点],.picture-open')).toBeNull()
  expect(input(note).value).toBe('')
  await fill('一站虚构草稿', note)
  catalog = [first, trial]
  const before = send.mock.calls.length
  await click('刷新')
  await wait('已连接')
  expect(send.mock.calls.slice(before).map(([url]) => url)).toEqual([
    `${base}/stations`,
    `${base}/stations/S1/production/tasks`,
    `${base}/stations/S1/production/tasks/${same}`,
  ])
  expect([...picker().options].map(option => option.value)).toEqual([first.id, trial.id])
  expect(input(note).value).toBe('一站虚构草稿')
  await switchTo(trial.id)
  await openProduction(trial.id)
  expect(input(note).value).toBe(resume ? '虚构停用前原稿' : '')
  if (resume) expect(field('.picture-open img').getAttribute('src')).toBe(png.dataUrl)
  expect(posts()).toHaveLength(0)
})

it.each(['巡检任务', '生产待办'])('%s从停用站返回一站，开工检查随单站清单更新站名', async mode => {
  const production = mode === '生产待办'
  await mount()
  if (production) {
    await click(mode)
    await wait(job(first.id).title)
  }
  await switchTo(trial.id)
  if (production) await openProduction(trial.id)
  else await wait(title(trial.id))
  await click('开工检查')
  const label = () => field('.start-summary strong').textContent
  expect(label()).toBe(`${trial.name} · ${trial.id}`)
  catalog = [first]
  await click('刷新')
  await wait('试建站已停用')
  expect(label()).toBe(trial.id)
  const before = send.mock.calls.length
  await click('返回一站')
  await wait(production ? job(first.id).title : title(first.id))
  const list = `${base}/stations/S1/${production ? 'production/' : ''}tasks`
  expect(send.mock.calls.slice(before).map(([url]) => url)).toEqual([`${base}/stations`, list])
  if (production) await openProduction(first.id)
  expect(field('.start-check').hidden).toBe(true)
  await click('开工检查')
  expect(label()).toBe(`${first.name} · S1`)
  expect(text()).not.toContain(trial.name)
  const renamed = '虚构更名一站'
  catalog = [{ ...first, name: renamed }]
  await click('刷新')
  await wait('已连接')
  expect(label()).toBe(`${renamed} · S1`)
  expect(field('.station').textContent).toBe(renamed)
  expect(root.querySelector('select[aria-label=作业站点]')).toBeNull()
  if (production) {
    await click('巡检任务')
    await wait(title(first.id))
    await click(mode)
    await wait(job(first.id).title)
    await click('开工检查')
    expect(label()).toBe(`${renamed} · S1`)
  }
  expect(posts()).toHaveLength(0)
})

it('一站生产使用当前授权站名，清单失联后不回退到巡检读过的旧名称', async () => {
  catalog = [first]
  await mount()
  const renamed = '虚构新站名'
  catalog = [{ ...first, name: renamed }]
  await click('生产待办')
  await wait(job(first.id).title)
  await click('开工检查')
  const label = () => field('.start-summary strong').textContent
  expect(label()).toBe(`${renamed} · S1`)
  send.mockRejectedValueOnce(new TypeError('offline'))
  await click('刷新')
  await wait('待核对')
  expect(label()).toBe(first.id)
  expect(text()).not.toContain(first.name)
  catalog = [first, trial]
  await click('重新读取')
  await wait('已连接')
  expect(label()).toBe(`${first.name} · S1`)
  await act(() => {
    window.dispatchEvent(new Event('offline'))
  })
  expect(label()).toBe(first.id)
  await act(() => {
    window.dispatchEvent(new Event('online'))
  })
  expect(label()).toBe(first.id)
  await click('重新读取')
  await wait('已连接')
  expect(label()).toBe(`${first.name} · S1`)
})

it('一站生产刷新抢先选单后，迟到的试建站清单不能重开停用站或覆盖新清单', async () => {
  await mount()
  await click('生产待办')
  await wait(`虚构生产-${first.id}`)
  const slow = pause()
  const before = send.mock.calls.length
  send.mockReturnValueOnce(slow.pending)
  await click('刷新')
  const signal = send.mock.calls.at(-1)?.[1].signal
  catalog = [first, other]
  await openProduction(first.id)
  expect(signal?.aborted).toBe(true)
  await act(async () => {
    slow.finish(Response.json([first, trial]))
    await slow.pending
  })
  expect([...picker().options].map(option => option.value)).toEqual([first.id, other.id])
  expect(send.mock.calls.slice(before).map(([url]) => url)).toEqual([
    `${base}/stations`,
    `${base}/stations`,
    `${base}/stations/S1/production/tasks`,
    `${base}/stations/S1/production/tasks/${same}`,
  ])
})

it('一站生产刷新失去站点授权后只查站点并隐藏表单，重读恢复生产稿', async () => {
  await mount()
  await click('生产待办')
  await openProduction(first.id)
  await fill('虚构重读原稿', note)
  await click('开工检查')
  for (const denied of [Response.json({}, { status: 403 }), Response.json([trial])]) {
    const before = send.mock.calls.length
    send.mockResolvedValueOnce(denied)
    await click('刷新')
    await wait('当前身份无本站生产任务权限')
    expect(send.mock.calls.slice(before).map(([url]) => url)).toEqual([`${base}/stations`])
    expect(root.querySelector('.row,.sheet,select[aria-label=作业站点]')).toBeNull()
    expect(field('.start-summary strong').textContent).toBe(first.id)
    await click('重新读取')
    await openProduction(first.id)
    expect(field('.start-summary strong').textContent).toBe(`${first.name} · S1`)
    expect(input(note).value).toBe('虚构重读原稿')
  }
  expect(posts()).toHaveLength(0)
})

it('多站生产最终提交弹窗按本次清单区分同名站的完整站号，取消不写入', async () => {
  await mount()
  const name = '虚构同名生产站'
  catalog = [first, trial].map(site => ({ ...site, name }))
  await click('生产待办')
  for (const site of [first, trial]) {
    if (site === trial) await switchTo(site.id)
    await openProduction(site.id)
    await fill('同名站虚构填报', note)
    await fill('虚构填写', '[aria-label=虚构执行项]')
    await click('提交执行结果')
    const dialog = field('dialog.execution-confirm[open]')
    expect(dialog.textContent).toContain(name)
    expect(dialog.querySelector('.execution-site')?.textContent).toContain(site.id)
    expect(dialog.textContent).toContain(same)
    await click('取消')
  }
  expect(posts()).toHaveLength(0)
})

it('生产同号单切站时卸载详情，原稿、执行项与新图按站保留，试建站失效后可以只读重查', async () => {
  await mount()
  await click('生产待办')
  await openProduction(first.id)
  await fill('生产原稿', note)
  await fill('原站填写', '[aria-label=虚构执行项]')
  await click('光伏阵列')
  await choose(trial.id)
  await click('确认切站')
  await wait(`虚构生产-${trial.id}`)
  expect(root.querySelector('.sheet')).toBeNull()
  await openProduction(trial.id)
  expect(input(note).value).toBe('')
  expect(input('[aria-label=虚构执行项]').value).toBe('')
  expect(root.querySelector('.picture-open img')).toBeNull()
  await fill('生产试建稿', note)
  await fill('试建填写', '[aria-label=虚构执行项]')
  await switchTo(first.id)
  await openProduction(first.id)
  expect(input(note).value).toBe('生产原稿')
  expect(input('[aria-label=虚构执行项]').value).toBe('原站填写')
  expect(field('.picture-open img').getAttribute('src')).toBe(png.dataUrl)
  await switchTo(trial.id)
  await openProduction(trial.id)
  expect(input(note).value).toBe('生产试建稿')
  catalog = [first]
  await click('提交执行结果')
  await click('确认提交')
  await wait('试建站已停用')
  expect(root.querySelector('.row, .sheet, .picture-open')).toBeNull()
  expect(posts()).toHaveLength(0)
  catalog = [first, trial]
  await click('重新读取')
  await openProduction(trial.id)
  expect(input(note).value).toBe('生产试建稿')
  expect(input('[aria-label=虚构执行项]').value).toBe('试建填写')
  expect(posts()).toHaveLength(0)
  await click('巡检任务')
  await wait(title(trial.id))
  expect(input().value).toBe('')
})

it('清单失效或停用时不读试建站、不显示旧稿，恢复授权后重新核对，允许手动返回一站', async () => {
  await mount()
  await switchTo(trial.id)
  await wait(title(trial.id))
  await fill('试建巡检草稿')
  for (const invalid of [[first], [first, trial, trial], [trial], {}, [first, { ...trial, status: 'inactive' }]]) {
    catalog = invalid
    const before = send.mock.calls.length
    await click('刷新')
    await wait('返回一站')
    expect(root.querySelector('.sheet,.row,select')).toBeNull()
    expect(send.mock.calls.slice(before).map(([url]) => url)).toEqual([`${base}/stations`])
    catalog = [first, trial]
    await click('手动重试')
    await wait(title(trial.id))
    expect(input().value).toBe('试建巡检草稿')
  }
  catalog = [first]
  await click('提交审核')
  await click('确认提交')
  await wait('试建站已停用')
  expect(posts()).toHaveLength(0)
  await click('返回一站')
  await click('确认切站')
  await wait(title(first.id))
  expect(input().value).toBe('')
  expect(root.querySelector('select')).toBeNull()
})

it('试建站写入中锁住切站，核对后才被撤权时隐藏表单，重读原站和原稿但不重发', async () => {
  await mount()
  await switchTo(trial.id)
  await wait(title(trial.id))
  await fill('虚构试建站待核对')
  await click('光伏阵列')
  const writing = pause()
  send.mockResolvedValueOnce(Response.json(catalog)).mockReturnValueOnce(writing.pending)
  await click('提交审核')
  await click('确认提交')
  await vi.waitFor(() => expect(posts()).toHaveLength(1), { interval: 5 })
  expect(picker().disabled).toBe(true)
  await choose(first.id)
  expect(picker().value).toBe(trial.id)
  expect(root.querySelector('dialog[open]')).toBeNull()
  writing.finish(Response.json({}, { status: 403 }))
  await wait('返回一站')
  expect(root.querySelector('.sheet,.row,.picture-open')).toBeNull()
  await click('手动重试')
  await wait(title(trial.id))
  expect(input().value).toBe('虚构试建站待核对')
  expect(field('.picture-open img').getAttribute('src')).toBe(png.dataUrl)
  expect(posts().map(([url]) => url)).toEqual([`${base}/stations/${trial.id}/tasks/${same}/actions`])
})

it('试建站巡检版本冲突后切回只读对照，不清除一站同号同内容的草稿', async () => {
  await mount()
  await fill('虚构记录一')
  await switchTo(trial.id)
  await wait(title(trial.id))
  await fill('虚构记录二')
  send.mockResolvedValueOnce(Response.json(catalog)).mockResolvedValueOnce(Response.json({}, { status: 409 }))
  await click('提交审核')
  await click('确认提交')
  await wait('任务版本已变更')
  await switchTo(first.id)
  await wait(title(first.id))
  expect(input().value).toBe('虚构记录一')

  const next = inspection(trial.id)
  next.status = 'submitted'
  next.result = '虚构记录一'
  next.version++
  next.history.push({ action: 'submit', role: 'operator', at, note: next.result })
  send.mockResolvedValueOnce(Response.json(catalog)).mockResolvedValueOnce(Response.json([next]))
  await switchTo(trial.id)
  await wait('已提交，等待审核')
  expect(field('.old-draft').textContent).toContain('虚构记录二')
  expect(root.querySelector('#result')).toBeNull()
  await switchTo(first.id)
  await wait(title(first.id))
  expect(input().value).toBe('虚构记录一')
  expect(localStorage.length).toBe(2)
  expect(posts()).toHaveLength(1)
})

it('仅沿用图重查中切站，迟到原图不清稿，两站同号同名图分开核对', async () => {
  const [a, b] = (await colorBlocks(4, 3)).map(photo =>
    Uint8Array.from(atob(photo.dataUrl.split(',')[1]), c => c.charCodeAt(0)),
  )
  const photos = [{ id: 'previous', name: '虚构同名.png', mime: 'image/png' as const, size: a.length }]
  const initial = { action: 'submit', role: 'operator', at, note: '虚构初检', photos } as const
  const before = (id: string): Task => ({
    ...inspection(id),
    version: 3,
    status: 'returned',
    result: initial.note,
    photos,
    history: [...inspection(id).history, initial, { action: 'return', role: 'reviewer', at, note: '虚构补正' }],
  })
  const saved: Task = {
    ...before(first.id),
    version: 4,
    status: 'submitted',
    history: [...before(first.id).history, initial],
  }
  const slow = pause()
  const image = (bytes: Uint8Array<ArrayBuffer>) => new Response(bytes, { headers: { 'Content-Type': 'image/png' } })
  const old = `${base}/stations/S1/evidence/${same}/previous`
  const reads = () => send.mock.calls.filter(([url]) => url === old)
  send.mockImplementation(async url => {
    if (url.endsWith('/stations')) return Response.json(catalog)
    if (url.endsWith('/actions')) throw new TypeError('offline')
    if (url.endsWith('/tasks')) {
      if (url.includes(trial.id)) return Response.json([before(trial.id)])
      return Response.json([posts().length ? saved : before(first.id)])
    }
    if (url === old) {
      if (reads().length === 2) return slow.pending
      return image(reads().length === 3 ? b : a)
    }
    if (url === old.replace(first.id, trial.id)) return image(b)
    throw new Error('未知请求')
  })
  await mount()
  await vi.waitFor(() => expect(URL.createObjectURL).toHaveBeenCalledTimes(1))
  await click('保留此图')
  await click('重新提交')
  await click('确认提交')
  await wait('提交结果尚未确认')
  await click('手动重试')
  await wait('核对照片中')
  const signal = reads()[1][1].signal
  await switchTo(trial.id)
  await wait(title(trial.id))
  expect(signal?.aborted).toBe(true)
  slow.finish(image(a))
  await vi.waitFor(() => expect(URL.createObjectURL).toHaveBeenCalledTimes(2))
  await fill('虚构试建站记录')
  expect(readDrafts().drafts.get(same)?.photos).toEqual([{ id: 'previous' }])
  await switchTo(first.id)
  await wait('沿用照片未核实')
  expect(text()).not.toContain('已提交，等待审核')
  expect(localStorage.length).toBe(2)
  await click('手动重试')
  await wait('已提交，等待审核')
  expect(readDrafts().drafts.size).toBe(0)
  expect(localStorage.length).toBe(1)
  expect(posts()).toHaveLength(1)
})

it('切站中止巡检刷新和原图请求，切回一站须等清单，迟到响应不撤下当前表单', async () => {
  await mount()
  await fill('待核对的一站输入')
  const prior = pause()
  send.mockReturnValueOnce(prior.pending)
  await click('刷新')
  const refreshing = send.mock.calls.at(-1)?.[1].signal
  picture = pause()
  await switchTo(trial.id)
  await wait(title(trial.id))
  expect(refreshing?.aborted).toBe(true)
  const image = send.mock.calls.find(([url]) => url.includes('/evidence/'))?.[1].signal
  expect(image?.aborted).toBe(false)
  const current = pause()
  send.mockReturnValueOnce(current.pending)
  await switchTo(first.id)
  expect(image?.aborted).toBe(true)
  expect(root.querySelector('.sheet,.photo-tile')).toBeNull()
  current.finish(Response.json(catalog))
  await wait(title(first.id))
  await act(async () => {
    prior.finish(Response.json({}, { status: 403 }))
    picture?.finish(Response.json({}, { status: 403 }))
    await Promise.all([prior.pending, picture?.pending])
  })
  expect(input().value).toBe('待核对的一站输入')
  expect(picker().value).toBe(first.id)
  expect(root.querySelector('.notice')).toBeNull()
  expect(URL.createObjectURL).not.toHaveBeenCalled()
})

it('试建站列表混入一站同号时隐藏表单并保稿，重读核实生产和巡检两份原稿', async () => {
  await mount()
  await switchTo(trial.id)
  await wait(title(trial.id))
  await fill('虚构试建站巡检稿')
  await click('生产待办')
  await openProduction(trial.id)
  await fill('虚构试建站生产稿', note)
  wrong = first.id
  await click('刷新')
  await wait('站点或编号不符')
  expect(root.querySelector('.row,.sheet')).toBeNull()
  await click('巡检任务')
  await wait('任务列表格式异常')
  expect(root.querySelector('.row,.sheet')).toBeNull()
  wrong = ''
  await click('手动重试')
  await wait(title(trial.id))
  expect(input().value).toBe('虚构试建站巡检稿')
  await click('生产待办')
  await openProduction(trial.id)
  expect(input(note).value).toBe('虚构试建站生产稿')
  const pending = pause()
  send.mockReturnValueOnce(pending.pending)
  await click('刷新')
  const signal = send.mock.calls.at(-1)?.[1].signal
  await switchTo(first.id)
  await openProduction(first.id)
  expect(signal?.aborted).toBe(true)
  pending.finish(Response.json({}, { status: 403 }))
  await pending.pending
  expect(input(note).value).toBe('')
  expect(posts()).toHaveLength(0)
})

it('未核实的试建站和任意路径只可请求站点清单，不能进入任务、预审或读图', async () => {
  for (const id of ['S2', 'T999999999999', '../S1', 'T0123456789ab/../S1', 'http://localhost/api']) {
    const invalid = demoClient(id, vi.fn())
    const signal = new AbortController().signal
    await expect(invalid.loadBoard()).rejects.toThrow('停用')
    await expect(productionList(invalid.productionRequest, signal)).rejects.toThrow('停用')
    await expect(productionDetail(invalid.productionRequest, same, signal)).rejects.toThrow('核对站点')
    await expect(invalid.submitTask(inspection(id), '虚构填报')).rejects.toThrow('停用')
  }
  expect(send.mock.calls.every(([url]) => url === `${base}/stations`)).toBe(true)
})

it('试建站同号错站回执、生产稿跨站读取与删除都拒绝', async () => {
  const api = demoClient(trial.id, vi.fn())
  const request = api.productionRequest
  const signal = new AbortController().signal
  const [record] = (await api.loadBoard()).tasks
  const [row] = await productionList(request, signal)
  const values = { note: '虚构填报', values: { summary: '虚构摘录' } }
  const local = new ProductionDrafts(undefined, trial.id)
  const home = new ProductionDrafts()
  const saved = local.save(row, values)
  expect(home.read(job(first.id))).toBeUndefined()
  expect(home.read(row)).toBeUndefined()
  expect(home.remove(saved)).toBe(false)
  expect(() => home.save(job(first.id), values, saved)).toThrow('其他站点')
  expect(local.read(row)).toEqual(saved)
  const event = { action: 'submit', at, note: values.note, role: 'operator' }
  const state = { result: values.note, stationId: first.id, version: 2, status: 'submitted' }
  send.mockResolvedValueOnce(Response.json(catalog)).mockResolvedValueOnce(
    Response.json({
      ...row,
      ...state,
      itemResults: values.values,
      history: [...row.history, { ...event, itemResults: values.values }],
    }),
  )
  await expect(submitExecution(request, row, values, signal)).rejects.toThrow('不符')
  send.mockResolvedValueOnce(Response.json(catalog)).mockResolvedValueOnce(
    Response.json({
      ...record,
      ...state,
      history: [...record.history, event],
    }),
  )
  await expect(api.submitTask(record, values.note)).rejects.toThrow('未能确认')
  expect(posts().map(([url]) => url)).toEqual([
    `${base}/stations/${trial.id}/production/tasks/${same}/actions`,
    `${base}/stations/${trial.id}/tasks/${same}/actions`,
  ])
})

it('查看服务版期间切站中止清单，另一站同号不带入原稿，切回仍能核对本页新图', async () => {
  const fallback = send.getMockImplementation()
  if (!fallback) throw new Error('未初始化请求')
  const delayed = pause()
  const result = '虚构待核记录'
  const photos = [
    { id: 'first', name: png.name, mime: 'image/png' as const, size: atob(png.dataUrl.split(',')[1]).length },
  ]
  const saved = inspection(first.id)
  saved.status = 'submitted'
  saved.version = 2
  saved.result = result
  saved.photos = photos
  saved.history.push({ action: 'submit', role: 'operator', at, note: result, photos })
  let waiting = false
  let signal: AbortSignal | null | undefined
  send.mockImplementation(async (url, init) => {
    if (url.endsWith('/actions')) throw new TypeError('offline')
    if (url.endsWith('/S1/tasks') && posts().length) {
      if (!waiting) return Response.json([saved])
      signal = init.signal
      return delayed.pending
    }
    return fallback(url, init)
  })
  await mount()
  await fill(result)
  await click('光伏阵列')
  await click('提交审核')
  await click('确认提交')
  await wait('提交结果尚未确认')
  await click('手动重试')
  await wait('新照片未核实')
  waiting = true
  await click('查看服务版')
  await vi.waitFor(() => expect(signal).toBeTruthy())
  await switchTo(trial.id)
  await wait(title(trial.id))
  expect(signal?.aborted).toBe(true)
  waiting = false
  delayed.finish(Response.json([saved]))
  await fill('虚构试建站填写')
  expect(text()).not.toContain(result)
  expect(root.querySelector('.old-draft, .photo-tile')).toBeNull()
  expect(readDrafts().drafts.get(same)?.missingPhotos).toBe(1)
  await switchTo(first.id)
  await wait('新照片未核实')
  await click('查看服务版')
  await wait('无法确认提交人')
  expect(field('.old-draft img').getAttribute('src')).toBe(png.dataUrl)
  expect(text()).not.toContain('虚构试建站填写')
  expect(posts()).toHaveLength(1)
})
