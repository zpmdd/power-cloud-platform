import type { Station } from "@/lib/power";

import { type Assessment, statuses, yuan } from "./assessments";

export const groupStatuses = { ...statuses, mixed: "待处理 / 已确认" };
export const assessmentHeaders = [
  "考核月份",
  "电站名称",
  "考核单位",
  "奖励考核值",
  "奖励考核金额（元）",
  "惩罚考核值",
  "惩罚考核金额（元）",
  "考核总金额（元）",
  "考核状态",
];

export function assessmentGroups(site: Station, records: Assessment[]) {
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
    const key = JSON.stringify([site.id, row.month, row.unit]);
    const items = groups.get(key) ?? [];
    items.push(row);
    groups.set(key, items);
  }
  return Array.from(groups, ([key, items]) => {
    const first = items[0];
    const status = items.every((row) => row.status === first.status) ? first.status : ("mixed" as const);
    const sums: Partial<Record<Assessment["kind"], { value: number; fen: number }>> = {};
    for (const item of items) {
      const sum = sums[item.kind] ?? { value: 0, fen: 0 };
      sum.value += item.value;
      sum.fen += item.amountFen;
      sums[item.kind] = sum;
      if (!Number.isSafeInteger(sum.value) || !Number.isSafeInteger(sum.fen))
        throw new Error("考核分项超出可精确展示范围。");
    }
    return { key, site, month: first.month, unit: first.unit, items, status, ...sums };
  });
}

export type Group = ReturnType<typeof assessmentGroups>[number];

export function assessmentCells(row: Group, label: string) {
  const { reward, penalty } = row;
  // 来源只提供各项金额，不从奖惩方向推断结算额。
  return [
    row.month,
    label,
    row.unit,
    reward?.value ?? null,
    reward ? yuan(reward.fen) : null,
    penalty?.value ?? null,
    penalty ? yuan(penalty.fen) : null,
    null,
    groupStatuses[row.status],
  ];
}
