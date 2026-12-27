import type { Station } from "@/lib/power";

import { type Assessment, progressLabels, statuses, yuan } from "./assessments";
import { originalSum, validOriginal } from "./original";

export const itemStatuses = { ...statuses, mixed: "待处理 / 已确认" };
export const groupStatuses = { ...progressLabels, unregistered: "未登记", ledger: "不适用" };
export const assessmentHeaders = [
  "考核月份",
  "电站名称",
  "考核单位",
  "奖励考核值",
  "奖励考核金额（元）",
  "惩罚考核值",
  "惩罚考核金额（元）",
  "考核总金额（元）",
  "逐笔状态",
];

export const sources = { auto: "原单优先", original: "仅原单", ledger: "整数台账" };
export function assessmentGroups(site: Station, records: Assessment[], source = "auto") {
  const groups = new Map<string, Assessment[]>();
  for (const row of records) {
    if (
      row.stationId !== site.id ||
      !(row.status === "pending" || row.status === "confirmed") ||
      !(row.kind === "reward" || row.kind === "penalty") ||
      !Number.isSafeInteger(row.amountFen) ||
      row.amountFen < 0 ||
      !Number.isSafeInteger(row.value) ||
      row.value < 0 ||
      typeof row.unit !== "string" ||
      !row.unit.trim()
    )
      throw new Error("奖惩明细与当前站点或登记口径不符，请核对后重试。");
    if (source === "original" && !row.original) continue;
    const original = source === "ledger" ? undefined : row.original;
    if (original && !validOriginal(original)) throw new Error("请核对原单考核单位和数值。");
    const key = JSON.stringify([
      site.id,
      row.month,
      original?.unit ?? row.unit,
      original?.reference ?? null,
      original && !original.reference ? row.id : null,
    ]);
    const items = groups.get(key) ?? [];
    items.push(row);
    groups.set(key, items);
  }
  return Array.from(groups, ([key, items]) => {
    const first = items[0];
    const status = items.every((row) => row.status === first.status) ? first.status : ("mixed" as const);
    const original = source === "ledger" ? undefined : first.original;
    const progress = original ? first.groupProgress : undefined;
    if (
      original &&
      ((progress &&
        (!Object.hasOwn(progressLabels, progress.status) ||
          !Number.isSafeInteger(progress.version) ||
          progress.version < 1)) ||
        items.some(
          (row) =>
            row.groupProgress?.id !== progress?.id ||
            row.groupProgress?.version !== progress?.version ||
            row.groupProgress?.status !== progress?.status,
        ))
    )
      throw new Error("原单整组进度不一致，请刷新核对。");
    function summarize(kind: Assessment["kind"]) {
      const part = items.filter((row) => row.kind === kind);
      if (!part.length) return;
      if (original)
        return {
          value: originalSum(part.map((row) => row.original?.value)),
          amount: originalSum(part.map((row) => row.original?.amountYuan)),
        };
      const value = part.reduce((sum, row) => sum + row.value, 0);
      const fen = part.reduce((sum, row) => sum + row.amountFen, 0);
      if (!Number.isSafeInteger(value) || !Number.isSafeInteger(fen)) throw new Error("考核分项超出可精确展示范围。");
      return { value, amount: yuan(fen) };
    }
    const totals = new Set(
      items.flatMap((row) => (original && row.original?.totalYuan ? [row.original.totalYuan] : [])),
    );
    const [total] = totals;
    return {
      key,
      site,
      month: first.month,
      unit: original?.unit ?? first.unit,
      items,
      status,
      progress,
      groupStatus: original ? (progress?.status ?? ("unregistered" as const)) : ("ledger" as const),
      original: !!original,
      reference: original?.reference,
      total: totals.size === 1 ? total : null,
      conflicting: totals.size > 1,
      reward: summarize("reward"),
      penalty: summarize("penalty"),
    };
  });
}

export type Group = ReturnType<typeof assessmentGroups>[number];

export function matchesGroup(row: Group, filters: { status: string; groupStatus: string }) {
  return (
    (filters.status === "all" || filters.status === row.status) &&
    (filters.groupStatus === "all" || filters.groupStatus === row.groupStatus)
  );
}

export function assessmentCells(row: Group, label: string) {
  const { reward, penalty } = row;
  // 总额只取独立登记的原文，绝不累计或从奖惩方向推断。
  return [
    row.month,
    label,
    row.unit,
    reward?.value ?? null,
    reward?.amount ?? null,
    penalty?.value ?? null,
    penalty?.amount ?? null,
    row.total,
    itemStatuses[row.status],
  ];
}
