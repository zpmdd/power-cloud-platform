import { number, signed } from "@/lib/power";

export type Summary = {
  planKwh: number;
  actualKwh: number;
  dayCount: number;
  hasPlan: boolean;
  hasData: boolean;
  deviationKwh: number | null;
  completionRate: number | null;
};

export type MonthlyReport = Summary & { stationId: string; month: string };
export type MonthRow = Summary & { month: string; cumulative: Summary };
export type AnnualReport = { stationId: string; year: string; months: MonthRow[]; total: Summary };

export type Quantities = { planKwh: number | null; actualKwh: number | null };

// 上下网读数允许精确到 0.1 kWh。按十分之一度累加，保留原来的发电与计划整数口径。
export function isGridAmount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value * 10);
}

export function validComparison(row: Pick<Summary, "deviationKwh" | "completionRate">, grid = false) {
  return (
    (row.deviationKwh === null || (grid ? isGridAmount(row.deviationKwh) : Number.isSafeInteger(row.deviationKwh))) &&
    (row.completionRate === null || (Number.isFinite(row.completionRate) && row.completionRate >= 0))
  );
}

export function validGeneration(row: Summary | null, days: number) {
  return (
    typeof row?.hasPlan === "boolean" &&
    typeof row.hasData === "boolean" &&
    Number.isSafeInteger(row.planKwh) &&
    row.planKwh >= 0 &&
    Number.isSafeInteger(row.actualKwh) &&
    row.actualKwh >= 0 &&
    Number.isInteger(row.dayCount) &&
    row.dayCount <= days &&
    (row.hasData ? row.dayCount > 0 : row.dayCount === 0) &&
    validComparison(row)
  );
}

export function matchesAnnual(report: AnnualReport | null, stationId: string, year: string) {
  if (
    report?.stationId !== stationId ||
    report.year !== year ||
    !Array.isArray(report.months) ||
    report.months.length !== 12
  ) {
    return false;
  }
  let elapsed = 0;
  for (const [index, row] of report.months.entries()) {
    const month = `${year}-${String(index + 1).padStart(2, "0")}`;
    const days = daysInMonth(month);
    elapsed += days;
    if (!validGeneration(row, days) || row.month !== month || !validGeneration(row.cumulative, elapsed)) return false;
  }
  return validGeneration(report.total, elapsed);
}

export function generationValues(row: Summary): Quantities {
  return { planKwh: row.hasPlan ? row.planKwh : null, actualKwh: row.hasData ? row.actualKwh : null };
}

export function reportedSum(values: (number | null)[]) {
  const present = values.filter((value) => value !== null);
  return present.length ? present.reduce((sum, value) => sum + value, 0) : null;
}

export function gridKwhSum(values: (number | null)[]) {
  const tenths = reportedSum(values.map((value) => (value === null ? null : value * 10)));
  if (tenths === null) return null;
  if (!Number.isSafeInteger(tenths)) throw new RangeError("电量合计超出可核对的精度");
  return tenths / 10;
}

export function gridRate(actual: number, plan: number) {
  const denominator = BigInt(plan * 10);
  const scaled = BigInt(actual * 10) * BigInt(10000);
  return Number((scaled + denominator / BigInt(2)) / denominator) / 100;
}

// 每一对都是同站、同月、同一指标。数量独立合计，完成率只合计可比项，偏差要求全段配对。
export function aggregate(values: Quantities[]) {
  const planKwh = reportedSum(values.map((row) => row.planKwh));
  const actualKwh = gridKwhSum(values.map((row) => row.actualKwh));
  let planned = 0;
  let actualTenths = 0;
  let comparable = 0;
  let paired = true;
  for (const row of values) {
    if ((row.planKwh === null) !== (row.actualKwh === null)) paired = false;
    if (row.planKwh === null || row.planKwh <= 0 || row.actualKwh === null) continue;
    planned += row.planKwh;
    actualTenths += row.actualKwh * 10;
    comparable++;
  }
  return {
    planKwh,
    actualKwh,
    comparable,
    deviationKwh: paired && actualKwh !== null && planKwh !== null ? (actualKwh * 10 - planKwh * 10) / 10 : null,
    completionRate: planned ? gridRate(actualTenths / 10, planned) : null,
  };
}

// 兼容旧年报的完成率口径。数量、天数仍取服务端，累计和全年按逐月原值重算两个比较项。
export function comparableAnnual(report: AnnualReport): AnnualReport {
  const seen: Quantities[] = [];
  const months = report.months.map((row) => {
    seen.push(generationValues(row));
    const { completionRate, deviationKwh } = aggregate(seen);
    return { ...row, cumulative: { ...row.cumulative, completionRate, deviationKwh } };
  });
  const { completionRate, deviationKwh } = aggregate(seen);
  return { ...report, months, total: { ...report.total, completionRate, deviationKwh } };
}

export function daysInMonth(month: string) {
  const [year, index] = month.split("-").map(Number);
  return new Date(Date.UTC(year, index, 0)).getUTCDate();
}

// 缺报的电量字段也会返回 0，必须以各自的存在标记为准。
export function figures(row: Summary) {
  return {
    plan: row.hasPlan ? number(row.planKwh) : "—",
    actual: row.hasData ? number(row.actualKwh) : "—",
    deviation: row.deviationKwh === null ? "—" : signed(row.deviationKwh),
    rate: row.completionRate === null ? "—" : `${row.completionRate.toFixed(2)}%`,
  };
}

export function deviationGroup(row: Summary) {
  if (row.deviationKwh === null) return "不可比";
  if (row.deviationKwh === 0) return "持平";
  return row.deviationKwh > 0 ? "超出计划" : "低于计划";
}

export function monthStatus(row: Summary) {
  if (!row.hasPlan && !row.hasData) return "暂无数据";
  if (!row.hasPlan) return "无计划";
  if (!row.hasData) return "无日报";
  return deviationGroup(row);
}

// 直接导出页面已取得的月报，保留空值和数值 0 的区别。
export function monthlyCsv(row: MonthlyReport) {
  const headers = "电站（虚构样例）,月份,计划电量(kWh),实际电量(kWh),偏差(kWh),完成率(%),日报天数,状态";
  const line = [
    row.stationId,
    row.month,
    row.hasPlan ? row.planKwh : "",
    row.hasData ? row.actualKwh : "",
    row.deviationKwh ?? "",
    row.completionRate?.toFixed(2) ?? "",
    row.dayCount,
    monthStatus(row),
  ].join(",");
  return `data:text/csv;charset=utf-8,${encodeURIComponent(`\uFEFF${headers}\r\n${line}\r\n`)}`;
}
