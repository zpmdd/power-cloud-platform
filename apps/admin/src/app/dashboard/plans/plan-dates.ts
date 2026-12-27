import type { Task } from "@/lib/power";

export type PlannedTask = Task & { plannedEndDate?: string };

export function assignmentFields(year: string, occurrence: string) {
  const fields: Pick<Task, "workYear" | "occurrence"> = {};
  if (year) {
    if (!/^[1-9][0-9]{3}$/.test(year)) return { issue: "请填写四位年度。" };
    fields.workYear = year;
  }
  if (occurrence) {
    const value = Number(occurrence);
    if (!/^\d+$/.test(occurrence) || !Number.isSafeInteger(value) || value < 1) {
      return { issue: "第几次须填写正整数，最大为 9007199254740991。" };
    }
    fields.occurrence = value;
  }
  return { fields, issue: null };
}

function validDay(day: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const date = new Date(day);
  return date.getUTCFullYear() > 0 && date.toISOString().slice(0, 10) === day;
}

export function dateProblem(start: string, end: string) {
  if (!start && end) return "填写计划结束日期时，请同时选择开始日期。";
  if (start && !validDay(start)) return "请选择有效的计划开始日期。";
  if (end && !validDay(end)) return "请选择有效的计划结束日期。";
  if (end && end < start) return "计划结束日期不能早于开始日期。";
  return null;
}

export function periodLabel(start?: string, end?: string) {
  if (!start) return "未记录";
  return end && end !== start ? `${start} 至 ${end}` : start;
}

// 单日任务和旧回执只有开始日。跨日回执必须确认两个端点。
export function matchesPeriod(task: PlannedTask, start: string, end: string) {
  return task.plannedDate === start && (task.plannedEndDate ?? task.plannedDate) === (end || start);
}
