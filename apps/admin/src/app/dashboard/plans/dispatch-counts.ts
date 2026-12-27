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

// 服务在没有撤派时也省略分列，缺字段时无法与旧版区分。
export function dispatchBreakdown(row: DispatchCounts) {
  const { issuedCount, effectiveCount, withdrawnCount, unverifiedCount, taskCount, executedCount } = row;
  if (count(unverifiedCount) && unverifiedCount > 0) {
    return `待核 ${unverifiedCount} 单 · 累计派发、仍有效及已核撤派暂无法确认`;
  }
  if (
    issuedCount === undefined &&
    effectiveCount === undefined &&
    withdrawnCount === undefined &&
    unverifiedCount === undefined
  )
    return "有效、撤派及待核未分列";
  if (
    !count(issuedCount) ||
    !count(effectiveCount) ||
    !count(withdrawnCount) ||
    issuedCount !== taskCount ||
    issuedCount !== effectiveCount + withdrawnCount ||
    (executedCount !== undefined && (!count(executedCount) || executedCount > effectiveCount)) ||
    (unverifiedCount !== undefined && unverifiedCount !== 0)
  )
    return "派发分列未能核对";
  return `仍有效 ${effectiveCount} 单 · 已核撤派 ${withdrawnCount} 单 · 待核 0 单`;
}

export function dispatchLabel(row: ListCounts) {
  if ("legacy" in row) return `有效清单 ${row.effectiveCount} 单 · 累计派发、撤派及待核未提供`;
  const label = row.unverifiedCount ? "历史留存" : "累计派发";
  return `${label} ${row.taskCount} 单 · ${dispatchBreakdown(row)}`;
}
