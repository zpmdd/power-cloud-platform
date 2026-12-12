import { ChevronRight, Clock3, FilePenLine, RefreshCw, Search, X } from 'lucide-preact'
import { editable, labels, stamp, type Task } from './tasks'
import type { Draft } from './drafts'

const tabs = ['全部', '待处理', '待审核', '已归档'] as const
export type Tab = typeof tabs[number]

export function filterTasks(tasks: Task[], tab: Tab, query: string) {
  const text = query.trim().toLowerCase().replace(/^#/, '')
  return tasks.filter(task =>
    (tab === '全部' || (tab === '待处理' ? editable(task) : labels[task.status] === tab))
    && (task.title.toLowerCase().includes(text) || task.id.toLowerCase().includes(text))
  )
}

interface ListProps {
  tasks: Task[]
  visible: Task[]
  drafts: Map<string, Draft>
  current?: Task
  tab: Tab
  query: string
  sending: boolean
  loading: boolean
  onReload: () => void
  onTab: (tab: Tab) => void
  onQuery: (text: string) => void
  onPick: (id: string) => void
}

export function TaskList(props: ListProps) {
  const { tasks, visible, drafts, current, tab, query, sending, loading, onReload, onTab, onQuery, onPick } = props
  return (
    <aside class="task-list" aria-label="任务列表">
      <div class="list-tools">
        <div class="list-heading">
          <h1>巡检任务 <span>{tasks.length}</span></h1>
          <button disabled={sending || loading} onClick={onReload}>
            <RefreshCw class={loading ? 'spin' : ''} size={18} />刷新
          </button>
        </div>
        <div class="search">
          <Search size={19} />
          <input type="text" inputMode="search" aria-label="搜索任务名称或编号" placeholder="搜索任务名称或编号"
            value={query} disabled={sending} onInput={event => onQuery(event.currentTarget.value)} />
          {query && <button aria-label="清空搜索" disabled={sending} onClick={() => onQuery('')}><X size={19} /></button>}
        </div>
        <div class="tabs" role="group" aria-label="任务状态">
          {tabs.map(item =>
            <button key={item} aria-pressed={tab === item} disabled={sending} onClick={() => onTab(item)}>
              {item}
            </button>
          )}
        </div>
      </div>
      <ul>
        {visible.map(task => {
          const last = task.history.at(-1)!
          return (
            <li key={task.id}>
              <button class="row" aria-current={task === current} disabled={sending} onClick={() => onPick(task.id)}>
                <span class="line">
                  <span class={'badge ' + task.status}>{labels[task.status]}</span>
                  <code>#{task.id.slice(0, 8).toUpperCase()}</code>
                </span>
                <strong>{task.title}</strong>
                <span class="row-time"><Clock3 size={15} />{stamp(last.at)}
                  {drafts.has(task.id) && <span><FilePenLine size={15} />草稿</span>}
                </span>
                <ChevronRight class="go" size={20} />
              </button>
            </li>
          )
        })}
        {!visible.length && (
          <li class="no-match">没有匹配的任务
            <button onClick={() => { onTab('全部'); onQuery('') }}>查看全部</button>
          </li>
        )}
      </ul>
    </aside>
  )
}
