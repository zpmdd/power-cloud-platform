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
