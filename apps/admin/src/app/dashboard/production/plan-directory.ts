import { currentPlan } from "../plans/plan-data";
import type { Configuration, Reference } from "../standards/shared";
import type { Plan, PlanFilters } from "./production";

export const planTypes = { production: "生产任务", inspection: "巡检任务" };
export type DirectoryFilters = PlanFilters & {
  planType?: string;
  planId?: string;
  // 仅用于清单重读后按原号回看，不参与筛选和现行任务选择。
  lastRetired?: { planId: string; taskId: string; version: number };
};
export type DirectoryRow =
  | { key: string; type: "production"; plan: Plan }
  | { key: string; type: "inspection"; plan: Configuration };
export type InspectionListing = { stationId: string; items: (Configuration | null)[] };

// 只有尚未手选时才沿用保存后的定位，显式选择“全部”也算手选。
export function workPlanId(plans: Plan[], initialId: string, filters: DirectoryFilters) {
  return filters.planId ?? (plans.some((plan) => plan.id === initialId) ? initialId : "");
}

// 巡检目录中的零版仅登记了名称，不能当作已保存的方案。
export function inspectionPlans(data: InspectionListing | undefined, stationId: string) {
  if (data?.stationId !== stationId || !Array.isArray(data.items)) return;
  const plans: Configuration[] = [];
  const ids = new Set<string>();
  for (const plan of data.items) {
    if (
      plan?.stationId !== stationId ||
      typeof plan.id !== "string" ||
      !plan.id.trim() ||
      ids.has(plan.id) ||
      typeof plan.name !== "string" ||
      !plan.name.trim() ||
      !Number.isSafeInteger(plan.version) ||
      plan.version < 0 ||
      typeof plan.enabled !== "boolean" ||
      typeof plan.workPlan !== "string" ||
      (plan.description !== undefined && typeof plan.description !== "string") ||
      typeof plan.cycle !== "string" ||
      !Array.isArray(plan.bindings) ||
      !plan.bindings.every(
        (ref: Reference | null) =>
          typeof ref?.id === "string" && ref.id.trim() && Number.isSafeInteger(ref.version) && ref.version > 0,
      )
    )
      return;
    ids.add(plan.id);
    if (plan.version > 0 && currentPlan(plan)) plans.push(plan);
  }
  return plans;
}

export function directoryRows(
  production: Plan[],
  inspections: Configuration[],
  { query, planType }: Pick<DirectoryFilters, "query" | "planType">,
) {
  const name = query.trim();
  const rows: DirectoryRow[] = [];
  if (!planType || planType === "inspection") {
    for (const plan of inspections) {
      if (plan.name.includes(name)) rows.push({ key: `inspection:${plan.id}`, type: "inspection", plan });
    }
  }
  if (!planType || planType === "production") {
    for (const plan of production) {
      if (plan.name.includes(name)) rows.push({ key: `production:${plan.id}`, type: "production", plan });
    }
  }
  return rows;
}

// 目录勾选可跨页保留。移出只接受本页唯一勾选的巡检原件，不用同号生产方案或当前预览代替。
export function selectedInspectionRemoval(checked: string[], page: DirectoryRow[]) {
  if (checked.length !== 1) return;
  const row = page.find((item) => item.key === checked[0]);
  return row?.type === "inspection" ? row.plan : undefined;
}

// 只比对巡检方案配置与有序引用，工单累计数不属于目录版本。
export function inspectionSnapshot(plans: Configuration[]) {
  return JSON.stringify(
    plans.map(({ stationId, id, version, name, enabled, cycle, workPlan, description, bindings }) => [
      stationId,
      id,
      version,
      name,
      enabled,
      cycle,
      workPlan,
      description ?? "",
      bindings.map((ref) => [ref.id, ref.version]),
    ]),
  );
}

function cell(value: string | number) {
  const text = String(value).replaceAll("\0", "");
  const prefix = /^[=+@-]/.test(text.normalize("NFKC").trimStart()) ? "'" : "";
  return `"${prefix}${text.replaceAll('"', '""')}"`;
}

export function dispatchStatus(plan: Plan, available: boolean) {
  if (plan.enabled === false) return "已停止新派";
  return available ? "可新派" : "不在可新派范围";
}

export function directoryCsv(rows: DirectoryRow[], availablePlanIds?: string[]) {
  const available = availablePlanIds && new Set(availablePlanIds);
  const header = [
    "电站编号",
    "方案编号",
    "计划名称",
    "计划类型",
    "方案版本",
    "执行周期",
    "计划描述",
    "任务标题",
    "类别",
    "执行月份",
    "执行项数",
    "巡检工作计划",
    "巡检状态",
    "引用标准数",
    "生产派用状态",
  ];
  const lines = rows.map(({ plan, type }) => {
    const base = [plan.stationId, plan.id, plan.name, planTypes[type], plan.version ?? "", plan.cycle];
    if (type === "production")
      return [
        ...base,
        plan.description ?? "",
        plan.title,
        plan.category,
        plan.months.join("、"),
        plan.items.length,
        "",
        "",
        "",
        dispatchStatus(plan, available?.has(plan.id) ?? true),
      ];
    return [
      ...base,
      plan.description ?? "",
      "",
      "",
      "",
      "",
      plan.workPlan,
      plan.enabled ? "启用" : "停用",
      plan.bindings.length,
      "",
    ];
  });
  return `\uFEFF${[header, ...lines].map((line) => line.map(cell).join(",")).join("\r\n")}\r\n`;
}
