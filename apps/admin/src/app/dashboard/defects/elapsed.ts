import type { Defect } from "./defects";

type Observation = Pick<
  Defect,
  "discoveredAt" | "reportedAt" | "status" | "recoveredAt" | "recoverySeconds" | "archivedAt" | "withdrawal"
>;

const east = 8 * 3_600_000;

// 保留小于一毫秒的尾数。浏览器会把部分无效日期顺延，也可能舍去旧记录的微秒。
function parseTime(value?: string | null) {
  if (typeof value !== "string") return null;
  const match =
    /^(\d{4}-\d\d-\d\d)[T ]((?:[01]\d|2[0-3]):[0-5]\d)(?::([0-5]\d)(?:\.(\d{1,6}))?)?(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(
      value,
    );
  if (!match) return null;
  const [, date, minute, second = "00", fraction = "", zone] = match;
  const digits = fraction.padEnd(6, "0");
  const ms = Date.parse(`${date}T${minute}:${second}.${digits.slice(0, 3)}${zone}`);
  if (
    !Number.isFinite(ms) ||
    date.startsWith("0000") ||
    new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date
  )
    return null;
  const year = new Date(ms + east).getUTCFullYear();
  return year >= 1 && year <= 9999 ? { ms, tail: Number(digits.slice(3)) } : null;
}

export function instant(value?: string | null) {
  return parseTime(value)?.ms ?? null;
}

export function localTimeText(value?: string | null) {
  const ms = instant(value);
  return ms === null ? null : new Date(ms + east).toISOString().slice(0, 19).replace("T", " ");
}

// 表单、回执的恢复时间仅允许整秒。发现时刻有小数时，向上取整得到最早可填的恢复时间。
export function firstRecovery(value?: string | null) {
  const start = parseTime(value);
  if (!start) return null;
  return Math.ceil((start.ms + Number(start.tail > 0)) / 1000) * 1000;
}

// 待消缺、退回工单不沿用其他轮次的恢复记录。
export function recordedRecoverySeconds(item: Observation) {
  if (item.status !== "submitted" && item.status !== "archived") return null;
  return recoveryIntervalSeconds(item);
}

// 与服务端一样先按整秒计，保留微秒尾差造成的借位。
export function recoveryIntervalSeconds(item: Pick<Observation, "discoveredAt" | "recoveredAt">) {
  const start = parseTime(item.discoveredAt);
  const end = parseTime(item.recoveredAt);
  if (!start || !end) return null;
  const seconds = Math.floor((end.ms - start.ms - Number(end.tail < start.tail)) / 1000);
  return seconds >= 0 ? seconds : null;
}

export function hoursText(seconds: number | null) {
  return seconds === null ? "—" : (Math.round(seconds / 360) / 10).toFixed(1);
}

export function runningPeriod(item: Observation) {
  // 退回后早先提交的恢复时刻只属于当次历史。待审或已归档但未填恢复时刻也不推定还在故障。
  if (
    item.withdrawal ||
    (item.status !== "reported" && item.status !== "returned") ||
    item.recoveredAt != null ||
    item.recoverySeconds != null ||
    item.archivedAt != null
  )
    return null;
  const start = parseTime(item.discoveredAt);
  const reported = parseTime(item.reportedAt);
  if (!start || !reported || start.ms > reported.ms || (start.ms === reported.ms && start.tail > reported.tail))
    return null;
  return { start: start.ms + Number(start.tail > 0), reported: reported.ms + Number(reported.tail > 0) };
}

export function secondsSinceDiscovery(period: { start: number; reported: number }, now: number) {
  return Number.isFinite(now) && now >= period.reported ? Math.floor((now - period.start) / 1000) : null;
}
