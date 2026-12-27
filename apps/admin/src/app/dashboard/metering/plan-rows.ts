import type { Station } from "@/lib/power";

import { type Annual, decimal, type PlanRow, type Summary } from "./metering";

export const planTypes = { generation: "计划发电量", export: "计划上网电量" };
export const monthNames = Array.from({ length: 12 }, (_, i) => `${i + 1}月（万kWh）`);
export const planHeaders = ["电站名称", "年度", "类型", "合计（万kWh）", ...monthNames];
export type PlanKind = keyof typeof planTypes;
export type PlanNote = { version: number; note: string | null };
export type AnnualPlans = Annual & { stationId: string; planNotes?: Record<PlanKind, PlanNote> };
export type PlanLine = {
  annualNote?: PlanNote;
  site: Station;
  kind: PlanKind;
  year: string;
  months: { month: string; kwh: number | null; version: number | null }[];
  total: number | null;
};

function readKwh(row: { metrics?: Partial<Summary["metrics"]> } | null, kind: PlanKind) {
  return row?.metrics?.[kind]?.planKwh;
}

export function planLines(site: Station, year: string, report: AnnualPlans | null): PlanLine[] {
  if (
    report?.stationId !== site.id ||
    report.year !== year ||
    !Array.isArray(report.months) ||
    report.months.length !== 12 ||
    report.months.some((row: PlanRow | null, i) => row?.month !== `${year}-${String(i + 1).padStart(2, "0")}`)
  )
    throw new Error("计划的电站、年度或月份不符，请刷新。");
  return (["generation", "export"] as const).map((kind) => {
    const months = report.months.map((row) => {
      const kwh = readKwh(row, kind);
      const version = kind === "export" ? row.exportPlanVersion : null;
      if (
        kwh === undefined ||
        (kwh !== null && (!Number.isSafeInteger(kwh) || kwh < 0)) ||
        (kind === "export" &&
          (kwh === null ? version !== null : !Number.isSafeInteger(version) || !version || version < 1))
      )
        throw new Error("月计划或版次不完整，请刷新。");
      return { month: row.month, kwh, version };
    });
    const total = months.reduce<number | null>((sum, { kwh }) => (kwh === null ? sum : (sum ?? 0) + kwh), null);
    if (total !== readKwh(report.total, kind)) throw new Error("年合计与月计划不一致，请刷新。");
    const annualNote = report.planNotes?.[kind];
    if (
      report.planNotes !== undefined &&
      (!annualNote ||
        !Number.isSafeInteger(annualNote.version) ||
        annualNote.version < 0 ||
        (annualNote.note !== null && (annualNote.version === 0 || typeof annualNote.note !== "string")))
    )
      throw new Error("年度备注或版次不完整，请刷新。");
    return { site, kind, year, months, total, annualNote };
  });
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
