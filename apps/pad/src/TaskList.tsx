import { ChevronRight, Clock3, FilePenLine, RefreshCw, Search, X } from 'lucide-preact'
import type { Draft } from './drafts'
import { dispatchDate, editable, labels, type Task } from './tasks'

const tabs = ['全部', '待处理', '待审核', '已归档'] as const
export type Tab = (typeof tabs)[number]

function matches(task: Task, text: string) {
  const id = task.id.toLowerCase()
  if (text.startsWith('#')) return id.includes(text.slice(1))
  if (task.title.toLowerCase().includes(text) || id.includes(text)) return true
  // 同批任务共享派发日，直接输入日期优先按计划日查找。
  if (text.startsWith('派发')) return dispatchDate(task).includes(text.slice(2).trim())
  return text.includes('-') && (task.plannedDate ?? dispatchDate(task)).includes(text)
}

export function inTab(task: Task, tab: Tab) {
  return tab === '全部' || (tab === '待处理' ? editable(task) : labels[task.status] === tab)
}

export function filterTasks(tasks: Task[], tab: Tab, query: string) {
  const text = query.trim().toLowerCase()
  return tasks.filter(task => inTab(task, tab) && matches(task, text))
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
          <h1>
            巡检任务 <span>{tasks.length}</span>
          </h1>
          <button type="button" disabled={sending || loading} onClick={onReload}>
            <RefreshCw class={loading ? 'spin' : ''} size={18} />
            刷新
          </button>
        </div>
        <div class="search">
          <Search size={19} />
          <input
            type="text"
            inputMode="search"
            aria-label="搜索任务名称、编号或日期"
            placeholder="任务名称、编号或日期"
            value={query}
            disabled={sending}
            onInput={event => onQuery(event.currentTarget.value)}
          />
          {query && (
            <button type="button" aria-label="清空搜索" disabled={sending} onClick={() => onQuery('')}>
              <X size={19} />
            </button>
          )}
        </div>
        <fieldset class="tabs" aria-label="任务状态">
          {tabs.map(item => (
            <button type="button" key={item} aria-pressed={tab === item} disabled={sending} onClick={() => onTab(item)}>
              {item}
            </button>
          ))}
        </fieldset>
      </div>
      <ul>
        {visible.map(task => {
          const day = task.plannedDate ?? dispatchDate(task)
          return (
            <li key={task.id}>
              <button
                type="button"
                class="row"
                aria-current={task === current}
                disabled={sending}
                onClick={() => onPick(task.id)}
              >
                <span class="line">
                  <span class={`badge ${task.status}`}>{labels[task.status]}</span>
                  <code>#{task.id.slice(0, 8).toUpperCase()}</code>
                </span>
                <strong>{task.title}</strong>
                <span class="row-time">
                  <Clock3 size={15} />
                  <time dateTime={day}>
                    {task.plannedDate ? '计划' : '派发'} {day}
                  </time>
                  {drafts.has(task.id) && (
                    <span>
                      <FilePenLine size={15} />
                      草稿
                    </span>
                  )}
                </span>
                <ChevronRight class="go" size={20} />
              </button>
            </li>
          )
        })}
        {!visible.length && (
          <li class="no-match">
            没有匹配的任务
            <button
              type="button"
              onClick={() => {
                onTab('全部')
                onQuery('')
              }}
            >
              查看全部
            </button>
          </li>
        )}
      </ul>
    </aside>
  )
}
