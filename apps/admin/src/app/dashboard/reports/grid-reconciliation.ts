import { ApiError, errorMessage, isSnapshot } from "@/lib/api";

import type { Defect } from "../defects/defects";
import { instant } from "../defects/elapsed";
import type { Monthly, Reading } from "../metering/metering";
import type { GridReport } from "./grid-report";
import { aggregate, daysInMonth, reportedSum } from "./report";

export type GenerationPlan = {
  stationId: string;
  month: string;
  planKwh: number | null;
  planVersion: number;
  missingDates: string[];
};

type Ticket = Pick<Defect, "stationId" | "id" | "version" | "reportedAt" | "lostKwh">;
export type TicketReport = {
  stationId: string;
  items: Ticket[];
  stats: { stationId: string; total: number };
  snapshot?: string;
};

type Value = number | null;
type Source = {
  stationId: string;
  month: string;
  grid: GridReport;
  meter: Monthly | null;
  generation?: GenerationPlan;
  defects?: TicketReport;
};

function requireSource(condition: unknown, message: string): asserts condition {
  if (!condition) throw new ApiError(message, 0);
}

function hasExport(metrics?: Monthly["metrics"]) {
  return !!metrics?.export;
}

function validAmount(value: Value | undefined) {
  return value == null || (Number.isSafeInteger(value) && value >= 0 && value <= 1_000_000_000);
}

function versioned(value: Value | undefined) {
  return value != null && Number.isSafeInteger(value) && value > 0;
}

function difference(left: Value, right: Value) {
  return left === null || right === null ? null : left - right;
}

function ticketsByDate(report: TicketReport | null, stationId: string, month: string) {
  requireSource(
    report?.stationId === stationId &&
      report.stats &&
      report.stats.stationId === stationId &&
      Array.isArray(report.items) &&
      report.stats.total === report.items.length,
    "缺陷清单的电站或笔数不符，工单损失未核。",
  );
  const ids = new Set<string>();
  const byDate = new Map<string, Ticket[]>();
  for (const ticket of report.items) {
    requireSource(ticket, "缺陷清单存在空记录，请重新核对。");
    const time = instant(ticket.reportedAt);
    requireSource(
      ticket.stationId === stationId &&
        typeof ticket.id === "string" &&
        ticket.id &&
        !ids.has(ticket.id) &&
        time !== null &&
        validAmount(ticket.lostKwh),
      "工单的站点、编号、报缺时间或损失量异常，请重新核对。",
    );
    // 沿用缺陷查询的东八区报缺日。登记日期不表示损失发生或应分摊的日期。
    const date = new Date(time + 8 * 3_600_000).toISOString().slice(0, 10);
    requireSource(date.startsWith(`${month}-`), "工单报缺月份与当前选择不符，请重新核对。");
    ids.add(ticket.id);
    const entries = byDate.get(date) ?? [];
    entries.push(ticket);
    byDate.set(date, entries);
  }
  return byDate;
}

function dayRow(date: string, reading: Reading | undefined, tickets: Ticket[] | undefined) {
  const generation = reading?.generationKwh ?? null;
  const supplied = reading?.exportKwh ?? null;
  const limited = reading?.limited ?? null;
  const curtailed = reading?.curtailedKwh ?? null;
  const fault = reading?.faultLossKwh ?? null;
  const known = tickets?.filter((ticket) => ticket.lostKwh != null) ?? [];
  const ticketLoss = reportedSum(known.map((ticket) => ticket.lostKwh));
  const allKnown = tickets !== undefined && known.length === tickets.length;
  const delta = allKnown ? difference(fault, ticketLoss) : null;
  const hasMeter =
    reading?.version != null ||
    [supplied, limited, curtailed, fault, reading?.importKwh, reading?.auxiliaryKwh].some((v) => v != null);
  const unverified =
    (generation !== null && !versioned(reading?.generationVersion)) ||
    (hasMeter && !versioned(reading?.version)) ||
    !!tickets?.some((ticket) => !versioned(ticket.version));
  const overlap = (limited === true || (curtailed ?? 0) > 0) && ((fault ?? 0) > 0 || (ticketLoss ?? 0) > 0);
  const sharedLoss = (fault ?? 0) > 0 && (ticketLoss ?? 0) > 0;
  const missing = [generation, supplied, limited, curtailed, fault].includes(null) || !allKnown;
  const notes: string[] = [];
  if (overlap) notes.push("限电与故障同日");
  if (sharedLoss) notes.push("日报和工单均报损");
  if (limited === false && (curtailed ?? 0) > 0) notes.push("标记未限电但有量");
  if (delta !== null && delta !== 0) notes.push("损失有差额");
  if (tickets && !allKnown) notes.push("工单损失未填全");
  if (unverified) notes.push("版本未核");
  return {
    date,
    generation,
    supplied,
    limited,
    curtailed,
    fault,
    tickets,
    ticketLoss,
    known: known.length,
    delta,
    generationVersion: reading?.generationVersion,
    meterVersion: reading?.version,
    hasMeter,
    overlap,
    sharedLoss,
    missing,
    unverified,
    notes,
  };
}

export type ReconciliationDay = ReturnType<typeof dayRow>;

function compare(
  key: string,
  readings: Value[],
  monthly: Value | undefined,
  dayCount: number | null | undefined,
  isDays = false,
) {
  const value = reportedSum(readings);
  const count = readings.filter((n) => n !== null).length;
  const reported = Number.isSafeInteger(monthly) ? (monthly ?? null) : null;
  const reportedDays = Number.isSafeInteger(dayCount) ? (dayCount ?? null) : null;
  const mismatch = monthly === undefined || monthly !== value || reportedDays !== count;
  return { key, isDays, value, count, reported, reportedDays, delta: difference(value, reported), mismatch };
}

export function reconcileMonth({ stationId, month, grid, meter, generation, defects }: Source) {
  const n = daysInMonth(month);
  const row = grid.months[0];
  requireSource(
    grid.stationId === stationId &&
      grid.year === month.slice(0, 4) &&
      grid.months.length === 1 &&
      row?.month === month &&
      row.calendarDays === n &&
      hasExport(row.metrics) &&
      meter?.stationId === stationId &&
      meter.month === month &&
      meter.calendarDays === n &&
      Array.isArray(meter.days) &&
      hasExport(meter.metrics),
    "日报或月报的电站、月份或自然日数不符，请重新核对。",
  );
  const dates = Array.from({ length: n }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`);
  const readings = new Map<string, Reading>();
  for (const day of meter.days) {
    requireSource(
      day &&
        dates.includes(day.date) &&
        !readings.has(day.date) &&
        [day.generationKwh, day.exportKwh, day.curtailedKwh, day.faultLossKwh].every(validAmount) &&
        (day.limited == null || typeof day.limited === "boolean"),
      "日报存在无效日期、重复日期或读数异常，请重新核对。",
    );
    readings.set(day.date, day);
  }
  const tickets = defects ? ticketsByDate(defects, stationId, month) : undefined;
  const days = dates.map((date) => dayRow(date, readings.get(date), tickets && (tickets.get(date) ?? [])));
  const issues: string[] = [];
  if (!isSnapshot(grid.snapshot) || !isSnapshot(meter.snapshot))
    issues.push("服务未提供完整有效的电量快照，跨查询版本未核。");
  const displayed = grid.total.metrics.export;
  const supplied = row.metrics.export;
  if (
    displayed.actualKwh !== supplied.actualKwh ||
    displayed.dayCount !== supplied.dayCount ||
    displayed.planKwh !== supplied.planKwh ||
    displayed.completionRate !== supplied.completionRate ||
    displayed.deviationKwh !== supplied.deviationKwh
  ) {
    issues.push("上网小计与当月明细不一致，请重新核对。");
  }
  if (defects && !isSnapshot(defects.snapshot)) issues.push("工单清单版本未核。");
  if (days.some((day) => day.unverified)) issues.push("部分日报或工单缺少有效版本。");
  if (generation) {
    requireSource(
      generation.stationId === stationId && generation.month === month && validAmount(generation.planKwh),
      "发电计划的站点、月份或计划值异常，请重新核对。",
    );
    const missing = days.filter((d) => d.generation === null).map((d) => d.date);
    if (
      !Array.isArray(generation.missingDates) ||
      generation.missingDates.length !== missing.length ||
      !missing.every((date) => generation.missingDates.includes(date))
    )
      issues.push("发电日报缺报日与计划台账不符或未提供。");
  }
  const analysis: Partial<Monthly["analysis"]> = { ...row.analysis };
  const checks = [
    compare(
      "发电量",
      days.map((d) => d.generation),
      row.metrics.generation?.actualKwh,
      row.metrics.generation?.dayCount,
    ),
    compare(
      "上网电量",
      days.map((d) => d.supplied),
      row.metrics.export.actualKwh,
      row.metrics.export.dayCount,
    ),
    compare(
      "限电量",
      days.map((d) => d.curtailed),
      analysis.curtailedKwh,
      analysis.curtailedDays,
    ),
    compare(
      "日报故障损失",
      days.map((d) => d.fault),
      analysis.faultLossKwh,
      analysis.faultLossDays,
    ),
    compare(
      "限电标记（天）",
      days.map((d) => (d.limited === null ? null : Number(d.limited))),
      analysis.limitedDays,
      analysis.flagDays,
      true,
    ),
  ];
  const plans = (["generation", "export"] as const).map((kind, index) => {
    const fromGeneration = kind === "generation";
    const plan = (fromGeneration ? generation?.planKwh : meter.metrics.export.planKwh) ?? null;
    const version = fromGeneration ? generation?.planVersion : meter.exportPlanVersion;
    const metric = row.metrics[kind];
    const { value, count } = checks[index];
    requireSource(validAmount(plan), "月计划数值异常，请重新核对。");
    const computed = aggregate([{ planKwh: plan, actualKwh: value }]);
    if ((plan !== null && !versioned(version)) || (plan === null && version != null && version !== 0))
      issues.push(`${checks[index].key}计划版本未核。`);
    const mismatch =
      plan !== metric?.planKwh ||
      (!fromGeneration && version !== row.exportPlanVersion) ||
      computed.completionRate !== metric?.completionRate ||
      computed.deviationKwh !== metric?.deviationKwh;
    return {
      ...computed,
      count,
      version,
      mismatch,
      name: checks[index].key,
      reportedPlan: metric?.planKwh ?? null,
      planDelta: difference(plan, metric?.planKwh ?? null),
      available: !fromGeneration || !!generation,
    };
  });
  if (plans.some((p) => p.available && p.mismatch)) issues.push("计划值、版本、偏差或完成率与月报不一致。");
  if (checks.some((c) => c.mismatch)) issues.push("日报合计或已报天数与月报不一致，或月报缺少对应字段。");
  const paired = days.filter((d) => d.delta !== null);
  return {
    days,
    plans,
    checks,
    issues,
    paired: paired.length,
    lossDelta: reportedSum(paired.map((d) => d.delta)),
    ticketCount: defects?.items.length,
    knownCount: days.reduce((sum, d) => sum + d.known, 0),
    ticketLoss: reportedSum(days.map((d) => d.ticketLoss)),
    overlap: days.some(
      (d) => (d.limited !== null || d.curtailed !== null) && (d.fault !== null || d.ticketLoss !== null),
    )
      ? days.filter((d) => d.overlap).length
      : null,
    sharedLoss: days.some((d) => d.fault !== null && d.ticketLoss !== null)
      ? days.filter((d) => d.sharedLoss).length
      : null,
    missing: days.filter((d) => d.missing).length,
    sources: [grid.snapshot, meter.snapshot, defects?.snapshot, generation?.planVersion],
  };
}

export type Reconciliation = ReturnType<typeof reconcileMonth>;

export async function readReconciliation(
  stationId: string,
  month: string,
  grid: GridReport,
  query: string,
  read: <T>(path: string) => Promise<T>,
) {
  const meterPath = `metering?month=${month}`;
  const ticketsPath = `defects/stats/report?month=${month}`;
  const [meter, generation, defects] = await Promise.all([
    read<Monthly | null>(meterPath),
    read<GenerationPlan>(`generation?month=${month}`).then(
      (value) => ({ value }),
      (error) => ({ error: errorMessage(error) }),
    ),
    read<TicketReport>(ticketsPath).then(
      (value) => ({ value }),
      (error) => ({ error: errorMessage(error) }),
    ),
  ]);
  const tickets = "value" in defects ? defects.value : undefined;
  async function reread<T extends { stationId: string; snapshot?: string }>(path: string, source: string) {
    let latest: T | null;
    try {
      latest = await read<T | null>(path);
    } catch (error) {
      throw new ApiError(
        `${source}版本复查失败。${errorMessage(error)} 请重新核对。`,
        error instanceof ApiError ? error.status : 0,
      );
    }
    requireSource(
      latest?.stationId === stationId && isSnapshot(latest.snapshot),
      `${source}复查未返回本站的有效快照，请重新核对。`,
    );
    return latest;
  }

  // 三份快照范围各异。等初读都返回后按原条件各复查一次，工单放在电量复查之后。
  if (isSnapshot(grid.snapshot)) {
    const latest = await reread<GridReport>(`reports/grid?${query}`, "月报");
    requireSource(latest.snapshot === grid.snapshot, "核对期间月报或日报版本已变化，请重新核对。");
    requireSource(
      latest.year === grid.year &&
        Array.isArray(latest.months) &&
        latest.months.length === 1 &&
        latest.months[0]?.month === month,
      "月报复查月份不符，请重新核对。",
    );
  }
  if (meter && isSnapshot(meter.snapshot)) {
    const latest = await reread<Monthly>(meterPath, "计量日报");
    requireSource(latest.month === month, "计量日报复查月份不符，请重新核对。");
    requireSource(latest.snapshot === meter.snapshot, "核对期间计量日报版本已变化，请重新核对。");
  }
  if (tickets && isSnapshot(tickets.snapshot)) {
    const latest = await reread<TicketReport>(ticketsPath, "工单");
    requireSource(latest.snapshot === tickets.snapshot, "核对期间工单版本已变化，请重新核对。");
    ticketsByDate(latest, stationId, month);
  }
  const result = reconcileMonth({
    stationId,
    month,
    grid,
    meter,
    generation: "value" in generation ? generation.value : undefined,
    defects: tickets,
  });
  if ("error" in generation || !generation.value)
    result.issues.push(`发电计划未核。${"error" in generation ? generation.error : "计划数据未返回。"}`);
  if ("error" in defects || !defects.value)
    result.issues.push(`工单损失未核。${"error" in defects ? defects.error : "工单数据未返回。"}`);
  return result;
}
