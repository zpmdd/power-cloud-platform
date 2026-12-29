import { useSyncExternalStore } from "react";

import { type Defect, elapsedText } from "./defects";
import { hoursText, recordedRecoverySeconds, runningPeriod, secondsSinceDiscovery } from "./elapsed";

// 一页工单共用一个时钟，切回标签页时按实际时刻重算，不用定时器次数累加。
const listeners = new Set<() => void>();
let clock: number | undefined;
let now: number | null = null;
function tick() {
  now = Date.now();
  for (const update of listeners) update();
}
function visibility() {
  window.clearInterval(clock);
  clock = undefined;
  if (listeners.size && !document.hidden) {
    tick();
    clock = window.setInterval(tick, 1000);
  }
}
function subscribe(update: () => void) {
  listeners.add(update);
  if (listeners.size === 1) {
    document.addEventListener("visibilitychange", visibility);
    visibility();
  }
  return () => {
    listeners.delete(update);
    if (!listeners.size) {
      document.removeEventListener("visibilitychange", visibility);
      window.clearInterval(clock);
      now = null;
      clock = undefined;
    }
  };
}
const readClock = () => now;
const initialClock = () => null;

function Estimate({ period, compact }: { period: { start: number; reported: number }; compact?: boolean }) {
  const current = useSyncExternalStore(subscribe, readClock, initialClock);
  if (current === null) return null;
  const seconds = secondsSinceDiscovery(period, current);
  if (compact) return seconds === null ? null : <EstimatedHours seconds={seconds} />;
  return (
    <span role="timer" aria-live="off" className="text-(--series-primary) tabular-nums">
      发现至当前（本机估算） {seconds === null ? "请核对本机时间" : elapsedText(seconds)}
    </span>
  );
}

export function EstimatedHours({ seconds }: { seconds: number }) {
  return (
    <span
      className="text-muted-foreground mt-1 block text-xs whitespace-nowrap tabular-nums"
      title="发现至当前，不计入故障时长实录"
    >
      本机估算
      <br />约 {hoursText(seconds)} h
    </span>
  );
}

export function FaultHours({ item }: { item: Defect }) {
  const seconds = recordedRecoverySeconds(item);
  return (
    <span title="发现至本次记录恢复的实录，起止时刻不全显示“—”" className="tabular-nums">
      {hoursText(seconds)}
    </span>
  );
}

export function FaultHoursCell({ item }: { item: Defect }) {
  const period = runningPeriod(item);
  return (
    <td className="text-center whitespace-nowrap tabular-nums">
      <FaultHours item={item} />
      {period && <Estimate period={period} compact />}
    </td>
  );
}

export function FaultHoursNote() {
  return (
    <details className="text-muted-foreground border-t px-4 py-2 text-[length:var(--work-note)]">
      <summary className="w-fit cursor-pointer font-medium">故障时长口径</summary>
      <p className="mt-2">发现至记录恢复，起止不全显示“—”。同列下方的本机估算计至当前，不计入故障时长实录。</p>
    </details>
  );
}

export function CurrentDuration({ item, detail = false }: { item: Defect; detail?: boolean }) {
  const period = runningPeriod(item);
  if (!period) return null;
  if (!detail) return <Estimate period={period} />;
  return (
    <p className="text-muted-foreground flex flex-wrap gap-x-2 gap-y-1 text-xs leading-5">
      <Estimate period={period} />
      <span>
        按当前页面的{item.status === "returned" ? "退回" : "待消缺"}状态计时，刷新后核对最新进度。估算值不计入恢复统计。
      </span>
    </p>
  );
}
