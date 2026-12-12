import { dispatchDate, type Task } from './tasks'

export function PlanDates({ task, compact }: { task: Task; compact?: boolean }) {
  const { plannedDate: start, plannedEndDate: end } = task
  if (!start) {
    if (!compact) return <span>计划日期未记录</span>
    const issued = dispatchDate(task)
    return <time dateTime={issued}>派发 {issued}</time>
  }
  return (
    <>
      <time dateTime={start}>
        {compact ? '计划' : '计划日期'} {start}
      </time>
      {end && end !== start && <time dateTime={end}>至 {end}</time>}
    </>
  )
}
