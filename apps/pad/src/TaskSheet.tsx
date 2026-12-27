import {
  ArrowLeft,
  ArrowRight,
  CalendarClock,
  CheckCheck,
  ChevronDown,
  CircleCheck,
  FilePenLine,
  History,
  Plus,
  Send,
  Undo2,
} from 'lucide-preact'
import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import { adoptReport, canCompareOriginals, confirmed, type Draft, draftMismatch } from './drafts'
import { OriginalItemsNotice } from './IncompleteNotice'
import { ExecutionFields } from './InspectionExecution'
import { AnswerSummary, InspectionFields, inspectFields, PhotoItemFields } from './InspectionFields'
import { executionTimeError, type Report, selectedPhotoItems, submissionAnswers } from './inspection'
import type { FileSelection } from './local-photo'
import { DraftPictures, Gallery, HistoryPhotos, PhotoOrder, PhotoPicker } from './PhotoPanel'
import { PlanDates } from './PlanDates'
import { dispatchDate, editable, historyLabel, LIMIT, labels, stamp, type Task } from './tasks'

interface SheetProps {
  station?: string
  task: Task
  draft?: Draft
  online: boolean
  sending: boolean
  fileSelection: FileSelection
  conflict: boolean
  onChange: (report: Report) => void
  onDiscard: () => void
  onSubmit: (report: Report) => void
  onBack: () => void
  onNext?: () => void
}

export function WithdrawalNotice({ task, draft }: { task: Task; draft?: Draft }) {
  return (
    <div class="notice" role="status">
      <div>
        <p>
          任务 #{task.id} 已撤派 · 第 {task.version} 版 · 只读。请重新选择任务。
          {draft && (
            <>原号第 {draft.task.version} 版草稿{draft.temporary ? '仅暂存本页，请勿关闭' : '已保留'}，不会带入其他任务。</>
          )}
        </p>
        <details class="incomplete-history">
          <summary>查看撤派原因和历次计划（北京时间）</summary>
          <div>
            {task.history.map((entry, index) => (
              <section key={index}>
                <strong>{historyLabel(task.history, index)}</strong>
                <p>
                  <time dateTime={entry.at}>
                    {new Date(entry.at).toLocaleString('zh-CN', { timeZone: 'Etc/GMT-8', hourCycle: 'h23' })}
                  </time>
                  {' · 巡检员 · '}
                  {entry.note}
                </p>
              </section>
            ))}
          </div>
        </details>
      </div>
    </div>
  )
}

function Timeline({ task }: { task: Task }) {
  const submissions = task.history.filter(entry => entry.action === 'submit')
  return (
    <details class="timeline" open={!editable(task)}>
      <summary>
        <History size={20} /> 流转记录 <span>{task.history.length}</span>
        <ChevronDown class="chevron" size={20} />
      </summary>
      <ol>
        {[...task.history].reverse().map((entry, index) => (
          <li key={index}>
            <b>{historyLabel(task.history, task.history.length - index - 1)}</b>
            <span>{entry.role === 'operator' ? '巡检员' : '审核员'}</span>
            <time dateTime={entry.at}>{stamp(entry.at)}</time>
            {entry.note && <p>{entry.note}</p>}
            {entry.action === 'submit' && (
              <ExecutionFields items={task.inspectionItems ?? []} value={entry.inspectionRecord} />
            )}
            {entry.action === 'submit' && entry.photos?.length ? (
              <HistoryPhotos task={task} photos={entry.photos} round={submissions.indexOf(entry) + 1} />
            ) : null}
            {entry.answers && entry.answers.length > 0 && task.inspectionItems && (
              <details class="previous-answers">
                <summary>本次填报明细（{entry.answers.length} 项）</summary>
                <AnswerSummary
                  items={task.inspectionItems}
                  answers={entry.answers}
                  photoItems={entry.inspectionRecord?.photoItems}
                />
              </details>
            )}
          </li>
        ))}
      </ol>
    </details>
  )
}

function DiscardButton({ onDiscard, local }: { onDiscard: () => void; local?: boolean }) {
  const [confirm, setConfirm] = useState(false)
  if (!confirm)
    return (
      <button type="button" class="quiet" onClick={() => setConfirm(true)}>
        {local ? '舍弃本页修改' : '舍弃草稿'}
      </button>
    )
  return (
    <div class="confirm">
      <button
        type="button"
        class="danger"
        onClick={() => {
          onDiscard()
          setConfirm(false)
        }}
      >
        确认舍弃
      </button>
      <button type="button" class="quiet" onClick={() => setConfirm(false)}>
        取消
      </button>
    </div>
  )
}

const prompts = ['设备编号', '检查情况', '处理措施']

export function TaskSheet(props: SheetProps) {
  const { task, draft, sending, conflict, online, onChange, onDiscard, onSubmit, onNext, onBack } = props
  const input = useRef<HTMLTextAreaElement>(null)
  const items = task.inspectionItems ?? []
  const mismatch = draft && draftMismatch(task, draft)
  const stale = draft && (draft.task.version !== task.version || !!mismatch)
  const archivedWithoutRevision = task.status === 'archived' && !task.taskRevision && !!draft?.task.taskRevision
  const comparing = stale && !!draft.photos?.length && (archivedWithoutRevision || confirmed(task, draft))
  const original = comparing && canCompareOriginals(task, draft) ? draft.task : undefined
  const draftRound = original && original.history.filter(entry => entry.action === 'submit').length + 1
  const canEdit = editable(task) && !comparing
  const locked = sending || conflict || !!stale || props.fileSelection.reading
  const report: Report = draft && !stale ? draft : { note: task.result, answers: task.answers ?? [] }
  const { note, answers, execution, photos = [], missingPhotos = 0, missingReferences } = report
  const timeError = executionTimeError(execution)
  const photoItems = report.photoItems ?? selectedPhotoItems(task, photos)
  const change = (patch: Partial<Report>) =>
    onChange({ note, answers, execution, photos, photoItems, missingPhotos, missingReferences, ...patch })
  const fields = inspectFields(items, answers)
  const incomplete = fields.some(field => field.error)
  const returned = task.status === 'returned'
  const reason = returned && task.history.at(-1)
  const hasContent = note.replace(/^(设备编号|检查情况|处理措施)：/gm, '').trim().length > 0
  const canSubmit =
    !draft?.diverged &&
    !locked &&
    !incomplete &&
    !timeError &&
    hasContent &&
    note.length <= LIMIT &&
    online &&
    !missingPhotos
  const [confirming, setConfirming] = useState(false)
  const modal = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    setConfirming(false)
  }, [task, draft, canSubmit])
  useLayoutEffect(() => {
    const dialog = modal.current
    if (!confirming || !dialog) return
    dialog.showModal()
    return () => dialog.close()
  }, [confirming])

  const discard = draft && (
    <DiscardButton key={draft.diverged ? 'local' : 'saved'} local={draft.diverged} onDiscard={onDiscard} />
  )

  function insert(label: string) {
    const separator = note && !note.endsWith('\n') ? '\n' : ''
    const next = `${note}${separator}${label}：`
    change({ note: next })
    input.current?.focus()
    requestAnimationFrame(() => input.current?.setSelectionRange(next.length, next.length))
  }

  return (
    <article class="sheet" aria-label="任务详情">
      <button type="button" class="back" onClick={onBack} disabled={sending || props.fileSelection.reading}>
        <ArrowLeft />
        任务列表
      </button>
      <div class="sheet-scroll">
        <header class="task-head">
          <div class="line">
            <span class={`badge ${task.status}`}>{labels[task.status]}</span>
            <code>#{task.id}</code>
          </div>
          <h2>{task.title}</h2>
          <div class="issued">
            <CalendarClock size={17} />
            <time dateTime={task.history[0].at}>
              派发 {dispatchDate(task)} {stamp(task.history[0].at).slice(-5)}
            </time>
            <span>任务第 {task.version} 版</span>
          </div>
          <div class="schedule">
            <PlanDates task={task} />
            {task.planVersion && <span>方案第 {task.planVersion} 版</span>}
          </div>
        </header>
        <div class="inspection">
          <OriginalItemsNotice task={task} />
          {reason && (
            <aside class="returned-note">
              <strong>
                <Undo2 size={19} />
                退回原因
              </strong>
              <p>{reason.note}</p>
              {canEdit && <p>上次登记见流转记录。本轮实际时间和对象状态请重新选填。</p>}
            </aside>
          )}
          {draft?.diverged && (
            <aside class="old-draft" role="alert">
              <strong>其他页面已变更本机草稿</strong>
              <p>本页修改和选图尚未保存，暂不能提交。请先核对并另存需要的内容，再舍弃本页修改，刷新列表读取本机草稿。</p>
            </aside>
          )}
          {stale && (
            <aside class="old-draft">
              <strong>{draft.temporary ? '本页有旧版修改，尚未保存' : '本机有旧版草稿，请核对'}</strong>
              {task.history[1]?.action === 'reschedule' && (
                <p>
                  第 {draft.task.version} 版 · <PlanDates task={draft.task} />
                </p>
              )}
              <p>{draft.note || '（空草稿）'}</p>
              {draft.photos?.length || draft.missingPhotos ? (
                <p>
                  草稿已选 {draft.photos?.length ?? 0} 张。
                  {!!draft.missingPhotos &&
                    (task.status === 'archived'
                      ? `另有 ${draft.missingPhotos} 张新图在草稿中只记了张数。`
                      : `另需重选 ${draft.missingPhotos} 张。`)}
                  {task.status === 'archived' && '已归档，旧稿仅供核对。'}
                </p>
              ) : null}
              {comparing && (
                <>
                  <p>
                    第 {draft.task.version} 版原稿的照片未核实，无法确认提交人。
                    {draft.photos?.some(photo => 'dataUrl' in photo) && '新图仅留在本页。'}
                    {draftRound && `请对照下方服务记录中的第 ${draftRound} 次填报。`}
                    {archivedWithoutRevision ? '归档记录仅供查看，不会自动清稿。' : '回任务列表点「刷新」可重新核实。'}
                    确认舍弃会移除本机草稿和本页选图，不影响服务记录。
                  </p>
                  {!original && draft.photos?.some(photo => 'id' in photo) && (
                    <p>无法核实沿用图，请在下方服务记录中查看实际原件。</p>
                  )}
                  <DraftPictures task={task} original={original} photos={draft.photos ?? []} />
                </>
              )}
              {!!draft.missingPhotos && <p>本机未保存新图原文，无法自动核实。请在流转记录中查看对应轮次的照片。</p>}
              {draft.execution && <ExecutionFields items={draft.task.inspectionItems ?? []} value={draft.execution} />}
              {draft.task.inspectionItems?.length ? (
                <AnswerSummary items={draft.task.inspectionItems} answers={draft.answers} />
              ) : null}
              {mismatch && (
                <p>
                  {mismatch}，旧草稿仅供核对。
                  {canEdit && '请先另存需要的内容，确认舍弃后再按当前记录填写。'}
                </p>
              )}
              <div class="line">
                {canEdit && !mismatch && !draft.diverged && (
                  <button type="button" class="outline" onClick={() => onChange(adoptReport(task, draft))}>
                    采用草稿
                  </button>
                )}
                {discard}
              </div>
            </aside>
          )}
          {comparing && <h3>服务记录 · 第 {task.version} 版（只读）</h3>}
          {returned && !draft && <p class="prefill">已带入上次结果，请根据退回原因补充。</p>}
          {canEdit && (
            <ExecutionFields
              items={items}
              value={execution}
              locked={locked}
              error={timeError}
              onChange={execution => change({ execution })}
            />
          )}
          {fields.length > 0 && (
            <InspectionFields
              fields={fields}
              photoItems={canEdit ? photoItems : selectedPhotoItems(task, task.photos ?? [])}
              locked={locked}
              onChange={canEdit ? entries => change({ answers: entries }) : undefined}
            />
          )}
          {canEdit ? (
            <section class="editor">
              <div class="editor-heading">
                <label for="result">
                  {fields.length > 0 ? '巡检总结' : '巡检结果'} <span>*</span>
                </label>
                <small>
                  {note.length} / {LIMIT}
                </small>
              </div>
              <textarea
                id="result"
                rows={5}
                required
                maxLength={LIMIT}
                readOnly={locked}
                placeholder="请记录设备编号、现场检查情况和处理措施…"
                value={note}
                onInput={event => change({ note: event.currentTarget.value })}
              />
              <div class="prompts">
                {prompts.map(label => (
                  <button
                    type="button"
                    key={label}
                    disabled={locked || note.length + label.length + 2 > LIMIT}
                    onClick={() => insert(label)}
                  >
                    <Plus size={16} />
                    {label}
                  </button>
                ))}
              </div>
            </section>
          ) : (
            <section class="readback">
              {!comparing && (
                <strong>
                  <CircleCheck size={19} />
                  {task.status === 'submitted' ? '已提交，等待审核' : '审核通过，已归档'}
                </strong>
              )}
              <h3>{fields.length > 0 ? '巡检总结' : '巡检结果'}</h3>
              <p>{task.result}</p>
            </section>
          )}
          {canEdit ? (
            <PhotoPicker
              task={task}
              fileSelection={props.fileSelection}
              photos={photos}
              missing={missingPhotos}
              missingReferences={missingReferences}
              locked={locked}
              onChange={(selected, missing, references) =>
                change({
                  photos: selected,
                  photoItems: selectedPhotoItems(task, selected, report),
                  missingPhotos: missing,
                  missingReferences: references || undefined,
                })
              }
            />
          ) : task.photos?.length ? (
            <section class="submitted-photos">
              <h3>{comparing ? '最近一次提交照片' : '本次提交照片'}</h3>
              <Gallery
                task={task}
                photos={task.photos}
                round={task.history.filter(entry => entry.action === 'submit').length}
              />
            </section>
          ) : null}
          {canEdit && items.length > 0 && photos.length > 0 && (
            <PhotoItemFields
              items={items}
              names={photos.map(photo =>
                'id' in photo ? task.photos?.find(ref => ref.id === photo.id)?.name ?? '沿用图' : photo.name,
              )}
              photoItems={photoItems}
              locked={locked}
              onChange={links => change({ photoItems: links })}
            />
          )}
          <Timeline task={task} />
        </div>
      </div>
      {canEdit ? (
        <footer class="actions">
          <div class="draft-state">
            <OriginalItemsNotice task={task} compact />
            {draft && !stale ? (
              <>
                <span class={draft.temporary || missingPhotos ? 'warning' : ''}>
                  {draft.temporary ? <FilePenLine size={18} /> : <CheckCheck size={18} />}
                  {draft.diverged
                    ? '草稿冲突，修改仅暂存本页'
                    : draft.temporary
                      ? '仅暂存本页，请勿关闭'
                      : missingPhotos
                        ? `需重选 ${missingPhotos} 张照片`
                        : `本机草稿 · ${stamp(draft.savedAt).slice(-5)}`}
                </span>
                {!locked && discard}
              </>
            ) : (
              <span>
                <FilePenLine size={18} />
                {conflict ? '请刷新列表后再填写' : stale ? '请先核对旧版草稿' : '输入后自动存为本机草稿'}
              </span>
            )}
          </div>
          <button type="button" class="primary" disabled={!canSubmit} onClick={() => setConfirming(true)}>
            <Send size={19} />
            {props.fileSelection.reading
              ? '正在读图…'
              : sending
                ? photos.length
                  ? '提交并核对照片…'
                  : '提交中…'
                : returned
                  ? '重新提交'
                  : '提交审核'}
          </button>
        </footer>
      ) : (
        onNext && (
          <footer class="actions next">
            <button type="button" class="primary" onClick={onNext}>
              下一项待办
              <ArrowRight size={20} />
            </button>
          </footer>
        )
      )}
      {confirming && canEdit && canSubmit && (
        <dialog
          class="inspection-review"
          ref={modal}
          aria-labelledby="review-title"
          onCancel={() => setConfirming(false)}
        >
          <div class="sheet-scroll">
            <h2 id="review-title">{returned ? '核对退回重报' : '核对首次填报'}</h2>
            <p>
              作业站点 {props.station && <bdi>{props.station} · </bdi>}
              <bdi>{task.stationId}</bdi>
            </p>
            <strong>{task.title}</strong>
            <code>#{task.id}</code>
            <div class="schedule">
              <span>工单第 {task.version} 版</span>
              <span>派发 {dispatchDate(task)}</span>
              <PlanDates task={task} />
            </div>
            <OriginalItemsNotice task={task} compact />
            <ExecutionFields items={items} value={execution} />
            {items.length > 0 && (
              <AnswerSummary items={items} answers={submissionAnswers(items, answers)} photoItems={photoItems} />
            )}
            <h3>{items.length ? '巡检总结' : '巡检结果'}</h3>
            <p>{note.trim()}</p>
            <h3>本次照片 · {photos.length} 张</h3>
            {photos.length > 0 && <PhotoOrder photos={photos} previous={task.photos ?? []} />}
          </div>
          <div class="actions">
            <button type="button" class="outline" onClick={() => setConfirming(false)}>
              返回修改
            </button>
            <button
              type="button"
              class="primary"
              onClick={() => {
                setConfirming(false)
                onSubmit({ ...report, photoItems })
              }}
            >
              确认提交
            </button>
          </div>
        </dialog>
      )}
    </article>
  )
}
