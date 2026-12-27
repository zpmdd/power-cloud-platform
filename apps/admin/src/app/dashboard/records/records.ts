import { stationPath } from "@/lib/api";
import type { InspectionReading } from "@/lib/power";

import {
  type Defect,
  type OrderDetail as DefectDetail,
  statuses as defectStatuses,
  detailPath,
} from "../defects/defects";
import { localTimeText } from "../defects/elapsed";
import { type Inspection, type InspectionList, inspectionTime, validInspectionList } from "../inspections/inspection";
import { type ProductionTask, productionStatus, productionStatusNames, taskPath } from "../production/production";
import { overlapsPeriod, startYear } from "../tasks/_components/plan-period";

export const sections = {
  production: {
    label: "年度生产任务",
    date: "计划开始日",
    href: "/dashboard/production",
    link: "生产任务",
    choiceLabel: "生产方案",
    searchLabel: "编号、任务名、类别或生产方案",
  },
  inspections: {
    label: "年度巡检任务",
    date: "派单日",
    href: "/dashboard/tasks",
    link: "巡检任务",
    choiceLabel: "工作计划",
    searchLabel: "编号、任务名或工作计划",
  },
  defects: {
    label: "缺陷记录",
    date: "报缺日",
    href: "/dashboard/defects",
    link: "缺陷与消缺",
    choiceLabel: "设备类型",
    searchLabel: "编号、设备名或缺陷描述",
  },
};
export type Section = keyof typeof sections;
export const names = { ...productionStatusNames, ...defectStatuses };
export type Status = keyof typeof names;
export type Source = ProductionTask[] | InspectionList | Defect[];

export type RecordDetail = ProductionTask | (InspectionReading & Inspection) | DefectDetail;
export type Row = Pick<Inspection, "id" | "version" | "title" | "result"> & {
  section: Section;
  day: string;
  endDate?: string;
  planName?: string;
  category?: string;
  withdrawalReason?: string;
  retainedInspection?: Inspection;
  inspectionPlan?: ReturnType<typeof savedInspectionPlan>;
  defect?: { record: Defect; deviceName?: string; description?: string; deviceType?: string };
  status: Status;
};

function validDay(day: string) {
  if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const date = new Date(day);
  return date.getUTCFullYear() > 0 && date.toISOString().slice(0, 10) === day;
}

// 只用原单保存的字段查找，展示用的占位文字不参与筛选。
export function savedText(value?: string | null) {
  return typeof value === "string" && value.trim() ? value : undefined;
}

// 原名可能与“全部设备类型”等固定选项相同。引号只用于展示。
export function nameChoice(name: string) {
  return `「${name}」`;
}

// 单日任务只保存开始日。旧单缺项不从当前方案或派单日补齐。
function savedPeriod(plannedDate?: string, plannedEndDate?: string) {
  if (!plannedDate && !plannedEndDate) return { label: "未记录" };
  if (!plannedDate || !validDay(plannedDate)) return { label: "日期异常" };
  if (plannedEndDate !== undefined && (!validDay(plannedEndDate) || plannedEndDate < plannedDate)) {
    return { label: "日期异常" };
  }
  const label = plannedEndDate && plannedEndDate !== plannedDate ? `${plannedDate} 至 ${plannedEndDate}` : plannedDate;
  return { plannedDate, plannedEndDate, label };
}

export function savedInspectionPlan(item: Inspection & { plannedEndDate?: string }) {
  return {
    period: savedPeriod(item.plannedDate, item.plannedEndDate),
    workPlan: savedText(item.workPlan) ?? "未记录",
    cycle: savedText(item.cycle) ?? "未记录",
  };
}

export const allPlans = { year: "all", from: "", to: "" };

function rangeError({ from, to }: typeof allPlans) {
  if ((from && !validDay(from)) || (to && !validDay(to))) return "请选择有效的计划查询日期。";
  if (to && from > to) return "计划查询结束日不能早于起始日。";
  return "";
}

export function recordPath(station: string, section: Section, id: string) {
  if (section === "defects") return detailPath(station, id);
  const key = encodeURIComponent(id);
  if (section === "production") return `${taskPath(station)}/${key}`;
  return stationPath(station, `inspections/${key}/history`);
}

function kind(item: ProductionTask | Inspection | Defect): Section {
  if ("reportedAt" in item) return "defects";
  return "startDate" in item ? "production" : "inspections";
}

export function matches(detail: RecordDetail, station: string, section: Section, id: string) {
  return detail.stationId === station && detail.id === id && kind(detail) === section;
}

// 有明确偏移的历史单按东八区报缺日归属。缺时区时只保留原单日期，不推算时刻。
export function reportedDay(at: string) {
  const day = savedText(at)?.slice(0, 10);
  if (!day || !validDay(day)) return "";
  return localTimeText(at)?.slice(0, 10) ?? day;
}

// 年度接口已限定派单年。先核对两组清单，避免归年不符被本地筛选显示成空年。
export function annualList(data: Source, station: string, section: Section, year: string, withdrawals = false) {
  if (section === "inspections" && (Array.isArray(data) || !validInspectionList(data, station, year))) return;
  return annualRows(data, station, section, year, withdrawals);
}

// 生产任务按计划开始日，巡检与缺陷按服务端保存的东八区业务日期归属。
export function annualRows(
  data: Source,
  station: string,
  section: Section,
  year: string,
  withdrawals = false,
): Row[] | undefined {
  if (!Array.isArray(data) && (data.stationId !== station || section !== "inspections")) return;
  const rows: Row[] = [];
  const source = Array.isArray(data) ? data : (data[withdrawals ? "withdrawnItems" : "items"] ?? []);
  for (const item of source) {
    if (item.stationId !== station || kind(item) !== section) return;
    const { id, status, version, result } = item;
    const fields = { id, status, version, result, section };
    if ("reportedAt" in item) {
      const deviceName = savedText(item.deviceName);
      const description = savedText(item.description);
      rows.push({
        ...fields,
        day: reportedDay(item.reportedAt),
        title: `${deviceName ?? "设备名未记录"} · ${description ?? "缺陷描述未记录"}`,
        defect: { record: item, deviceName, description, deviceType: savedText(item.deviceType) },
      });
    } else if ("startDate" in item) {
      const state = productionStatus(item);
      if (withdrawals !== (state === "withdrawn")) return;
      rows.push({
        ...fields,
        status: state,
        ...(state === "withdrawn" && { withdrawalReason: item.history.at(-1)?.note }),
        day: item.startDate,
        endDate: item.endDate,
        title: item.title,
        planName: savedText(item.planName),
        category: savedText(item.category),
      });
    } else {
      rows.push({
        ...fields,
        day: inspectionTime(item.assignedAt).slice(0, 10),
        ...(withdrawals && { status: "withdrawn" as const, retainedInspection: item }),
        title: item.title,
        planName: savedText(item.workPlan),
        inspectionPlan: savedInspectionPlan(item),
      });
    }
  }
  return rows.filter((item) => item.day.startsWith(`${year}-`)).sort((a, b) => b.day.localeCompare(a.day));
}

export function summarize(
  items: Row[],
  month: number,
  status: string,
  query: string,
  plan = allPlans,
  planName = "",
  deviceType = "",
) {
  const keyword = query.trim().toLowerCase();
  const idOnly = keyword.startsWith("#");
  const id = idOnly ? keyword.slice(1).trim() : keyword;
  const planError = rangeError(plan);
  const counts = Array<number>(12).fill(0);
  const planYears = new Set<string>();
  const planNames = new Set<string>();
  const deviceTypes = new Set<string>();
  const byStatus: Partial<Record<Status, number>> = {};
  const selected: Row[] = [];
  let archived = 0;
  let inMonth = 0;
  for (const item of items) {
    const index = Number(item.day.slice(5, 7));
    counts[index - 1]++;
    if (item.status === "archived") archived++;
    const period = item.inspectionPlan?.period;
    const year = period && startYear(period);
    if (year) planYears.add(year);
    if (item.planName) planNames.add(item.planName);
    if (item.defect?.deviceType) deviceTypes.add(item.defect.deviceType);
    if (month && month !== index) continue;
    if (planName && item.planName !== planName) continue;
    if (deviceType && item.defect?.deviceType !== deviceType) continue;
    if (planError || (plan.year !== "all" && plan.year !== year)) continue;
    if (period && !overlapsPeriod(period, plan.from, plan.to)) continue;
    if (!item.id.toLowerCase().includes(id)) {
      if (idOnly) continue;
      const fields = item.defect
        ? [item.defect.deviceName, item.defect.description]
        : [item.title, item.planName, item.category];
      if (!fields.some((text) => text?.toLowerCase().includes(keyword))) continue;
    }
    inMonth++;
    byStatus[item.status] = (byStatus[item.status] ?? 0) + 1;
    if (status === "all" || status === item.status) selected.push(item);
  }
  return {
    counts,
    archived,
    inMonth,
    byStatus,
    selected,
    planNames: [...planNames].sort((a, b) => a.localeCompare(b, "zh-CN")),
    deviceTypes: [...deviceTypes].sort((a, b) => a.localeCompare(b, "zh-CN")),
    planYears: [...planYears].sort().reverse(),
    planError,
  };
}
