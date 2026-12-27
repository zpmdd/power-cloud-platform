import { useSyncExternalStore } from "react";

import { type Defect, elapsedText } from "./defects";
import { runningPeriod, secondsSinceDiscovery } from "./elapsed";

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

function hours(seconds?: number | null) {
  return seconds != null && Number.isSafeInteger(seconds) && seconds >= 0 ? (seconds / 3600).toFixed(1) : "—";
}

function Estimate({ period, compact }: { period: { start: number; reported: number }; compact?: boolean }) {
  const current = useSyncExternalStore(subscribe, readClock, initialClock);
  if (current === null) return null;
  const seconds = secondsSinceDiscovery(period, current);
  if (compact)
    return <span title="发现至当前（本机估算）">{seconds === null ? "请核对本机时间" : `约 ${hours(seconds)}`}</span>;
  return (
    <span role="timer" aria-live="off" className="text-(--series-primary) tabular-nums">
      发现至当前（本机估算） {seconds === null ? "请核对本机时间" : elapsedText(seconds)}
    </span>
  );
}

export function FaultHours({ item }: { item: Defect }) {
  const period = runningPeriod(item);
  return period ? (
    <Estimate period={period} compact />
  ) : (
    <span title="发现至记录恢复">{hours(item.recoverySeconds)}</span>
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
