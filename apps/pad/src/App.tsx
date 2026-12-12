import { AlertTriangle, LogOut, MapPin, RefreshCw, UserRound, Wifi, WifiOff } from 'lucide-preact'
import { useCallback, useLayoutEffect, useRef, useState } from 'preact/hooks'
import type { PadAccount } from './account'
import { confirmed, type Draft, readDrafts, removeDraft, syncDemoNotice, writeDraft } from './drafts'
import { IncompleteNotice } from './IncompleteNotice'
import type { Report } from './inspection'
import { type FileSelection, readLocalPhoto } from './local-photo'
import { PhotoReader } from './PhotoPanel'
import { filterTasks, inTab, type Tab, TaskList } from './TaskList'
import { TaskSheet } from './TaskSheet'
import {
  AccessDenied,
  type Board,
  editable,
  InvalidTaskList,
  loadBoard,
  PhotoCheckFailed,
  prioritize,
  readPhoto,
  submitTask,
  type Task,
  VersionConflict,
  verifyNewPhotos,
} from './tasks'

function message(error: unknown, writing: boolean) {
  if (error instanceof TypeError || error instanceof DOMException || error instanceof SyntaxError) {
    return writing
      ? '提交结果尚未确认。服务可能已保存，请先刷新核对，勿重复提交。'
      : '无法连接巡检服务，请检查网络后重试。'
  }
  return error instanceof Error ? error.message : '操作失败，请稍后重试。'
}

const demo = { loadBoard, submitTask, readPhoto, verifyNewPhotos }

type Session = { account: PadAccount; signal: AbortSignal; logout: () => void }
type Operation = 'load' | 'submit' | 'file'

export function App({ session }: { session?: Session }) {
  const client = session ? session.account.client : demo
  const scope = session?.account.draftScope
  const [board, setBoard] = useState<Board>()
  const [{ drafts, warning }, setLocal] = useState(() =>
    session ? { drafts: new Map<string, Draft>(), warning: '' } : readDrafts(),
  )
  const latestDrafts = useRef(drafts)
  latestDrafts.current = drafts
  const [offline, setOffline] = useState(!navigator.onLine)
  const [issue, setIssue] = useState('')
  const [denied, setDenied] = useState(false)
  const [conflict, setConflict] = useState('')
  const [busy, setBusy] = useState<Operation | 'check' | null>(null)
  const pending = useRef<{ action: Operation; controller: AbortController }>()
  const [selection, select] = useState('')
  const [unavailable, setUnavailable] = useState('')
  const [tab, setTab] = useState<Tab>('全部')
  const [query, setQuery] = useState('')
  const [day, setDay] = useState('')
  const [detail, showDetail] = useState(false)

  const tasks = denied
    ? []
    : prioritize(board?.tasks ?? (session ? [] : Array.from(drafts.values(), draft => draft.task)))
  const visible = filterTasks(tasks, tab, query, day)
  const current = unavailable ? undefined : (visible.find(task => task.id === selection) ?? visible[0])
  const view = useRef({ id: current?.id, tab, query, day })
  view.current = { id: current?.id, tab, query, day }
  const next = day ? filterTasks(tasks, '待处理', '', day)[0] : tasks.find(editable)
  const loading = busy === 'load' || busy === 'check'
  const sending = busy === 'submit'
  const problem = offline
    ? session && !board
      ? '网络已断开。请联网后手动重试，核对本站任务。'
      : '网络已断开。可继续填写，联网后请手动重试。'
    : issue
  const incomplete = denied || problem ? 0 : (board?.incompleteCount ?? 0)
  const ready = !!board && !problem && !busy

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
    async read(file, add) {
      if (pending.current || session?.signal.aborted) return
      const signal = begin('file')
      try {
        const photo = await readLocalPhoto(file, signal)
        if (!signal.aborted) add(photo)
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
    const draft = writeDraft(task, report, scope)
    setLocal(prev => ({ ...prev, drafts: new Map(prev.drafts).set(task.id, draft) }))
    return draft
  }

  function discard(id: string, expected?: Draft) {
    if (session?.signal.aborted) return
    const removed = removeDraft(id, scope, expected)
    setLocal(prev => {
      const remaining = new Map(prev.drafts)
      remaining.delete(id)
      return {
        drafts: remaining,
        warning: removed ? prev.warning : '本机草稿未能清除，请检查其他页面的编辑和存储权限。',
      }
    })
  }

  async function refresh() {
    if (pending.current || !navigator.onLine) return
    const signal = begin('load')
    try {
      const latest = await client.loadBoard(signal)
      signal.throwIfAborted()
      // 只有当前页还持有新图字节。先核对原提交，读图期间仍可改稿，不能用旧结果删除新输入。
      const verified = new Set<Draft>()
      for (const task of latest.tasks) {
        const draft = latestDrafts.current.get(task.id)
        if (!draft?.photos?.some(photo => 'dataUrl' in photo) || !confirmed(task, draft)) continue
        setBusy('check')
        await client.verifyNewPhotos(draft.task.version, draft.photos, task, signal)
        signal.throwIfAborted()
        verified.add(draft)
      }
      // 筛选可能隐藏上次点选的任务，以响应到达时实际显示的完整编号为准。
      const shown = view.current
      if (shown.id) {
        const active = filterTasks(latest.tasks, '全部', shown.query, shown.day).find(task => task.id === shown.id)
        if (active) {
          select(active.id)
          if (!inTab(active, shown.tab)) setTab('全部')
        } else {
          setUnavailable(shown.id)
          showDetail(false)
        }
      }
      setBoard(latest)
      setIssue('')
      setDenied(false)
      setConflict('')
      let local = latestDrafts.current
      if (session) {
        const saved = readDrafts({ scope: session.account.draftScope, tasks: latest.tasks })
        // 当前页内的草稿更新更晚，还可能含有未提交的新照片。
        for (const [id, draft] of local) saved.drafts.set(id, draft)
        local = saved.drafts
        setLocal(saved)
      }
      // 回执可能丢失。只确认原版本的下一次提交，并与刷新期间仍可编辑的最新草稿核对。
      for (const task of latest.tasks) {
        const draft = local.get(task.id)
        if (!draft) continue
        if (confirmed(task, draft) && (!draft.photos?.some(photo => 'dataUrl' in photo) || verified.has(draft)))
          discard(task.id, draft)
        else if (!session) {
          const updated = syncDemoNotice(task, draft)
          if (updated !== draft) setLocal(prev => ({ ...prev, drafts: new Map(prev.drafts).set(task.id, updated) }))
        }
      }
    } catch (error) {
      if (signal.aborted) return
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
    void refresh()
    return () => {
      pending.current?.controller.abort()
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
    const signal = begin('submit')
    const draft = drafts.get(current.id) ?? updateDraft(current, report)
    try {
      const updated = await client.submitTask(current, report.note, report.answers, report.photos, signal)
      if (signal.aborted) return
      setBoard({ ...board, tasks: tasks.map(task => (task.id === updated.id ? updated : task)) })
      select(updated.id)
      setTab('全部')
      discard(updated.id, draft)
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
    setUnavailable('')
    select(id)
    showDetail(true)
  }

  function changeFilter(text: string, date: string) {
    // 重叠计划切换日期时，即使当前详情是自动显示的，也优先保留原单。
    if (current && filterTasks([current], tab, text, date).length) select(current.id)
    setQuery(text)
    setDay(date)
  }

  const workspace = (
    <div class="app">
      <header class={session ? 'topbar signed-in' : 'topbar'}>
        <div class="brand">
          <img src="/mark.svg" alt="" width="36" height="36" />
          电力云平台
        </div>
        <span class="section-title">现场巡检</span>
        <span class="station">
          <MapPin size={18} />
          {board?.station ?? (session ? '核对站点' : '虚构样例')}
        </span>
        <span class={`connection${problem ? ' interrupted' : ''}`} role="status">
          {problem ? <WifiOff size={19} /> : <Wifi size={19} />}
          {offline
            ? '已离线'
            : busy === 'check'
              ? '核对新图中'
              : loading
                ? '连接中'
                : issue
                  ? '待刷新'
                  : board
                    ? '已连接'
                    : '连接中'}
        </span>
        {session ? (
          <>
            <span class="account-name" title={session.account.username}>
              <UserRound size={18} />
              <bdi>{session.account.username}</bdi>
            </span>
            <button type="button" class="logout" onClick={session.logout}>
              <LogOut size={18} />
              退出登录
            </button>
          </>
        ) : (
          <span class="role">
            <UserRound size={18} />
            巡检员
          </span>
        )}
      </header>

      {problem && (
        <div class="notice" role="alert">
          <AlertTriangle size={20} />
          <span>
            {problem}
            {!denied && !board && drafts.size > 0 && ' 当前仅显示有本机草稿的任务。'}
          </span>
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
      {board && incomplete > 0 && <IncompleteNotice board={board} />}
      {unavailable && !denied && (
        <div class="notice" role="alert">
          <AlertTriangle size={20} />
          <p>
            刷新后，任务 #{unavailable} 已不在当前查询结果中。{drafts.has(unavailable) && '草稿已保留。'}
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
              key={`${current.id}:${current.version}`}
              task={current}
              draft={drafts.get(current.id)}
              online={ready}
              sending={sending}
              fileSelection={fileSelection}
              conflict={conflict === current.id}
              onChange={report => updateDraft(current, report)}
              onDiscard={() => discard(current.id)}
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
