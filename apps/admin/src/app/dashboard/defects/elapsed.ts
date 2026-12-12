import type { Defect } from "./defects";

type Observation = Pick<
  Defect,
  "discoveredAt" | "reportedAt" | "status" | "recoveredAt" | "recoverySeconds" | "archivedAt"
>;

// 与报表口径一致，旧记录必须显式携带时区。浏览器会把部分不存在的日期顺延到下月。
export function instant(value?: string | null) {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d\d-\d\d[T ](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,6})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(
      value,
    )
  )
    return null;
  const date = value.slice(0, 10);
  const ms = Date.parse(value.replace(" ", "T"));
  if (
    !Number.isFinite(ms) ||
    date.startsWith("0000") ||
    new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date
  )
    return null;
  return ms;
}

export function runningPeriod(item: Observation) {
  // 退回后早先提交的恢复时刻只属于当次历史。待审或已归档但未填恢复时刻也不推定还在故障。
  if (
    (item.status !== "reported" && item.status !== "returned") ||
    item.recoveredAt != null ||
    item.recoverySeconds != null ||
    item.archivedAt != null
  )
    return null;
  const start = instant(item.discoveredAt);
  const reported = instant(item.reportedAt);
  return start !== null && reported !== null && start <= reported ? { start, reported } : null;
}

export function secondsSinceDiscovery(period: { start: number; reported: number }, now: number) {
  return Number.isFinite(now) && now >= period.reported ? Math.floor((now - period.start) / 1000) : null;
}
