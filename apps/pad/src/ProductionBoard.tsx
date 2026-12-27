import { AlertTriangle, ChevronRight, RefreshCw, Search, X } from 'lucide-preact'
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import type { FileSelection } from './local-photo'
import { PadHeader, type Session } from './PadHeader'
import type { ProductionSource } from './PhotoPanel'
import { ProductionSheet, productionVersions } from './ProductionSheet'
import {
  canExecute,
  confirmedExecution,
  type Execution,
  InvalidProductionList,
  initialValues,
  matchesRevision,
  matchesWithdrawnTask,
  type ProductionIssue,
  type ProductionRequest,
  type ProductionTask,
  productionDetail,
  productionList,
  states,
  submission,
  submitExecution,
  taskKey,
  withoutPhotos,
} from './production'
import {
  isCurrentDraft,
  matchesDraftRevisions,
  type ProductionDraft,
  type ProductionDrafts,
  splitDraft,
} from './production-drafts'
import { lastPhotos, readOriginal, verifyOriginals } from './production-photos'
import type { StationSwitch } from './StationPicker'
import { AccessDenied, STATION, UnsupportedPhotos, VersionConflict } from './tasks'
import './production.css'

interface Props {
  request: ProductionRequest
  verifyStation?: (signal: AbortSignal) => Promise<void>
  session?: Session
  station?: string
  sites?: StationSwitch
  drafts: ProductionDrafts
  onExit: () => void
}

const temporaryWarning = '草稿仅暂存本页，请勿关闭。'
const tabs = ['全部', '待执行', '待审核', '已归档'] as const
type Tab = (typeof tabs)[number]
function matches(task: ProductionTask, tab: Tab, query: string) {
  const search = query.trim().replace(/^#/, '').toLowerCase()
  return (
    (tab === '全部' || (tab === '待执行' ? canExecute(task) : states[task.status] === tab)) &&
    [task.id, task.title, task.planName, task.approvalRequestId, task.project].some(value =>
      value?.toLowerCase().includes(search),
    )
  )
}

function priority(task: ProductionTask) {
  return (canExecute(task) ? 0 : 4) + (task.approvalRequestId ? 0 : 2) + (task.status === 'returned' ? 0 : 1)
}

export function ProductionBoard({ request, verifyStation, session, station, sites, drafts, onExit }: Props) {
  const [rows, setRows] = useState<ProductionTask[]>([])
  const [isolated, setIsolated] = useState<ProductionIssue[]>([])
  const photoIssues = rows.filter(row => row.photosUnavailable).length
  const [target, setTarget] = useState('')
  const [current, setCurrent] = useState<ProductionTask>()
  const [stored, setStored] = useState<ProductionDraft>()
  const latest = useRef(stored)
  latest.current = stored
  const { draft, retained } = splitDraft(current, stored)
  const [query, setQuery] = useState('')
  const [tab, setTab] = useState<Tab>('全部')
  const [busy, setBusy] = useState<'read' | 'write' | 'file' | null>(null)
  const [problem, setProblem] = useState('')
  const [notice, setNotice] = useState('')
  const [offline, setOffline] = useState(!navigator.onLine)
  const operation = useRef<{ controller: AbortController; writing: boolean; file?: boolean }>()
  const writing = busy === 'write' || busy === 'file'
  const visible = rows.filter(row => matches(row, tab, query)).sort((a, b) => priority(a) - priority(b))

  const cancel = useCallback(() => {
    operation.current?.controller.abort()
    operation.current = undefined
    setBusy(null)
  }, [])
  const clearSelection = useCallback(() => {
    setTarget('')
    setCurrent(undefined)
    setStored(undefined)
    setNotice('')
  }, [])
  const rejectBoard = useCallback(
    (error: Error) => {
      cancel()
      setRows([])
      setIsolated([])
      clearSelection()
      setProblem(error.message)
    },
    [cancel, clearSelection],
  )
  const source = useMemo<ProductionSource | undefined>(
    () =>
      current && {
        id: current.id,
        stationId: current.stationId,
        status: current.status,
        history: current.history,
        photos: lastPhotos(current),
        async readOriginal(photo, signal) {
          try {
            return await readOriginal(request, current, photo, signal)
          } catch (error) {
            if (!signal.aborted && !session?.signal.aborted && error instanceof AccessDenied) rejectBoard(error)
            throw error
          }
        },
      },
    [current, request, session, rejectBoard],
  )

  const fileSelection: FileSelection = {
    reading: busy === 'file',
    disabled: !!busy,
    async read(prepare, add) {
      if (operation.current || session?.signal.aborted || !navigator.onLine) return
      const controller = new AbortController()
      const signal = session ? AbortSignal.any([controller.signal, session.signal]) : controller.signal
      operation.current = { controller, writing: true, file: true }
      setBusy('file')
      try {
        const photo = await prepare(signal)
        if (!photo || signal.aborted) return
        operation.current = undefined
        add(photo)
      } catch (error) {
        if (!signal.aborted) throw error
      } finally {
        if (!signal.aborted) {
          operation.current = undefined
          setBusy(null)
        }
      }
    },
    cancel() {
      if (operation.current?.file) cancel()
    },
  }
  function close() {
    if (operation.current?.writing) return
    cancel()
    clearSelection()
    setProblem('')
  }
  function filter(nextTab: Tab, value: string) {
    if (operation.current?.writing) return
    if (target && !rows.some(row => row.id === target && matches(row, nextTab, value))) close()
    setTab(nextTab)
    setQuery(value)
  }

  async function run(write: boolean, work: (signal: AbortSignal) => Promise<void>) {
    if (operation.current?.writing || session?.signal.aborted || !navigator.onLine) return
    operation.current?.controller.abort()
    const controller = new AbortController()
    const signal = session ? AbortSignal.any([controller.signal, session.signal]) : controller.signal
    operation.current = { controller, writing: write }
    setBusy(write ? 'write' : 'read')
    setProblem('')
    setNotice('')
    try {
      await work(signal)
    } catch (error) {
      if (signal.aborted) return
      if (error instanceof AccessDenied || error instanceof InvalidProductionList) {
        rejectBoard(error)
      } else if (error instanceof UnsupportedPhotos) {
        setProblem(error.message)
      } else if (write) {
        const kept = current && drafts.inMemory(current)?.temporary ? '' : '草稿已保留，'
        setProblem(
          error instanceof VersionConflict
            ? `工单版本或流转状态已变更，或原单依据不符。${kept}请只读回查。`
            : `提交结果未核实，服务可能已保存。${kept}请只读回查，勿重复提交。`,
        )
      } else {
        setProblem(
          error instanceof Error &&
            !(error instanceof TypeError || error instanceof DOMException || error instanceof SyntaxError)
            ? error.message
            : '无法读取生产工单，请检查网络后重试。',
        )
      }
    } finally {
      if (!signal.aborted) {
        operation.current = undefined
        setBusy(null)
      }
    }
  }

  async function accept(task: ProductionTask, signal: AbortSignal, sent?: ProductionDraft) {
    let saved = task.photosUnavailable ? undefined : (sent ?? drafts.read(task))
    if (saved?.pending) {
      // GET 的记录只有角色。即使内容一致，也须有本次成功回执且该轮历史吻合才可自动清稿。
      if (
        saved.receiptKey &&
        matchesDraftRevisions(task, saved) &&
        confirmedExecution(task, saved.version, saved.key, saved) &&
        taskKey(task, saved.version + 1) === saved.receiptKey
      ) {
        let verified = true
        if (!sent && saved.photos?.length) {
          try {
            await verifyOriginals(request, task, saved.version, saved.photos, signal)
          } catch (error) {
            if (error instanceof AccessDenied) throw error
            verified = false
          }
          signal.throwIfAborted()
        }
        if (!verified)
          setNotice(`照片原件尚未核实，请核对流转记录，勿重复提交。${saved.temporary ? temporaryWarning : '原稿已保留。'}`)
        else if (drafts.remove(saved)) {
          setNotice(`已核对本次提交与工单第 ${saved.version + 1} 版记录。`)
          saved = drafts.inMemory(task)
        } else setNotice('工单已核实，另有草稿未清除，请刷新核对。')
      } else if (isCurrentDraft(task, saved)) {
        if (saved.receiptKey) setProblem('工单尚未显示回执对应的版本，请稍后只读回查。')
        else {
          saved = drafts.save(task, saved, saved)
          setNotice(`只读回查未见工单变更。${saved.temporary ? temporaryWarning : '原稿已保留。'}`)
        }
      }
    }
    setRows(previous => previous.map(row => (row.id === task.id ? task : row)))
    if (!matches(task, tab, query)) setTab('全部')
    setStored(saved)
    setCurrent(task)
  }

  function load(id = target, action: 'initial' | 'refresh' | 'open' = 'refresh') {
    if (operation.current?.writing || !navigator.onLine) return
    if (id !== current?.id) {
      setCurrent(undefined)
      setStored(undefined)
    }
    setTarget(id)
    void run(false, async signal => {
      // 刷新未完成就改选时，新选择也须经过新一轮清单核对。
      const reload = action !== 'open' || busy === 'read' || (!!session && !station)
      // 首次进入可沿用本次登录已核实的站名。复联后只在手动读取时核对本站。
      if (verifyStation && reload && (action !== 'initial' || !station)) {
        await verifyStation(signal)
        signal.throwIfAborted()
      }
      let excluded = false
      const list = reload
        ? await productionList(request, signal, issues => {
            setIsolated(issues)
            excluded = issues.some(issue => issue.id === id)
          })
        : rows
      signal.throwIfAborted()
      if (reload) setRows(list)
      if (!id) return
      const row = list.find(task => task.id === id)
      const prior = current?.id === id ? current : rows.find(task => task.id === id)
      const missing = `工单 #${id} 已不在可打开的清单中，无法确认当前状态，已关闭详情。原稿仍保留。`
      if (!row && (excluded || prior?.status !== 'assigned' || prior.approvalRequestId)) {
        clearSelection()
        setProblem(missing)
        return
      }
      if (!row || (row.photosUnavailable && !current?.photosUnavailable)) {
        setCurrent(undefined)
        setStored(undefined)
      }
      // 有效清单缺号不能证明撤派，只按已选原号回读详情，不从本地搜索条件推断。
      const task = await productionDetail(request, id, signal).catch(error => {
        if (signal.aborted || row || error instanceof AccessDenied) throw error
        clearSelection()
        throw new Error(missing)
      })
      signal.throwIfAborted()
      if (task.withdrawn) {
        setRows(list.filter(item => item.id !== id))
        if (prior && !matchesWithdrawnTask(task, prior)) {
          clearSelection()
          setProblem(`工单 #${id} 与原记录不符，已关闭详情。原稿仍保留。`)
          return
        }
        // 撤派不是执行回执。只读原号草稿，不进入核实提交、更新或清稿流程。
        setCurrent(task)
        setStored(drafts.read(task))
        return
      }
      if (!row || prior?.withdrawn) {
        clearSelection()
        setProblem(missing)
        return
      }
      if (
        (row.photosUnavailable && !task.photosUnavailable) ||
        (!task.photosUnavailable && !matchesRevision(task, row.version, row.taskRevision)) ||
        taskKey(task.photosUnavailable ? withoutPhotos(row) : row) !== taskKey(task)
      )
        throw new Error('生产清单与详情不一致，请只读回查最新版本。')
      await accept(task, signal)
    })
  }

  useLayoutEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (busy === 'file' || drafts.hasTemporary()) event.preventDefault()
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [busy, drafts])

  useLayoutEffect(() => {
    const leave = () => {
      const file = operation.current?.file
      const sending = operation.current?.writing
      cancel()
      setProblem(
        file
          ? '本机读图已取消，请联网回查后重选。'
          : sending
            ? '提交结果未核实，服务可能已保存，请只读回查。'
            : '请联网后只读回查最新工单。',
      )
    }
    const disconnect = () => {
      setOffline(true)
      leave()
    }
    const reconnect = () => setOffline(false)
    window.addEventListener('offline', disconnect)
    window.addEventListener('online', reconnect)
    window.addEventListener('pagehide', leave)
    if (navigator.onLine) load('', 'initial')
    else leave()
    return () => {
      operation.current?.controller.abort()
      window.removeEventListener('offline', disconnect)
      window.removeEventListener('online', reconnect)
      window.removeEventListener('pagehide', leave)
    }
  }, [])

  const stale = !!draft && !!current && !isCurrentDraft(current, draft)
  const locked =
    !!current?.readOnly || !!busy || !!problem || offline || stale || !!draft?.pending || (!!stored?.diverged && !draft)
  function edit(input: Execution) {
    if (!current || locked || operation.current || session?.signal.aborted) return
    setNotice('')
    // 同页连续输入可能早于下一次渲染。
    latest.current = drafts.save(current, input, latest.current)
    setStored(latest.current)
  }
  function discard(version: number) {
    if (!stored || !current || current.readOnly || operation.current || session?.signal.aborted) return
    if (stored.diverged) {
      drafts.forget(stored)
      setStored(undefined)
      setNotice('')
      setProblem('已舍弃本页修改，请只读回查工单和本机草稿。')
    } else if (drafts.remove(stored, version)) {
      setStored(drafts.inMemory(current))
      setNotice(stored.temporary ? '仅移除了本页的这一版，未改动本机存稿。' : '')
    } else setProblem('本机草稿已变化或无法清除，请只读回查。')
  }
  function submit() {
    if (!current || locked || stored?.diverged || operation.current || !navigator.onLine || session?.signal.aborted)
      return
    const input = draft ?? initialValues(current)
    if (!submission(current, input)) return
    let saved = drafts.save(current, input, stored, true)
    setStored(saved)
    if (!saved.pending) {
      if (!saved.diverged) setProblem('无法核对原存稿，尚未提交。请检查存储权限后只读回查。')
      return
    }
    void run(true, async signal => {
      try {
        const checked = await submitExecution(request, current, input, signal, (receiptKey, receiptRevision) => {
          saved = drafts.save(current, input, saved, true, receiptKey, receiptRevision)
          setStored(saved)
        })
        signal.throwIfAborted()
        await accept(checked, signal, saved)
      } catch (error) {
        // 明确拒绝的提交不能因他人随后填写了同样内容而被认作成功。
        if (!signal.aborted && !saved.receiptKey && error instanceof VersionConflict)
          setStored(drafts.save(current, input, saved))
        throw error
      }
    })
  }

  return (
    <div class="app production">
      <PadHeader
        production
        sites={sites && { ...sites, disabled: writing || offline }}
        station={station ?? STATION}
        session={session}
        locked={writing}
        problem={!!problem || offline}
        connection={offline ? '已离线' : busy ? '核对中' : problem ? '待核对' : '已连接'}
        onSwitch={() => {
          if (!operation.current?.writing) onExit()
        }}
      />
      {problem && (
        <div class="notice" role="alert">
          <AlertTriangle size={20} />
          <span>
            {problem}
            {stored?.temporary && temporaryWarning}
          </span>
          <button type="button" class="outline" disabled={offline || !!busy} onClick={() => load()}>
            {target ? '只读回查' : '重新读取'}
          </button>
          {target && (
            <button type="button" disabled={writing} onClick={close}>
              返回列表
            </button>
          )}
        </div>
      )}
      <main class={`workspace${current ? ' selected' : ''}`}>
        <aside class="task-list" aria-label="生产任务列表">
          <div class="list-tools">
            <div class="list-heading">
              <h1>
                生产任务 <span>{rows.length + isolated.length}</span>
              </h1>
              <button type="button" disabled={!!busy || offline} onClick={() => load()}>
                <RefreshCw size={18} />
                刷新
              </button>
            </div>
            <div class="search">
              <Search size={19} />
              <input
                type="search"
                value={query}
                disabled={writing}
                aria-label="搜索生产任务"
                placeholder="工单号、名称、项目部或申请号"
                onInput={event => filter(tab, event.currentTarget.value)}
              />
              {query && (
                <button type="button" aria-label="清空生产搜索" disabled={writing} onClick={() => filter(tab, '')}>
                  <X size={19} />
                </button>
              )}
            </div>
            <fieldset class="tabs" aria-label="生产状态">
              {tabs.map(t => (
                <button
                  key={t}
                  type="button"
                  disabled={writing}
                  aria-pressed={t === tab}
                  onClick={() => filter(t, query)}
                >
                  {t}
                </button>
              ))}
            </fieldset>
          </div>
          {(isolated.length > 0 || photoIssues > 0) && (
            <div class="production-issues" role="status">
              {isolated.length > 0 && <strong>已隔离 {isolated.length} 张异常工单，不能填报</strong>}
              {photoIssues > 0 && <strong>{photoIssues} 张工单照片异常，仅可查看</strong>}
              {isolated.map(issue => (
                <p key={issue.id}>
                  <code>#{issue.id}</code> · {issue.reason}
                </p>
              ))}
            </div>
          )}
          <ul>
            {visible.map(task => (
              <li key={task.id}>
                <button
                  type="button"
                  class="row"
                  disabled={writing || offline}
                  aria-current={target === task.id}
                  onClick={() => load(task.id, 'open')}
                >
                  <span class="line">
                    <span class={`badge ${task.status}`}>{states[task.status]}</span>
                    <span>{task.approvalRequestId ? '关联预审' : '直接下达'}</span>
                    <span>{productionVersions(task)}</span>
                  </span>
                  <strong>{task.title}</strong>
                  {task.photosUnavailable && <span class="field-error">照片异常 · 仅可查看</span>}
                  <span class="row-time">
                    {task.startDate} 至 {task.endDate}
                  </span>
                  <code>#{task.id}</code>
                  {task.approvalRequestId && <small>申请 {task.approvalRequestId}</small>}
                  <ChevronRight class="go" size={19} />
                </button>
              </li>
            ))}
            {!visible.length && (
              <li class="no-match">
                {busy
                  ? '正在读取生产任务…'
                  : !rows.length && isolated.length
                    ? '本次没有可打开的工单，请核实后刷新'
                    : problem && !rows.length
                      ? '暂未取得生产任务'
                      : rows.length
                        ? '没有符合条件的生产任务'
                        : '暂无已下达的生产任务'}
              </li>
            )}
          </ul>
        </aside>
        {current && source ? (
          <ProductionSheet
            key={`${current.id}:${current.version}:${current.taskRevision ?? ''}`}
            task={current}
            stationName={sites?.choices.find(site => site.id === current.stationId)?.name}
            source={source}
            fileSelection={fileSelection}
            draft={draft}
            retained={retained}
            temporary={stored?.temporary ? stored : undefined}
            stale={stale}
            locked={locked}
            notice={notice}
            busy={busy}
            problem={!!problem}
            onEdit={edit}
            onDiscard={discard}
            onSubmit={submit}
            onClose={close}
            onRead={() => load()}
          />
        ) : (
          <div class="no-selection">
            <p>
              {busy
                ? '正在核对本站工单…'
                : !rows.length && isolated.length
                  ? '异常工单已隔离，请核实后刷新清单。'
                  : '打开工单即可查看执行详情，无需另行领取。'}
            </p>
          </div>
        )}
      </main>
    </div>
  )
}
