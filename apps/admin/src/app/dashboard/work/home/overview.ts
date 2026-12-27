import { type Station, statusNames } from "@/lib/power";

import type { Stats } from "../../assets/assets";
import type { Stats as DefectStats } from "../../defects/defects";
import { type DispatchTotals, inspectionScope, type Summary, validCounts } from "../../inspections/inspection";
import type { Metric } from "../../metering/metering";
import { reportedSum } from "../../reports/report";
import type { SiteProfile } from "../../stations/profile";

export const sources = ["风电", "光伏", "储能"] as const;

export type EnergyReading = Pick<Metric, "actualKwh" | "dayCount">;
export type SiteEnergy = {
  stationId: string;
  energyType?: string;
  monthly: EnergyReading;
  annual: EnergyReading;
};

export function generationMix(rows: SiteEnergy[], period: "monthly" | "annual") {
  const readings = rows.map((row) => row[period]);
  const grouped = new Map<(typeof sources)[number] | "其他" | "未分类", (number | null)[]>(
    sources.map((name) => [name, []]),
  );
  grouped.set("其他", []);
  for (const row of rows) {
    const type = row.energyType?.trim();
    const name =
      !type || type === "未提供" || type === "未分类"
        ? "未分类"
        : (sources.find((source) => source === type) ?? "其他");
    const values = grouped.get(name) ?? [];
    values.push(row[period].actualKwh);
    grouped.set(name, values);
  }
  return {
    actualKwh: reportedSum(readings.map((row) => row.actualKwh)),
    dayCount: readings.reduce((sum, row) => sum + row.dayCount, 0),
    reported: readings.filter((row) => row.actualKwh !== null).length,
    sources: Array.from(grouped, ([name, values]) => ({ name, actualKwh: reportedSum(values), count: values.length })),
  };
}

export function capacityMix(sites: Pick<SiteProfile, "capacityMW" | "energyType">[]) {
  const counts = { 风电: 0, 光伏: 0, 储能: 0, 其他: 0 };
  const mw = { 风电: 0, 光伏: 0, 储能: 0 };
  for (const site of sites) {
    const name = site.energyType?.trim();
    if (!name || name === "未提供") return;
    const source = sources.find((item) => item === name);
    if (source) {
      counts[source]++;
      mw[source] += site.capacityMW;
    } else {
      counts.其他++;
    }
  }
  return { counts, mw };
}

export function gigawatts(mw: number) {
  return (mw / 1000).toLocaleString("zh-CN", { maximumFractionDigits: 6 });
}

function count(n: number) {
  return Number.isSafeInteger(n) && n >= 0;
}

export function monthQualification(
  data: Pick<DefectStats, "total" | "monthQualification"> & { byStatus?: { archived: number } },
  month: string,
) {
  const row = data.monthQualification;
  if (!row || row.month !== month) return;
  const { recorded, qualified, completed } = row;
  const archived = data.byStatus?.archived;
  if (archived === undefined || !count(archived) || archived > data.total || !count(completed) || completed > archived)
    return;
  if (!count(recorded) || recorded > completed) return;
  if (recorded ? qualified !== null && count(qualified) && qualified <= recorded : qualified === null) return row;
}

export function equipment(site: Station, data?: Stats) {
  if (
    !data ||
    data.stationId !== site.id ||
    data.capacityMW !== site.capacityMW ||
    (data.stationName !== undefined && data.stationName !== site.name) ||
    !count(data.total) ||
    !data.byType ||
    typeof data.byType !== "object" ||
    Array.isArray(data.byType)
  )
    return;
  const values = Object.values(data.byType);
  if (values.every(count) && values.reduce((sum, n) => sum + n, 0) === data.total) return data;
}

// 光伏组件按档案登记的块数求和，未填的站与实报零分开。
export function moduleSummary(profiles?: Pick<SiteProfile, "pvModuleCount">[]) {
  const counts = (profiles ?? []).flatMap(({ pvModuleCount: n }) =>
    n != null && Number.isSafeInteger(n) && n >= 0 ? [n] : [],
  );
  const sum = reportedSum(counts);
  return { sum: Number.isSafeInteger(sum) ? sum : null, reported: counts.length };
}

// 只合计台账明确返回的分类。设备下的通用部件数不能换算为光伏组件块数。
export function equipmentTotals(rows: Pick<Stats, "total" | "byType">[]) {
  return {
    total: rows.reduce((sum, row) => sum + row.total, 0),
    count: (type: string) => reportedSum(rows.map(({ byType }) => byType[type] ?? null)),
  };
}

type Counts = DispatchTotals & Pick<Summary, "byStatus"> & { inProgressCount: number };
export type Execution = {
  stationId: string;
  year: string;
  startMonth: number;
  endMonth: number;
  taskType: "all";
  groups: {
    taskType: "production" | "inspection";
    dateField: "startDate" | "assignedAt";
    summary: Counts;
    byMonth: (Counts & { month: string })[];
  }[];
};

const tasks = [
  { key: "production", title: "生产任务", field: "startDate", basis: "计划开始日" },
  { key: "inspection", title: "巡检任务", field: "assignedAt", basis: "派单日" },
] as const;

export function taskGroups(data: Execution, id: string, month: string, annual: boolean) {
  if (
    data.stationId !== id ||
    data.year !== month.slice(0, 4) ||
    data.startMonth !== 1 ||
    data.endMonth !== 12 ||
    data.taskType !== "all" ||
    !Array.isArray(data.groups) ||
    data.groups.length !== 2
  )
    return;
  const rows = [];
  for (const { key, title, field, basis } of tasks) {
    const group = data.groups.find((item) => item.taskType === key);
    if (group?.dateField !== field || !Array.isArray(group.byMonth) || group.byMonth.length !== 12) return;
    const selected = group.byMonth[Number(month.slice(5)) - 1];
    if (selected?.month !== month) return;
    const row = annual ? group.summary : selected;
    if (!row?.byStatus || (key === "inspection" && !validCounts(row))) return;
    const {
      total,
      byStatus: { archived, submitted, assigned, returned },
      inProgressCount,
    } = row;
    if (
      ![total, archived, submitted, assigned, returned, inProgressCount].every(count) ||
      assigned + returned !== inProgressCount ||
      archived + submitted + inProgressCount !== total
    )
      return;
    const parts = [
      { label: "已完成", value: archived, color: "var(--done)" },
      { label: "执行中", value: inProgressCount, color: "var(--active)" },
      { label: statusNames.submitted, value: submitted, color: "var(--review)" },
    ].map((item) => ({ ...item, percent: total ? Math.round((item.value * 10000) / total) / 100 : 0 }));
    const details = [
      { label: `已完成 · ${statusNames.archived}`, value: archived },
      { label: `执行中 · ${statusNames.assigned}`, value: assigned },
      { label: `执行中 · ${statusNames.returned}`, value: returned },
      { label: statusNames.submitted, value: submitted },
    ];
    rows.push({ title, basis, total, parts, details, scope: key === "inspection" ? inspectionScope(row) : undefined });
  }
  return rows;
}

// 手填千克系数最多六位小数，保留原始千瓦时参与计算。
export function carbonTrial(kwh: number, factor: string) {
  if (!count(kwh) || !/^\d{1,6}(?:\.\d{1,6})?$/.test(factor)) return;
  const [whole, fraction = ""] = factor.split(".");
  const units = BigInt(whole + fraction.padEnd(6, "0"));
  if (!units) return;
  // 输入量为百万分之一千克，1 万吨 = 10^7 千克。两种单位均直接取原值。
  const product = BigInt(kwh) * units;
  function decimal(places: number) {
    const raw = String(product).padStart(places + 1, "0");
    const wholePart = BigInt(raw.slice(0, -places)).toLocaleString("zh-CN");
    const digits = raw.slice(-places).replace(/0+$/, "").padEnd(3, "0");
    return `${wholePart}.${digits}`;
  }
  return { kg: decimal(6), tenThousandTonnes: decimal(13) };
}
