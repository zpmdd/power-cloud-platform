import { useRef, useState } from 'preact/hooks'
import {
  ArrowLeft, ArrowRight, CalendarClock, CheckCheck, ChevronDown, CircleCheck,
  FilePenLine, History, Plus, Send, Undo2,
} from 'lucide-preact'
import type { Draft } from './drafts'
import { actions, editable, labels, LIMIT, stamp, type Task } from './tasks'

interface SheetProps {
  task: Task
  draft?: Draft
  online: boolean
  sending: boolean
  onChange: (note: string) => void
  onDiscard: () => void
  onSubmit: (note: string) => void
  onBack: () => void
  onNext?: () => void
}

function Timeline({ task }: { task: Task }) {
  return (
    <details class="timeline" open={!editable(task)}>
      <summary>
        <History size={20} /> 流转记录 <span>{task.history.length}</span>
        <ChevronDown class="chevron" size={20} />
      </summary>
      <ol>
        {[...task.history].reverse().map((entry, index) =>
          <li key={index}>
            <b>{actions[entry.action]}</b>
            <span>{entry.role === 'operator' ? '巡检员' : '审核员'}</span>
            <time dateTime={entry.at}>{stamp(entry.at)}</time>
            {entry.note && <p>{entry.note}</p>}
          </li>
        )}
      </ol>
    </details>
  )
}

function DiscardButton({ onDiscard }: { onDiscard: () => void }) {
  const [confirm, setConfirm] = useState(false)
  if (!confirm) return <button class="quiet" onClick={() => setConfirm(true)}>舍弃草稿</button>
  return (
    <div class="confirm">
      <button class="danger" onClick={() => { onDiscard(); setConfirm(false) }}>确认舍弃</button>
      <button class="quiet" onClick={() => setConfirm(false)}>取消</button>
    </div>
  )
}

const prompts = ['设备编号', '检查情况', '处理措施']

export function TaskSheet(props: SheetProps) {
  const { task, draft, sending, online, onChange, onDiscard, onSubmit, onNext, onBack } = props
  const input = useRef<HTMLTextAreaElement>(null)
  const canEdit = editable(task)
  const stale = draft && draft.task.version !== task.version
  const note = draft && !stale ? draft.note : task.result
  const returned = task.status === 'returned'
  const reason = returned && task.history.at(-1)
  const hasContent = note.replace(/^(设备编号|检查情况|处理措施)：/gm, '').trim().length > 0
  const canSubmit = !stale && hasContent && note.length <= LIMIT && online && !sending

  function insert(label: string) {
    const next = (note && !note.endsWith('\n') ? note + '\n' : note) + label + '：'
    onChange(next)
    input.current?.focus()
    requestAnimationFrame(() => input.current?.setSelectionRange(next.length, next.length))
  }

  return (
    <article class="sheet" aria-label="任务详情">
      <button class="back" onClick={onBack} disabled={sending}><ArrowLeft />任务列表</button>
      <div class="sheet-scroll">
        <header class="task-head">
          <div class="line">
            <span class={'badge ' + task.status}>{labels[task.status]}</span>
            <code title={task.id}>#{task.id.slice(0, 8).toUpperCase()}</code>
          </div>
          <h2>{task.title}</h2>
          <div class="issued">
            <CalendarClock size={17} />
            {stamp(task.history[0].at)} 派发
            <span>第 {task.version} 版</span>
          </div>
        </header>
        <div class="inspection">
          {reason && (
            <aside class="returned-note">
              <strong><Undo2 size={19} />退回原因</strong>
              <p>{reason.note}</p>
            </aside>
          )}
          {stale && (
            <aside class="old-draft">
              <strong>本机有旧版草稿，请核对</strong>
              <p>{draft.note || '（空草稿）'}</p>
              <div class="line">
                {canEdit && <button class="outline" onClick={() => onChange(draft.note)}>采用草稿</button>}
                <DiscardButton onDiscard={onDiscard} />
              </div>
            </aside>
          )}
          {canEdit ? (
            <section class="editor">
              <div class="editor-heading">
                <label for="result">巡检结果 <span>*</span></label>
                <small>{note.length} / {LIMIT}</small>
              </div>
              {returned && !draft && <p class="prefill">已带入上次结果，请根据退回原因补充。</p>}
              <textarea
                id="result" rows={5} required maxLength={LIMIT} readOnly={sending || stale}
                placeholder="请记录设备编号、现场检查情况和处理措施…"
                value={note}
                onInput={event => onChange(event.currentTarget.value)}
              />
              <div class="prompts">
                {prompts.map(label =>
                  <button key={label} disabled={sending || stale || note.length + label.length + 2 > LIMIT}
                    onClick={() => insert(label)}><Plus size={16} />{label}</button>
                )}
              </div>
            </section>
          ) : (
            <section class="readback">
              <strong><CircleCheck size={19} />{task.status === 'submitted' ? '已提交，等待审核' : '审核通过，已归档'}</strong>
              <h3>巡检结果</h3>
              <p>{task.result}</p>
            </section>
          )}
          <Timeline task={task} />
        </div>
      </div>
      {canEdit ? (
        <footer class="actions">
          <div class="draft-state">
            {draft && !stale ? (
              <>
                <span class={draft.temporary ? 'warning' : ''}>
                  {draft.temporary ? <FilePenLine size={18} /> : <CheckCheck size={18} />}
                  {draft.temporary ? '仅暂存本页，请勿关闭' : '本机草稿 · ' + stamp(draft.savedAt).slice(-5)}
                </span>
                {!sending && <DiscardButton onDiscard={onDiscard} />}
              </>
            ) : <span><FilePenLine size={18} />{stale ? '请先核对旧版草稿' : '输入后自动存为本机草稿'}</span>}
          </div>
          <button class="primary" disabled={!canSubmit} onClick={() => onSubmit(note)}>
            <Send size={19} />{sending ? '提交中…' : returned ? '重新提交' : '提交审核'}
          </button>
        </footer>
      ) : onNext && (
        <footer class="actions next">
          <button class="primary" onClick={onNext}>下一项待办<ArrowRight size={20} /></button>
        </footer>
      )}
    </article>
  )
}
