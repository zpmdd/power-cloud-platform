import { ArrowLeft, CheckCircle, ChevronDown, History, ListChecks, RefreshCw, Send } from 'lucide-preact'
import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import type { FileSelection } from './local-photo'
import { DraftPictures, Gallery, HistoryPhotos, PhotoOrder, PhotoPicker, type ProductionSource } from './PhotoPanel'
import {
  canExecute,
  confirmedExecution,
  type Execution,
  fieldError,
  initialValues,
  type ProductionTask,
  states,
  steps,
  submission,
  validProductionText,
} from './production'
import type { ProductionDraft } from './production-drafts'
import { lastPhotos } from './production-photos'
import { LIMIT, stamp } from './tasks'

interface SheetProps {
  task: ProductionTask
  stationName?: string
  source: ProductionSource
  fileSelection: FileSelection
  draft?: ProductionDraft
  temporary?: ProductionDraft
  retained: NonNullable<ProductionDraft['retained']>
  stale: boolean
  locked: boolean
  problem: boolean
  busy: 'read' | 'write' | 'file' | null
  notice: string
  onEdit: (input: Execution) => void
  onDiscard: (version: number) => void
  onSubmit: () => void
  onClose: () => void
  onRead: () => void
}

export function productionVersions({ version, planVersion }: ProductionTask) {
  const plan = planVersion === undefined ? '方案版本未记录' : `方案第 ${planVersion} 版`
  return `工单第 ${version} 版 · ${plan}`
}

function Results({ labels, values }: { labels: Record<string, string>; values: ProductionTask['itemResults'] }) {
  return (
    <dl class="production-values">
      {Object.entries(labels).map(([id, label]) => (
        <div key={id}>
          <dt>{label}</dt>
          <dd>{String(values[id] ?? '') || '未填'}</dd>
        </div>
      ))}
    </dl>
  )
}

function ExecutionHistory({
  task,
  labels,
  source,
}: {
  task: ProductionTask
  labels: Record<string, string>
  source: ProductionSource
}) {
  const submissions = task.history.filter(entry => entry.action === 'submit')
  return (
    <details class="timeline">
      <summary>
        <History size={19} />
        流转记录 <span>{task.history.length} 条</span>
        <ChevronDown class="chevron" size={18} />
      </summary>
      <ol>
        {task.history.map((event, index) => (
          <li key={event.at + index}>
            <strong>
              第 {index + 1} 版 · {steps[event.action]}
            </strong>
            <span>{event.role === 'reviewer' ? '审核员' : '运行员'}</span>
            <time dateTime={event.at}>{stamp(event.at)}</time>
            {event.action === 'reschedule' && event.before && event.after && (
              <p>
                {event.before.startDate} 至 {event.before.endDate} → {event.after.startDate} 至 {event.after.endDate}
              </p>
            )}
            {event.note && <p>{event.note}</p>}
            {event.action === 'submit' && event.itemResults && <Results labels={labels} values={event.itemResults} />}
            {!!event.photos?.length && (
              <HistoryPhotos task={source} photos={event.photos} round={submissions.indexOf(event) + 1} />
            )}
          </li>
        ))}
      </ol>
    </details>
  )
}

function ExecutionFields({
  task,
  input,
  locked,
  onEdit,
}: {
  task: ProductionTask
  input: Execution
  locked: boolean
  onEdit: SheetProps['onEdit']
}) {
  const done = task.items.filter(item => !fieldError(item, input.values[item.id])).length
  return (
    <section class="production-fields">
      <h3>
        <ListChecks size={20} />
        执行项{' '}
        <small>
          已填 {done} / {task.items.length}
        </small>
      </h3>
      {task.items.map((item, index) => {
        const value = input.values[item.id] ?? ''
        const error = fieldError(item, value)
        const update = (next: string) => onEdit({ ...input, values: { ...input.values, [item.id]: next } })
        const control = `production-${item.id}`
        return (
          <fieldset key={item.id} disabled={locked}>
            <legend>
              {index + 1}. {item.label}
            </legend>
            {item.type === 'choice' ? (
              <div class="production-options">
                {item.options.map(option => (
                  <label key={option}>
                    <input
                      type="radio"
                      name={control}
                      checked={value === option}
                      value={option}
                      onChange={() => update(option)}
                    />
                    {option}
                  </label>
                ))}
              </div>
            ) : item.type === 'integer' ? (
              <>
                <input
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  aria-label={item.label}
                  value={value}
                  maxLength={32}
                  aria-invalid={!!value && !!error}
                  onInput={event => update(event.currentTarget.value)}
                />
                <small>
                  整数 · {item.min} 至 {item.max}，含上下限
                </small>
              </>
            ) : (
              <textarea
                aria-label={item.label}
                rows={2}
                aria-invalid={!!value && !!error}
                placeholder="填写本项结果"
                value={value}
                onInput={event => update(event.currentTarget.value)}
              />
            )}
            {value && error && (
              <p class="field-error" role="alert">
                {error}
              </p>
            )}
          </fieldset>
        )
      })}
      <label class="production-note">
        <strong>执行说明</strong>
        <small>
          {Array.from(input.note).length} / {LIMIT}
        </small>
        <textarea
          rows={3}
          aria-label="执行说明"
          aria-invalid={!!input.note && !validProductionText(input.note)}
          value={input.note}
          disabled={locked}
          placeholder="请填写本次执行情况，仅限虚构内容"
          onInput={event => onEdit({ ...input, note: event.currentTarget.value })}
        />
        {input.note && !validProductionText(input.note) && (
          <p class="field-error" role="alert">
            执行说明须含有效内容，含首尾空白最多 {LIMIT} 字。
          </p>
        )}
      </label>
    </section>
  )
}

export function ProductionSheet({
  task,
  stationName,
  source,
  fileSelection,
  draft,
  temporary,
  retained,
  stale,
  locked,
  busy,
  notice,
  problem,
  onClose,
  onDiscard,
  onEdit,
  onRead,
  onSubmit,
}: SheetProps) {
  const modal = useRef<HTMLDialogElement>(null)
  const [confirm, setConfirm] = useState<'submit' | number | null>(null)
  const diverged = !!temporary?.diverged
  const clearingCopy = !diverged && retained.some(copy => copy.version === confirm)
  const labels = Object.fromEntries(task.items.map(item => [item.id, item.label]))
  const editable = canExecute(task)
  const input = draft && !stale ? draft : initialValues(task)
  const { photos = [], missingPhotos = 0 } = input
  const newCount = photos.filter(photo => 'dataUrl' in photo).length
  const body = submission(task, input)
  const returned = task.status === 'returned'
  const last = task.history.at(-1)
  const withdrawal = task.withdrawn && last?.action === 'withdraw' ? last : undefined
  function draftStatus() {
    if (temporary) return '仅暂存本页，请勿关闭'
    if (problem) return '请先只读回查'
    if (stale) return '请核对旧稿'
    if (draft?.pending) return '提交待核对'
    if (missingPhotos) return `文字已保存，需重选 ${missingPhotos} 张`
    if (newCount) return `文字已保存，${newCount} 张新图仅在本页`
    return draft ? '已保存本机草稿' : '执行项和说明均为必填'
  }
  useLayoutEffect(() => {
    const dialog = modal.current
    if (!confirm || !dialog) return
    dialog.showModal()
    return () => dialog.close()
  }, [confirm])
  useLayoutEffect(() => {
    if (busy || problem) setConfirm(null)
  }, [busy, problem])
  return (
    <article class="sheet" aria-label="生产工单详情">
      <button type="button" class="back" disabled={busy === 'write' || busy === 'file'} onClick={onClose}>
        <ArrowLeft />
        生产列表
      </button>
      <div class="sheet-scroll">
        <header class="task-head">
          <div class="line">
            <span class={withdrawal ? 'badge' : `badge ${task.status}`}>
              {withdrawal ? '已撤派 · 只读' : states[task.status]}
            </span>
            <strong>{productionVersions(task)}</strong>
          </div>
          <h2>{task.title}</h2>
          <p>
            {withdrawal && '撤派前计划　'}
            {task.startDate} 至 {task.endDate}
          </p>
          <code>#{task.id}</code>
        </header>
        <div class="inspection">
          {withdrawal && task.originalSchedule && (
            <aside class="returned-note" role="status">
              <strong>
                撤派时间（北京时间）　
                <time dateTime={withdrawal.at}>
                  {new Date(withdrawal.at).toLocaleString('zh-CN', { timeZone: 'Etc/GMT-8', hourCycle: 'h23' })}
                </time>
              </strong>
              <p>撤派原因　{withdrawal.note}</p>
              <p>首派计划　{task.originalSchedule.startDate} 至 {task.originalSchedule.endDate}</p>
            </aside>
          )}
          {notice && (
            <p role="status" class="production-notice">
              {notice}
            </p>
          )}
          {!withdrawal && diverged && temporary && (
            <aside class="returned-note" role="alert">
              <strong>其他页面已更改或清除了这张工单的草稿</strong>
              <p>本页修改和选图未保存，暂不能提交。请先核对并另存需要的内容，再舍弃本页修改，点「只读回查」。</p>
              <button
                type="button"
                class="outline"
                disabled={!!busy || problem}
                onClick={() => setConfirm(temporary.version)}
              >
                舍弃本页修改
              </button>
            </aside>
          )}
          {task.photosUnavailable && (
            <aside class="returned-note" role="alert">
              <strong>照片原件缺失或与提交记录不符</strong>
              <p>本工单仅可查看文字记录。本机草稿不变，待原件恢复后请刷新工单。</p>
            </aside>
          )}
          {returned && !task.photosUnavailable && (
            <aside class="returned-note">
              <strong>退回原因</strong>
              <p>{last?.note}</p>
              <p>{draft && !stale ? '已保留本轮填写内容。' : '已带入上次结果，请按退回原因修正。'}</p>
            </aside>
          )}
          <section class="production-plan">
            <h3>{task.planName}</h3>
            <p>
              {task.category} · {task.cycle}
            </p>
            <p>
              项目部　{task.project ?? '未记录'} · 站点 {task.stationId}
            </p>
            <p>方案编号　{task.planId}</p>
            {task.description && <p>{task.description}</p>}
            {task.approvalRequestId ? (
              <p>
                <strong>预审已通过</strong> · 申请编号 {task.approvalRequestId}
              </p>
            ) : (
              <p>直接下达 · 无预审申请记录</p>
            )}
          </section>
          {!withdrawal && retained.map(copy => (
            <aside class="old-draft" key={copy.version}>
              {copy.photos?.some(photo => 'dataUrl' in photo) || copy.missingPhotos ? (
                <strong>第 {copy.version + 1} 版已有执行记录，请核对该轮照片。无法确认提交人。</strong>
              ) : confirmedExecution(task, copy.version, copy.key, copy) ? (
                <strong role="status">第 {copy.version + 1} 版已记录相同内容，无法确认提交人。</strong>
              ) : (
                <strong>第 {copy.version + 1} 版已有执行记录，原稿仅供对照。</strong>
              )}
              <details open={!returned && retained.length === 1}>
                <summary>
                  {temporary?.version === copy.version
                    ? `第 ${copy.version} 版对照稿仅暂存本页，请勿关闭`
                    : `保留了第 ${copy.version} 版草稿`}
                  <ChevronDown class="chevron" size={18} />
                </summary>
                <Results labels={copy.labels} values={copy.values} />
                <p>原说明　{copy.note || '未填'}</p>
                {!!copy.missingPhotos && <p>本机未保存 {copy.missingPhotos} 张新图，请从流转记录核对。</p>}
                {!!copy.photos?.length && (
                  <>
                    <PhotoOrder photos={copy.photos} previous={lastPhotos(task, copy.version)} />
                    <DraftPictures task={source} photos={copy.photos} />
                  </>
                )}
                <button
                  type="button"
                  class="outline"
                  disabled={!!busy || problem || diverged}
                  onClick={() => setConfirm(copy.version)}
                >
                  清除对照稿
                </button>
              </details>
            </aside>
          ))}
          {(stale || withdrawal) && draft && (
            <aside class="old-draft">
              <strong>
                {draft.temporary ? `第 ${draft.version} 版仅暂存本页，请勿关闭` : `保留了第 ${draft.version} 版草稿`}
              </strong>
              <p>
                {withdrawal ? '原号草稿仅供核对，不会带入其他工单。' : '工单或版本已变化，请先核对原稿。不会覆盖当前结果。'}
              </p>
              <Results labels={draft.labels} values={draft.values} />
              <p>原说明　{draft.note || '未填'}</p>
              {!!draft.missingPhotos && <p>本机未保存 {draft.missingPhotos} 张新图。</p>}
              {!!draft.photos?.length && <DraftPictures task={source} photos={draft.photos} />}
              {!withdrawal && (
                <button
                  type="button"
                  class="outline"
                  disabled={!!busy || problem || diverged}
                  onClick={() => setConfirm(draft.version)}
                >
                  舍弃旧稿
                </button>
              )}
            </aside>
          )}
          {withdrawal ? null : editable ? (
            <>
              <ExecutionFields task={task} input={input} locked={locked} onEdit={onEdit} />
              <PhotoPicker
                task={source}
                fileSelection={fileSelection}
                photos={photos}
                missing={missingPhotos}
                locked={locked}
                onChange={(selected, missing) => onEdit({ ...input, photos: selected, missingPhotos: missing })}
              />
            </>
          ) : (
            <section class="readback">
              {!task.photosUnavailable && (
                <strong>
                  <CheckCircle size={19} />
                  {task.status === 'submitted' ? '执行结果已提交，等待审核' : '执行结果已归档'}
                </strong>
              )}
              <Results labels={labels} values={task.itemResults} />
              <h3>执行说明</h3>
              <p>{task.result}</p>
              {!!source.photos.length && (
                <section class="submitted-photos">
                  <h3>本次执行照片</h3>
                  <Gallery
                    task={source}
                    photos={source.photos}
                    round={task.history.filter(event => event.action === 'submit').length}
                  />
                </section>
              )}
              {task.status === 'archived' && last?.note && <p>审核意见　{last.note}</p>}
            </section>
          )}
          <ExecutionHistory task={task} labels={labels} source={source} />
        </div>
      </div>
      <footer class="actions">
        {editable ? (
          <>
            <div class="draft-state">
              {draftStatus()}
              {draft && !locked && !diverged && (
                <button type="button" class="quiet" onClick={() => setConfirm(draft.version)}>
                  舍弃草稿
                </button>
              )}
            </div>
            <button
              type="button"
              class="primary"
              disabled={locked || diverged || !body}
              onClick={() => setConfirm('submit')}
            >
              <Send size={18} />
              {busy === 'write' ? '提交并核对…' : returned ? '重新提交' : '提交执行结果'}
            </button>
          </>
        ) : (
          <>
            <span>本工单只读</span>
            <button type="button" class="outline" disabled={!!busy || problem} onClick={onRead}>
              <RefreshCw size={18} />
              刷新工单
            </button>
          </>
        )}
      </footer>
      {confirm && (
        <dialog class="execution-confirm" ref={modal} aria-label="核对生产工单" onCancel={() => setConfirm(null)}>
          <h2>
            {diverged
              ? '确认舍弃本页修改？'
              : confirm === 'submit'
                ? '确认本次执行结果'
                : clearingCopy
                  ? '确认清除对照稿？'
                  : '确认舍弃本机草稿？'}
          </h2>
          {confirm === 'submit' && stationName && (
            <p class="execution-site">
              <strong>
                作业站点 <bdi>{stationName}</bdi> · <bdi>{task.stationId}</bdi>
              </strong>
            </p>
          )}
          <p>
            {task.title} · {confirm === 'submit' ? productionVersions(task) : `第 ${confirm} 版`}
          </p>
          <code>#{task.id}</code>
          {confirm === 'submit' && body ? (
            <>
              <Results labels={labels} values={body.itemResults} />
              <p>{body.note}</p>
              {body.photos && (
                <>
                  <h3>本次发送 {body.photos.length} 张照片</h3>
                  <PhotoOrder photos={body.photos} previous={source.photos} />
                </>
              )}
            </>
          ) : diverged ? (
            <p>本工单仅留在本页的修改和选图将丢失。不会删除本机存稿或工单记录。</p>
          ) : temporary ? (
            <p>只从本页移除这一版，暂不改动本机存稿。后续成功保存时将按剩余内容更新存稿。</p>
          ) : clearingCopy ? (
            <p>只清除本机这一版对照稿，清除后无法恢复。工单记录和其他版本草稿不受影响。</p>
          ) : (
            <p>舍弃后无法恢复本次未提交的内容。</p>
          )}
          <div class="line">
            <button type="button" onClick={() => setConfirm(null)}>
              取消
            </button>
            <button
              type="button"
              class={confirm === 'submit' ? 'primary' : 'danger'}
              disabled={!!busy || problem}
              onClick={() => {
                setConfirm(null)
                if (confirm === 'submit') onSubmit()
                else onDiscard(confirm)
              }}
            >
              {confirm === 'submit' ? '确认提交' : clearingCopy ? '确认清除' : '确认舍弃'}
            </button>
          </div>
        </dialog>
      )}
    </article>
  )
}
