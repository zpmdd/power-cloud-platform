import { AlertTriangle, RefreshCw } from 'lucide-preact'
import { useCallback, useLayoutEffect, useRef, useState } from 'preact/hooks'
import {
  checkDraft,
  confirmed,
  type Draft,
  draftMismatch,
  readDrafts,
  removeDraft,
  syncDemoNotice,
  writeDraft,
} from './drafts'
import { IncompleteNotice } from './IncompleteNotice'
import type { Report } from './inspection'
import type { FileSelection } from './local-photo'
import { PadHeader, type Session } from './PadHeader'
import { PhotoReader } from './PhotoPanel'
import { ProductionBoard } from './ProductionBoard'
import { ProductionDrafts } from './production-drafts'
import type { StationSwitch } from './StationPicker'
import { filterTasks, inTab, type Tab, TaskList } from './TaskList'
import { TaskSheet, WithdrawalNotice } from './TaskSheet'
import {
  AccessDenied,
  type Board,
  demoClient,
  editable,
  InvalidTaskList,
  PhotoCheckFailed,
  prioritize,
  type readPhoto,
  STATION,
  type Station,
  type Task,
  VersionConflict,
} from './tasks'

function message(error: unknown, writing: boolean) {
  if (error instanceof PhotoCheckFailed) return error
  if (error instanceof TypeError || error instanceof DOMException || error instanceof SyntaxError) {
    return writing
      ? '提交结果尚未确认。服务可能已保存，请先刷新核对，勿重复提交。'
      : '无法连接巡检服务，请检查网络后重试。'
  }
  return error instanceof Error ? error.message : '操作失败，请稍后重试。'
}

type Operation = 'load' | 'submit' | 'file'

type LocalWork = {
  inspections: Map<string, Draft>
  photoDigests: Map<string, string | undefined>
  production: ProductionDrafts
}

export function App({ session }: { session?: Session }) {
  const work = useRef(new Map<string, LocalWork>())
  const [active, setActive] = useState<{ id: string; production: boolean }>()
  const id = session ? STATION : (active?.id ?? STATION)
  let local = work.current.get(id)
  if (!local) {
    local = {
      inspections: new Map(),
      photoDigests: new Map(),
      production: new ProductionDrafts(session?.account.draftScope, id),
    }
    work.current.set(id, local)
  }
  return (
    <StationWork
      key={id}
      stationId={id}
      session={session}
      local={local}
      startInProduction={active?.production ?? false}
      verifyFirst={!!session || !!active}
      change={(next, production) => setActive({ id: next, production })}
    />
  )
}

// 切站卸载旧表单、图片和请求。只保留当前页面内按站存放的输入，不沿用旧清单及选中状态。
function StationWork({
  stationId,
  session,
  local,
  startInProduction,
  verifyFirst,
  change,
}: {
  stationId: string
  session?: Session
  local: LocalWork
  startInProduction: boolean
  verifyFirst: boolean
  change: (id: string, production: boolean) => void
}) {
  const trial = stationId !== STATION
  const [stations, setStations] = useState<Station[]>([])
  const [client] = useState(() => session?.account.client ?? demoClient(stationId, setStations, local.photoDigests))
  const scope = session?.account.draftScope
  const [production, setProduction] = useState(startInProduction)
  const productionDrafts = local.production
  const [board, setBoard] = useState<Board>()
  // 只有直接打开演示一站时可以离线续填。切站（包括切回一站）先确认站点及任务。
  const [draftState, setLocal] = useState(() => ({
    ...(verifyFirst ? { drafts: local.inspections, warning: '' } : readDrafts()),
    checks: new Map<string, 'changed' | 'failed' | 'loaded'>(),
    sheetRevision: 0,
  }))
  const { drafts, warning, checks: draftChecks } = draftState
  const latestDrafts = useRef(draftState)
  latestDrafts.current = draftState
  const [offline, setOffline] = useState(!navigator.onLine)
  const [issue, setIssue] = useState<string | PhotoCheckFailed>('')
  const [denied, setDenied] = useState(false)
  const [conflict, setConflict] = useState('')
  const photoConflict = issue instanceof PhotoCheckFailed ? issue.taskId : ''
  const [busy, setBusy] = useState<Operation | 'check' | null>(null)
  const pending = useRef<{ action: Operation; controller: AbortController }>()
  const [selection, select] = useState('')
  const [unavailable, setUnavailable] = useState<{ id: string; prior?: Task }>()
  const [tab, setTab] = useState<Tab>('全部')
  const [query, setQuery] = useState('')
  const [day, setDay] = useState('')
  const [detail, showDetail] = useState(false)

  const tasks = denied
    ? []
    : prioritize(board?.tasks ?? (verifyFirst ? [] : Array.from(drafts.values(), draft => draft.task)))
  const visible = filterTasks(tasks, tab, query, day)
  const current = unavailable ? undefined : (visible.find(task => task.id === selection) ?? visible[0])
  const view = useRef({ id: current?.id, prior: current, tab, query, day })
  view.current = { id: current?.id, prior: current ?? unavailable?.prior, tab, query, day }
  const next = day ? filterTasks(tasks, '待处理', '', day)[0] : tasks.find(editable)
  const loading = busy === 'load' || busy === 'check'
  const sending = busy === 'submit'
  const problem = offline
    ? verifyFirst && !board
      ? '网络已断开。请联网后手动重试，核对本站任务。'
      : '网络已断开。可继续填写，联网后请手动重试。'
    : typeof issue === 'string'
      ? issue
      : issue.message
  const incomplete = denied || problem ? 0 : (board?.incompleteCount ?? 0)
  const ready = !!board && !problem && !busy
  const withdrawal = !problem && unavailable && board?.withdrawal?.id === unavailable.id ? board.withdrawal : undefined

  function begin(action: Operation) {
    const controller = new AbortController()
    pending.current = { action, controller }
    setBusy(action)
    return session ? AbortSignal.any([controller.signal, session.signal]) : controller.signal
  }

  const stop = useCallback(() => {
    pending.current?.controller.abort()
    pending.current = undefined
    setBusy(null)
  }, [])

  function finish(signal: AbortSignal) {
    // 已中止的请求迟到时，新一轮刷新可能已经开始。
    if (signal.aborted) return
    pending.current = undefined
    setBusy(null)
  }

  const fileSelection: FileSelection = {
    reading: busy === 'file',
    disabled: !!busy,
    async read(prepare, add) {
      if (pending.current || session?.signal.aborted) return
      const signal = begin('file')
      try {
        const photo = await prepare(signal)
        if (photo && !signal.aborted) add(photo)
      } catch (error) {
        if (!signal.aborted) throw error
      } finally {
        finish(signal)
      }
    },
    cancel() {
      if (pending.current?.action === 'file') stop()
    },
  }

  const readWithAccess = useCallback<typeof readPhoto>(
    async (task, photo, signal) => {
      try {
        return await client.readPhoto(task, photo, signal)
      } catch (error) {
        // 一张图被拒绝后同步撤下其余预览，已离开的任务不影响新页面。
        if (!signal?.aborted && error instanceof AccessDenied) {
          stop()
          setDenied(true)
          setBoard(undefined)
          setIssue(error.message)
        }
        throw error
      }
    },
    [client, stop],
  )

  function updateDraft(task: Task, report: Report) {
    if (session?.signal.aborted) return
    select(task.id)
    const prev = latestDrafts.current
    const draft = writeDraft(task, report, prev.drafts.get(task.id), scope)
    const checks = new Map(prev.checks)
    checks.delete(task.id)
    // 连续输入可能早于下次渲染，下一笔必须以上一笔实际写入的内容为准。
    latestDrafts.current = { ...prev, checks, drafts: new Map(prev.drafts).set(task.id, draft) }
    setLocal(latestDrafts.current)
    return draft
  }

  function discard(expected?: Draft) {
    if (!expected || session?.signal.aborted) return
    const id = expected.task.id
    const result = removeDraft(expected, stationId, scope)
    if (result === 'removed' && photoConflict === id) {
      setIssue('')
      setConflict('')
    }
    setLocal(prev => {
      const checks = new Map(prev.checks)
      if (result === 'removed') checks.delete(id)
      else checks.set(id, result)
      const remaining = new Map(prev.drafts)
      if (result !== 'failed') remaining.delete(id)
      return { ...prev, checks, drafts: remaining }
    })
  }

  const refresh = () => loadBoard()

  async function loadBoard(compareId?: string) {
    if (pending.current || !navigator.onLine) return
    const signal = begin('load')
    const selected = view.current
    try {
      const latest = await client.loadBoard(signal)
      signal.throwIfAborted()
      // 只按核准的任务号补读缺稿或从其他页面取回、尚未在本页编辑的稿件。
      const { drafts: before, checks: prior } = latestDrafts.current
      const reload = latest.tasks.filter(({ id }) => {
        const draft = before.get(id)
        if (!draft) return verifyFirst || prior.get(id) === 'changed'
        return prior.get(id) === 'loaded' && !draft.temporary
      })
      const saved = readDrafts({ scope, stationId, tasks: reload })
      const verified = new Set<Draft>()
      for (const task of latest.tasks) {
        if (compareId || saved.missing.has(task.id)) continue
        const draft = saved.drafts.get(task.id) ?? latestDrafts.current.drafts.get(task.id)
        if (!draft?.photos?.length || !confirmed(task, draft)) continue
        setBusy('check')
        try {
          await client.verifyNewPhotos(draft.task, draft.photos, task, signal)
          signal.throwIfAborted()
          verified.add(draft)
        } catch (error) {
          // 用户可在核图期间明确舍弃。只忽略已移除原稿的迟到核图提示，权限等异常仍须处理。
          signal.throwIfAborted()
          const local = latestDrafts.current
          if (
            error instanceof PhotoCheckFailed &&
            before.get(task.id) === draft &&
            !local.drafts.has(task.id) &&
            !local.checks.has(task.id)
          )
            continue
          throw error
        }
      }
      // 仅在本站有效清单缺少原号时核对。留存记录不参与选单、回执确认或草稿清理。
      const previous = view.current.prior
      if (
        previous &&
        !latest.tasks.some(task => task.id === previous.id) &&
        !latest.itemIssues.some(issue => issue.id === previous.id)
      ) {
        latest.withdrawal = await client.readWithdrawal(previous, signal)
        signal.throwIfAborted()
      }
      // 筛选可能隐藏上次点选的任务，以响应到达时实际显示的完整编号为准。
      const shown = view.current
      const compare =
        compareId &&
        shown.id === selected.id &&
        shown.query === selected.query &&
        shown.day === selected.day &&
        shown.tab === selected.tab
      const id = compare ? compareId : shown.id
      if (id) {
        const choices = compare ? latest.tasks : filterTasks(latest.tasks, '全部', shown.query, shown.day)
        const active = choices.find(task => task.id === id)
        if (!active) {
          setUnavailable({ id, prior: shown.prior?.id === id ? shown.prior : undefined })
          showDetail(false)
        } else {
          if (!inTab(active, shown.tab)) setTab('全部')
          if (compare) {
            if (!filterTasks([active], '全部', shown.query, shown.day).length) changeFilter('', '')
            open(id)
          } else select(id)
        }
      }
      setBoard(latest)
      if (session) setStations([{ id: stationId, name: latest.station }])
      setIssue('')
      setDenied(false)
      setConflict('')
      // 核图期间仍可改稿或舍弃。只合并本页未动过且能确定存储状态的记录。
      const working = new Map(latestDrafts.current.drafts)
      const checks = new Map(latestDrafts.current.checks)
      let { sheetRevision } = latestDrafts.current
      for (const { id } of reload) {
        if (before.get(id) !== working.get(id) || prior.get(id) !== checks.get(id)) continue
        const draft = saved.drafts.get(id)
        if (draft) {
          // 刷新替换正在查看的草稿时，不能把原稿的“确认舍弃”按钮留给新稿。
          if (id === shown.id && before.has(id)) sheetRevision++
          working.set(id, draft)
          if (checks.has(id)) checks.set(id, 'loaded')
        } else if (saved.missing.has(id)) {
          working.delete(id)
          checks.delete(id)
        }
      }
      const nextWarning = !verifyFirst && !reload.length ? latestDrafts.current.warning : saved.warning
      setLocal({ drafts: working, checks, sheetRevision, warning: nextWarning })
      // 只读对照不确认回执，也不清理任何草稿。
      if (compareId) return
      // 回执可能丢失。只确认原版本的下一次提交，并与刷新期间仍可编辑的最新草稿核对。
      for (const task of latest.tasks) {
        const draft = working.get(task.id)
        if (!draft) continue
        if (confirmed(task, draft) && (!draft.photos?.length || verified.has(draft))) discard(draft)
        else if (!session) {
          const updated = syncDemoNotice(task, draft)
          if (updated !== draft) setLocal(prev => ({ ...prev, drafts: new Map(prev.drafts).set(task.id, updated) }))
        }
      }
    } catch (error) {
      if (signal.aborted) return
      if (session) setStations([])
      if (error instanceof PhotoCheckFailed) setConflict(error.taskId)
      // 换站或引用冲突时撤下旧图，草稿留待本次列表重新核实。
      if (error instanceof AccessDenied || error instanceof InvalidTaskList) {
        setDenied(true)
        setBoard(undefined)
      }
      setIssue(message(error, false))
    } finally {
      finish(signal)
    }
  }

  useLayoutEffect(() => {
    const disconnect = () => {
      if (pending.current?.action !== 'file') stop()
      setStations([])
      setOffline(true)
    }
    const leave = () => {
      if (!pending.current) return
      const reading = pending.current.action === 'file'
      stop()
      setIssue(reading ? '本机读图已取消，请刷新后重新选择。' : '核对已中断，服务可能已保存，请刷新核对。')
    }
    const reconnect = () => {
      setOffline(false)
      setIssue('网络已恢复，请手动重试核对任务。如刚提交，服务可能已保存。')
    }
    window.addEventListener('offline', disconnect)
    window.addEventListener('online', reconnect)
    window.addEventListener('pagehide', leave)
    if (!startInProduction) void refresh()
    return () => {
      pending.current?.controller.abort()
      local.inspections = new Map(
        [...latestDrafts.current.drafts].filter(
          ([, draft]) => draft.temporary || draft.photos?.some(photo => 'dataUrl' in photo),
        ),
      )
      window.removeEventListener('offline', disconnect)
      window.removeEventListener('online', reconnect)
      window.removeEventListener('pagehide', leave)
    }
  }, [])

  useLayoutEffect(() => {
    if (busy !== 'file') return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [busy])

  async function submit(report: Report) {
    if (
      !ready ||
      pending.current ||
      !navigator.onLine ||
      !current ||
      !board ||
      !editable(current) ||
      report.missingPhotos
    )
      return
    const previous = latestDrafts.current.drafts.get(current.id)
    if (previous && checkDraft(current, previous, scope) === 'changed') {
      const local = { ...previous, temporary: true, diverged: true }
      setLocal(prev => ({ ...prev, drafts: new Map(prev.drafts).set(current.id, local) }))
      return
    }
    // 旧稿首次向新版服务提交时，回查和冲突核对也要保留本次取单依据。
    const needsRevision = current.taskRevision && !previous?.task.taskRevision
    const draft = !previous || needsRevision ? updateDraft(current, report) : previous
    if (!draft || draft.diverged) return
    const signal = begin('submit')
    try {
      const updated = await client.submitTask(
        current,
        report.note,
        report.answers,
        report.photos,
        signal,
        report.photoItems,
        report.execution,
      )
      if (signal.aborted) return
      const mismatch = draftMismatch(updated, draft)
      if (mismatch) throw new VersionConflict(`${mismatch}，无法核实本次回执。请先刷新核对，勿重复提交。`)
      setBoard({ ...board, tasks: tasks.map(task => (task.id === updated.id ? updated : task)) })
      select(updated.id)
      setTab('全部')
      discard(draft)
    } catch (error) {
      if (signal.aborted) return
      if (error instanceof VersionConflict) setConflict(current.id)
      if (error instanceof AccessDenied) setDenied(true)
      setIssue(message(error, true))
    } finally {
      finish(signal)
    }
  }

  function open(id: string) {
    setUnavailable(undefined)
    select(id)
    showDetail(true)
  }

  function changeFilter(text: string, date: string) {
    // 重叠计划切换日期时，即使当前详情是自动显示的，也优先保留原单。
    if (current && filterTasks([current], tab, text, date).length) select(current.id)
    setQuery(text)
    setDay(date)
  }

  // 站名只取本次授权结果。生产页核对账号所属站时不加载巡检任务，也不恢复旧站名。
  async function verifyAccountStation(signal: AbortSignal) {
    setStations([])
    const verified = await client.loadStation(signal)
    signal.throwIfAborted()
    setStations([verified])
  }
  const stationName = stations.find(site => site.id === stationId)?.name
  const sites: StationSwitch | undefined =
    !session && (trial || stations.length > 1)
      ? {
          current: stationId,
          choices: stations,
          disabled: sending || busy === 'file' || offline,
          hasDrafts: () => latestDrafts.current.drafts.size > 0 || productionDrafts.hasDrafts(),
          onPick: id => {
            if (id !== STATION && !stations.some(item => item.id === id)) return
            if (pending.current?.action === 'file' || pending.current?.action === 'submit') return
            change(id, production)
          },
        }
      : undefined

  if (production)
    return (
      <ProductionBoard
        request={client.productionRequest}
        verifyStation={session ? verifyAccountStation : undefined}
        session={session}
        station={stationName}
        sites={sites}
        drafts={productionDrafts}
        onExit={() => {
          setProduction(false)
          if (trial || !board) {
            setBoard(undefined)
            setDenied(trial)
            void refresh()
          }
        }}
      />
    )

  const workspace = (
    <div class="app">
      <PadHeader
        session={session}
        sites={sites}
        station={stationName}
        locked={!!busy}
        problem={!!problem}
        connection={
          offline
            ? '已离线'
            : busy === 'check'
              ? '核对照片中'
              : loading
                ? '连接中'
                : issue
                  ? '待刷新'
                  : board
                    ? '已连接'
                    : '连接中'
        }
        onSwitch={() => {
          if (!pending.current) setProduction(true)
        }}
      />

      {problem && (
        <div class={photoConflict ? 'notice photo-conflict' : 'notice'} role="alert">
          <AlertTriangle size={20} />
          <span>
            {problem}
            {!verifyFirst && !denied && !board && drafts.size > 0 && ' 当前仅显示有本机草稿的任务。'}
          </span>
          {photoConflict && !offline && (
            <button type="button" class="outline" disabled={!!busy} onClick={() => loadBoard(photoConflict)}>
              查看服务版
            </button>
          )}
          <button type="button" class="outline" disabled={offline || !!busy} onClick={refresh}>
            <RefreshCw class={loading ? 'spin' : ''} size={17} />
            手动重试
          </button>
        </div>
      )}
      {warning && (
        <div class="storage-warning" role="alert">
          {warning}
        </div>
      )}
      {!denied && tasks.some(task => draftChecks.get(task.id) === 'changed') && (
        <div class="storage-warning" role="alert">
          其他页面已变更同一任务的草稿，本页未改动本机存储。请刷新列表，核对任务版本、草稿和照片后再操作。
        </div>
      )}
      {!denied && tasks.some(task => draftChecks.get(task.id) === 'failed') && (
        <div class="storage-warning" role="alert">
          本机草稿未能清除，请检查存储权限后重试。
        </div>
      )}
      {board && incomplete > 0 && <IncompleteNotice board={board} />}
      {withdrawal && !denied && <WithdrawalNotice task={withdrawal} draft={drafts.get(withdrawal.id)} />}
      {unavailable && !denied && !withdrawal && (
        <div class="notice" role="alert">
          <AlertTriangle size={20} />
          <p>
            刷新后，任务 #{unavailable.id} 已不在当前查询结果中。{drafts.has(unavailable.id) && '草稿已保留。'}
            {visible.length
              ? '请重新选择任务。'
              : tasks.length
                ? '请调整筛选后重新选择任务。'
                : '请刷新列表后重新选择任务。'}
          </p>
        </div>
      )}

      {tasks.length ? (
        <main class={`workspace${detail && current ? ' selected' : ''}`}>
          <TaskList
            tasks={tasks}
            visible={visible}
            drafts={drafts}
            current={current}
            tab={tab}
            query={query}
            day={day}
            sending={sending || fileSelection.reading}
            loading={loading}
            onReload={refresh}
            onTab={setTab}
            onFilter={changeFilter}
            onPick={open}
          />
          {current ? (
            <TaskSheet
              key={`${current.id}:${current.version}:${draftState.sheetRevision}`}
              task={current}
              station={stationName}
              draft={drafts.get(current.id)}
              online={ready}
              sending={sending}
              fileSelection={fileSelection}
              conflict={conflict === current.id || draftChecks.get(current.id) === 'changed'}
              onChange={report => updateDraft(current, report)}
              onDiscard={() => discard(drafts.get(current.id))}
              onSubmit={submit}
              onBack={() => showDetail(false)}
              onNext={
                next &&
                (() => {
                  setTab('待处理')
                  setQuery('')
                  open(next.id)
                })
              }
            />
          ) : (
            <div class="no-selection">{visible.length ? '请从列表中选择任务' : '没有符合条件的巡检任务'}</div>
          )}
        </main>
      ) : (
        <main class="empty">
          <img src="/station.svg" alt="" />
          <h1>
            {problem
              ? '暂未获取巡检任务'
              : !board
                ? '正在读取巡检任务'
                : incomplete
                  ? '暂无可处理的巡检任务'
                  : '暂无巡检任务'}
          </h1>
          <p>
            {denied
              ? '请核对站点、巡检权限和任务资料后重试。'
              : problem
                ? '连接恢复后，请手动重试。'
                : !board
                  ? '正在连接巡检服务…'
                  : incomplete
                    ? '请联系派单人核对巡检资料，恢复后刷新任务。'
                    : '任务从后台派发后，点刷新即可查看。'}
          </p>
          {!problem && (
            <button type="button" class="primary" disabled={loading} onClick={refresh}>
              <RefreshCw class={loading ? 'spin' : ''} size={19} />
              刷新任务
            </button>
          )}
        </main>
      )}
    </div>
  )
  return <PhotoReader.Provider value={readWithAccess}>{workspace}</PhotoReader.Provider>
}
