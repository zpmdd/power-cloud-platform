import { ApiError, isSnapshot, jsonRequest, requireCurrentActor, stationPath } from "@/lib/api";
import type { Role } from "@/lib/power";

import { flag } from "../metering/metering";
import {
  isReportTime,
  type Reconciliation,
  type ReconciliationDay,
  readGridReconciliation,
} from "./grid-reconciliation";
import type { GridReport } from "./grid-report";
import { csvCell } from "./owner-data";

type Reading = { data: Reconciliation; asOf?: string; snapshot?: string };

export type DailyExport = {
  role: Role;
  actorId: string | null | undefined;
  stationId: string;
  month: string;
  query: string;
  grid: GridReport;
  reading: Reading;
};

export function canExportDays({ stationId, grid, reading }: DailyExport) {
  return (
    typeof stationId === "string" &&
    /^[A-Za-z0-9][A-Za-z0-9_-]{0,15}$/.test(stationId) &&
    stationId === grid.stationId &&
    isSnapshot(grid.snapshot) &&
    isSnapshot(reading.snapshot) &&
    isReportTime(reading.asOf) &&
    !reading.data.issues.length &&
    reading.data.ticketCount !== undefined &&
    reading.data.sources[0] === grid.snapshot
  );
}

function lossStatus(day: ReconciliationDay) {
  if (!day.tickets?.length) return "无工单";
  if (day.known < day.tickets.length) return day.fault === null ? "日报未报且工单未填全" : "工单未填全";
  if (day.delta === null) return "日报未报";
  return day.delta === 0 ? "相符" : "有差额";
}

const columns = [
  "电站编号（虚构样例）",
  "日期（东八区）",
  "发电量（kWh）",
  "发电日报版本",
  "上网电量（kWh）",
  "计量日报版本",
  "限电标记",
  "限电量（kWh）",
  "日报故障损失（kWh）",
  "报缺工单数",
  "损失已填单数",
  "已填工单损失合计（kWh）",
  "日报减工单（kWh）",
  "损失核对",
  "核对截至时间（东八区）",
  "核对快照",
];

// 整月逐日核对保留原始 kWh（上网可含一位小数），缺报留空。只导出表内字段。
export function dayRows(data: Reconciliation) {
  return data.days.map((day) => [
    day.date,
    day.generation,
    day.generationVersion ?? null,
    day.supplied,
    day.meterVersion ?? null,
    day.limited === null ? null : flag(day.limited),
    day.curtailed,
    day.fault,
    day.tickets?.length ?? null,
    day.known,
    day.ticketLoss,
    day.delta,
    lossStatus(day),
  ]);
}

export async function exportGridDays(source: DailyExport, signal: AbortSignal) {
  requireCurrentActor(source, signal);
  const { stationId, month, grid, query, reading } = source;
  const { asOf, snapshot, data } = reading;
  if (!canExportDays(source) || !asOf || !snapshot)
    throw new ApiError("请先重新核对当前电站的当月数据，再导出逐日核对表。", 0);

  const current = await readGridReconciliation(
    stationId,
    month,
    grid,
    query,
    (path) => jsonRequest(source.role, stationPath(stationId, path), signal),
    "export",
  );
  requireCurrentActor(source, signal);
  const rows = dayRows(current.data);
  // 复查时刻会前进。文件保留页面原时刻，同时核对同一来源版本和实际导出列。
  if (
    current.snapshot !== snapshot ||
    data.sources.some((value, i) => value !== current.data.sources[i]) ||
    JSON.stringify(dayRows(data)) !== JSON.stringify(rows)
  ) {
    throw new ApiError("月报、日报或工单已变化，请重新核对后再导出。", 409);
  }
  const lines = [columns, ...rows.map((row) => [stationId, ...row, asOf, snapshot])];
  const csv = lines.map((row) => row.map(csvCell).join(",")).join("\r\n");
  const cutoff = asOf.slice(0, 19).replace("T", "_").replaceAll(":", "-");
  return {
    name: `电力云平台-${stationId}-${month}-逐日核对-截至${cutoff}（东八区）-${snapshot.slice(0, 8)}-虚构.csv`,
    href: `data:text/csv;charset=utf-8,${encodeURIComponent(`\uFEFF${csv}\r\n`)}`,
  };
}
