import { AlertTriangle, ClipboardList } from 'lucide-preact'
import { type Board, historyLabel, stamp, type Task } from './tasks'

export function OriginalItemsNotice({ task, compact }: { task: Task; compact?: boolean }) {
  if (task.itemsUnverified !== true || !task.inspectionItems?.length || task.itemsIncomplete) return null
  const label = (
    <span class="original-items">
      <ClipboardList size={17} aria-hidden="true" />
      请核对原派单项目
    </span>
  )
  if (compact) return label
  return (
    <aside class="original-note">
      {label}
      <p>派单依据不足，无法确认巡检项目是否齐全。请对照原派单逐项核对。</p>
    </aside>
  )
}

export function IncompleteNotice({ board }: { board: Board }) {
  const { incompleteCount, itemIssues } = board
  const readable = itemIssues.filter(issue => issue.history)
  // 同时缺项目和流转记录的工单只计入总数一次。
  const historyCount = incompleteCount - readable.length
  return (
    <div class="notice">
      <AlertTriangle size={20} />
      <div>
        <p role="alert">
          本次有 {incompleteCount} 张巡检单暂不能处理。
          {itemIssues.length > 0 && `${itemIssues.length} 张巡检单的巡检项目不完整。`}
          {historyCount > 0 && `${historyCount} 张巡检单的流转记录不完整。`}
          请核实后刷新。
        </p>
        {readable.length > 0 && (
          <details class="incomplete-history">
            <summary>查看项目缺失单据的流转记录（{readable.length} 张）</summary>
            <div>
              {readable.map(issue => (
                <section key={issue.id}>
                  <strong>
                    {issue.title} · #{issue.id}
                  </strong>
                  {issue.history?.map((event, index, history) => (
                    <p key={index}>
                      <time dateTime={event.at}>{stamp(event.at)}</time> · {historyLabel(history, index)}
                      {event.note && ` · ${event.note}`}
                    </p>
                  ))}
                </section>
              ))}
            </div>
          </details>
        )}
      </div>
    </div>
  )
}
