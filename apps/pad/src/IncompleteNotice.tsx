import { AlertTriangle } from 'lucide-preact'
import { actions, type Board, stamp } from './tasks'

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
                  {issue.history?.map((event, index) => (
                    <p key={index}>
                      <time dateTime={event.at}>{stamp(event.at)}</time> · {actions[event.action]}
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
