import { ApiError } from "@/lib/api";
import type { Station } from "@/lib/power";

import { decimal, type Metric, type PlanRow } from "./metering";

export const planTypes = { generation: "计划发电量", export: "计划上网电量" };
export const monthNames = Array.from({ length: 12 }, (_, i) => `${i + 1}月（万kWh）`);
export const planHeaders = ["电站名称", "年度", "类型", "合计（万kWh）", ...monthNames];
export type PlanKind = keyof typeof planTypes;
export type PlanNote = { version: number; note: string | null };
type PlanAmounts = { metrics: Record<PlanKind, Pick<Metric, "planKwh">> };
type PlanMonth = Pick<PlanRow, "month" | "exportPlanVersion" | "generationPlanVersion"> & PlanAmounts;
export type AnnualPlans = {
  stationId: string;
  year: string;
  months: PlanMonth[];
  total: PlanAmounts;
  planNotes?: Record<PlanKind, PlanNote>;
};
export type PlanCatalog = { stationId: string; years: AnnualPlans[] };
export type PlanLine = {
  annualNote?: PlanNote;
  site: Station;
  kind: PlanKind;
  year: string;
  months: { month: string; kwh: number | null; version: number | null }[];
  total: number | null;
};

function readKwh(row: PlanAmounts | null, kind: PlanKind) {
  return row?.metrics?.[kind]?.planKwh;
}

export function planLines(site: Station, year: string, report: AnnualPlans | null): PlanLine[] {
  if (
    report?.stationId !== site.id ||
    report.year !== year ||
    !Array.isArray(report.months) ||
    report.months.length !== 12 ||
    report.months.some((row, i) => row?.month !== `${year}-${String(i + 1).padStart(2, "0")}`)
  )
    throw new ApiError("计划的电站、年度或月份不符，请刷新。", 409);
  return (["generation", "export"] as const).map((kind) => {
    const months = report.months.map((row) => {
      const kwh = readKwh(row, kind);
      const version = kind === "export" ? row.exportPlanVersion : (row.generationPlanVersion ?? null);
      if (
        kwh === undefined ||
        (kwh !== null && (!Number.isSafeInteger(kwh) || kwh < 0)) ||
        (kind === "generation" &&
          version !== null &&
          (!Number.isSafeInteger(version) || (kwh === null ? version !== 0 : version < 1))) ||
        (kind === "export" &&
          (kwh === null ? version !== null : !Number.isSafeInteger(version) || !version || version < 1))
      )
        throw new ApiError("月计划或版次不完整，请刷新。", 409);
      return { month: row.month, kwh, version };
    });
    const total = months.reduce<number | null>((sum, { kwh }) => (kwh === null ? sum : (sum ?? 0) + kwh), null);
    if (total !== readKwh(report.total, kind)) throw new ApiError("年合计与月计划不一致，请刷新。", 409);
    const annualNote = report.planNotes?.[kind];
    if (
      report.planNotes !== undefined &&
      (!annualNote ||
        !Number.isSafeInteger(annualNote.version) ||
        annualNote.version < 0 ||
        (annualNote.note !== null && (annualNote.version === 0 || typeof annualNote.note !== "string")))
    )
      throw new ApiError("年度备注或版次不完整，请刷新。", 409);
    return { site, kind, year, months, total, annualNote };
  });
}

export function catalogLines(site: Station, catalog: PlanCatalog | null) {
  if (catalog?.stationId !== site.id || !Array.isArray(catalog.years))
    throw new ApiError("计划目录与当前电站不符，请刷新。", 409);
  return catalog.years.flatMap((report, index, years) => {
    const year = report?.year;
    if (typeof year !== "string" || !/^[1-9]\d{3}$/.test(year) || (index > 0 && year >= years[index - 1].year))
      throw new ApiError("计划年度或顺序不符，请刷新。", 409);
    if (!report.planNotes) throw new ApiError("未取得年度备注，请刷新。", 409);
    const lines = planLines(site, year, report);
    if (lines.every((line) => line.total === null)) throw new ApiError("计划年度缺少月计划，请刷新。", 409);
    return lines;
  });
}

export function planTable(reports: PlanLine[][], { year, kind }: { year: string; kind: string }) {
  const matching = reports
    .flat()
    .filter((line) => (!year || line.year === year) && (kind === "all" || line.kind === kind));
  const rows = matching.filter((line) => line.total !== null).sort((a, b) => b.year.localeCompare(a.year));
  const incomplete = year ? matching.filter((line) => line.months.some((month) => month.kwh === null)) : [];
  return { rows, incomplete };
}

export function planCells(line: PlanLine, label: string) {
  return [
    label,
    line.year,
    planTypes[line.kind],
    decimal(line.total, "万 kWh"),
    ...line.months.map((m) => decimal(m.kwh, "万 kWh")),
  ];
}

export function planExport(lines: PlanLine[], label: (site: Station) => string) {
  return {
    headers: [...planHeaders, "备注"],
    rows: lines.map((line) => [...planCells(line, label(line.site)), line.annualNote?.note ?? ""]),
  };
}
