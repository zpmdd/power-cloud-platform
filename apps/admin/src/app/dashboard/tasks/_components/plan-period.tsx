type PlanDates = { plannedDate?: string; plannedEndDate?: string };

export function startYear(task: PlanDates) {
  return task.plannedDate?.slice(0, 4) ?? "";
}

function endDate(task: PlanDates) {
  return task.plannedEndDate ?? task.plannedDate;
}

export function samePeriod(before: PlanDates, after: PlanDates) {
  return before.plannedDate === after.plannedDate && endDate(before) === endDate(after);
}

export function overlapsPeriod(task: PlanDates, from: string, to: string) {
  if (!from && !to) return true;
  const start = task.plannedDate;
  const end = endDate(task);
  return !!start && !!end && (!from || end >= from) && (!to || start <= to);
}

export function PlanPeriod({ task }: { task: PlanDates }) {
  const start = task.plannedDate;
  const end = endDate(task);
  if (!start) return <span>计划期 未记录</span>;
  return (
    <span className="tabular-nums">
      计划期{" "}
      <time className="whitespace-nowrap" dateTime={start}>
        {start}
      </time>
      {end && end !== start && (
        <>
          {" "}
          至{" "}
          <time className="whitespace-nowrap" dateTime={end}>
            {end}
          </time>
        </>
      )}
    </span>
  );
}
