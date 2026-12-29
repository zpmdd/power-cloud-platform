export type DispatchCounts = {
  taskCount: number;
  issuedCount?: number | null;
  effectiveCount?: number | null;
  withdrawnCount?: number | null;
  unverifiedCount?: number;
  executedCount?: number;
};

type ListCounts = DispatchCounts | { legacy: true; effectiveCount: number };

const count = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;

// 清单只列累计派发和需要核对的例外，详情保留分项。旧版有效数不能代替派发数。
export function dispatchSummary(row: ListCounts): {
  issued: number | "未提供" | "待核";
  note?: string;
  detail?: string;
  breakdown: string;
} {
  if ("legacy" in row)
    return { issued: "未提供", note: `有效清单 ${row.effectiveCount} 单`, breakdown: "累计派发、撤派及待核未提供" };
  const { issuedCount, effectiveCount, withdrawnCount, unverifiedCount, taskCount, executedCount } = row;
  const issued = count(taskCount) ? taskCount : "未提供";
  if (count(unverifiedCount) && unverifiedCount > 0) {
    return {
      issued: "待核",
      note: `历史留存 ${taskCount} 单 · 待核 ${unverifiedCount} 单`,
      breakdown: `待核 ${unverifiedCount} 单 · 累计派发、仍有效及已核撤派暂无法确认`,
    };
  }
  // 服务在没有撤派时也省略分列，缺字段时无法与旧版区分。
  if (
    issuedCount === undefined &&
    effectiveCount === undefined &&
    withdrawnCount === undefined &&
    unverifiedCount === undefined
  )
    return { issued, breakdown: "有效、撤派及待核未分列" };
  if (
    !count(issuedCount) ||
    !count(effectiveCount) ||
    !count(withdrawnCount) ||
    issuedCount !== taskCount ||
    issuedCount !== effectiveCount + withdrawnCount ||
    (executedCount !== undefined && (!count(executedCount) || executedCount > effectiveCount)) ||
    (unverifiedCount !== undefined && unverifiedCount !== 0)
  )
    return { issued, note: "派发分列未能核对", breakdown: "派发分列未能核对" };
  const detail = `仍有效 ${effectiveCount} 单 · 已核撤派 ${withdrawnCount} 单 · 待核 0 单`;
  return { issued, detail, breakdown: detail };
}

export function dispatchBreakdown(row: DispatchCounts) {
  return dispatchSummary(row).breakdown;
}

export function dispatchLabel(row: ListCounts) {
  const { note, breakdown } = dispatchSummary(row);
  if ("legacy" in row) return `${note} · ${breakdown}`;
  const label = row.unverifiedCount ? "历史留存" : "累计派发";
  return `${label} ${row.taskCount} 单 · ${breakdown}`;
}
