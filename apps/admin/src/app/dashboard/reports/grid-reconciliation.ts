import { ApiError, errorMessage, isSnapshot } from "@/lib/api";

import type { Defect } from "../defects/defects";
import { instant } from "../defects/elapsed";
import { dailyFields, kinds, type Monthly, type Reading, type Summary } from "../metering/metering";
import { type GridReport, progress } from "./grid-report";
import { aggregate, daysInMonth, gridKwhSum, isGridAmount, reportedSum } from "./report";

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
type PlanPair = { generation: Value; export: Value };
type NextMonthLoss = { stationId: string; month: string; total: number; known: number; reportedKwh: Value };
type Source = {
  stationId: string;
  month: string;
  grid: GridReport;
  meter: Monthly | null;
  generation?: GenerationPlan;
  defects?: TicketReport;
  firstPlans?: PlanPair;
  firstPlanVersions?: PlanPair;
  nextMonthLoss?: NextMonthLoss | null;
};

function requireSource(condition: unknown, message: string): asserts condition {
  if (!condition) throw new ApiError(message, 0);
}

function hasExport(metrics?: Monthly["metrics"]) {
  return !!metrics?.export;
}

function validAmount(value: Value | undefined, grid = false) {
  return (
    value == null ||
    ((grid ? isGridAmount(value) : Number.isSafeInteger(value)) && value >= 0 && value <= 1_000_000_000)
  );
}

function validDailyAmounts(day: Reading) {
  return (
    validAmount(day.generationKwh) &&
    dailyFields.every((field) => validAmount(day[field], field === "exportKwh" || field === "importKwh"))
  );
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
    imported: reading?.importKwh ?? null,
    auxiliary: reading?.auxiliaryKwh ?? null,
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
  kind: "integer" | "grid" | "days" = "integer",
) {
  const value = kind === "grid" ? gridKwhSum(readings) : reportedSum(readings);
  const count = readings.filter((n) => n !== null).length;
  const valid = kind === "grid" ? isGridAmount(monthly) && monthly >= 0 : Number.isSafeInteger(monthly);
  const reported = valid ? (monthly ?? null) : null;
  const reportedDays = Number.isSafeInteger(dayCount) ? (dayCount ?? null) : null;
  const mismatch = monthly === undefined || monthly !== value || reportedDays !== count;
  const delta =
    kind === "grid" && value !== null && reported !== null
      ? gridKwhSum([value, -reported])
      : difference(value, reported);
  return { key, isDays: kind === "days", value, count, reported, reportedDays, delta, mismatch };
}

function followingLoss(source: Source) {
  const row = source.nextMonthLoss;
  if (row == null) return null;
  const [year, month] = source.month.split("-").map(Number);
  const next = month === 12 ? `${year + 1}-01` : `${year}-${String(month + 1).padStart(2, "0")}`;
  const { total, known, reportedKwh } = row;
  requireSource(
    row.stationId === source.stationId &&
      source.month !== "9999-12" &&
      row.month === next &&
      Number.isSafeInteger(total) &&
      Number.isSafeInteger(known) &&
      known >= 0 &&
      known <= total &&
      (known === 0
        ? reportedKwh === null
        : reportedKwh !== null &&
          Number.isSafeInteger(reportedKwh) &&
          reportedKwh >= 0 &&
          reportedKwh <= known * 1_000_000_000),
    "次月工单损失汇总与本次核对不符，请重新核对。",
  );
  return row;
}

export function reconcileMonth(source: Source) {
  const { stationId, month, grid, meter, generation, defects, firstPlans, firstPlanVersions } = source;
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
        validDailyAmounts(day) &&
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
      "grid",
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
      "days",
    ),
  ];
  const plans = (["generation", "export"] as const).map((kind, index) => {
    const fromGeneration = kind === "generation";
    const plan = (fromGeneration ? generation?.planKwh : meter.metrics.export.planKwh) ?? null;
    const version = fromGeneration ? generation?.planVersion : meter.exportPlanVersion;
    const first = firstPlans?.[kind];
    const firstVersion = firstPlanVersions?.[kind];
    if (firstPlans !== undefined || firstPlanVersions !== undefined)
      requireSource(
        first !== undefined &&
          validAmount(first) &&
          (first === null || (plan !== null && (version !== 1 || first === plan))) &&
          (firstPlanVersions === undefined ||
            (first === null
              ? firstVersion === null
              : firstVersion != null &&
                versioned(firstVersion) &&
                version != null &&
                firstVersion <= version &&
                (firstVersion !== version || first === plan))),
        "月计划首版与本次数据不符，请重新核对。",
      );
    const metric = row.metrics[kind];
    const { value, count } = checks[index];
    requireSource(validAmount(plan), "月计划数值异常，请重新核对。");
    const computed = aggregate([{ planKwh: plan, actualKwh: value }]);
    if ((plan !== null && !versioned(version)) || (plan === null && version != null && version !== 0))
      issues.push(`${checks[index].key}计划版本未核。`);
    const mismatch =
      plan !== metric?.planKwh ||
      (fromGeneration
        ? [row.generationPlanVersion, meter.generationPlanVersion].some((v) => v !== undefined && v !== version)
        : version !== row.exportPlanVersion) ||
      computed.completionRate !== metric?.completionRate ||
      computed.deviationKwh !== metric?.deviationKwh;
    return {
      ...computed,
      kind,
      // 旧响应只有原始数值，无法据此确定当前填报段的起点。
      firstVersion,
      firstKwh: firstVersion == null ? null : first,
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
  // 不同日期的正负差额可能抵消，保留可追查的原始日行。
  const differences = paired.filter((d) => d.delta !== 0);
  const higher = differences.filter((d) => d.delta !== null && d.delta > 0);
  const lower = differences.filter((d) => d.delta !== null && d.delta < 0);
  const dailyLoss = reportedSum(paired.map((d) => d.fault));
  const workOrderLoss = reportedSum(paired.map((d) => d.ticketLoss));
  return {
    stationId,
    month,
    days,
    plans,
    checks,
    issues,
    paired: paired.length,
    differences,
    higher: { days: higher.length, kwh: reportedSum(higher.map((d) => d.delta)) },
    lower: { days: lower.length, kwh: reportedSum(lower.map((d) => d.delta)) },
    pairedLoss: paired.length ? { daily: dailyLoss, tickets: workOrderLoss } : null,
    lossDelta: difference(dailyLoss, workOrderLoss),
    ticketCount: defects?.items.length,
    knownCount: days.reduce((sum, d) => sum + d.known, 0),
    ticketLoss: reportedSum(days.map((d) => d.ticketLoss)),
    nextMonthLoss: followingLoss(source),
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

type Read = <T>(path: string) => Promise<T>;

export async function readReconciliation(
  stationId: string,
  month: string,
  grid: GridReport,
  query: string,
  read: Read,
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

type ReconciliationReport = {
  stationId: string;
  month: string;
  asOf: string;
  gridSnapshot: string;
  snapshot: string;
  meter: Monthly;
  generation: GenerationPlan;
  defects: TicketReport;
  firstPlans?: PlanPair;
  firstPlanVersions?: PlanPair;
  nextMonthLoss?: Source["nextMonthLoss"];
};

function validReading(day: Reading) {
  if (!day || (day.limited !== null && typeof day.limited !== "boolean")) return false;
  const values = dailyFields.map((field) => day[field]);
  if (day.generationKwh === undefined || values.some((value) => value === undefined) || !validDailyAmounts(day))
    return false;
  const generated = day.generationKwh !== null;
  const metered = day.limited !== null || values.some((value) => value !== null);
  return (
    (generated || metered) &&
    (generated ? versioned(day.generationVersion) : day.generationVersion === null) &&
    (metered ? versioned(day.version) : day.version === null)
  );
}

// 单月只有一行，计量汇总、月报和小计应当相同。按字段比较，避免依赖 JSON 键序。
function sameSummary(meter: Partial<Summary>, summary: Partial<Summary> | undefined) {
  const metrics = ["planKwh", "actualKwh", "dayCount", "deviationKwh", "completionRate"] as const;
  const analysis = [
    "limitedDays",
    "flagDays",
    "curtailedKwh",
    "curtailedDays",
    "faultLossKwh",
    "faultLossDays",
  ] as const;
  if (!summary || summary.calendarDays !== meter.calendarDays) return false;
  for (const kind of kinds) {
    const a = meter.metrics?.[kind];
    const b = summary.metrics?.[kind];
    if (!a || !b || metrics.some((key) => a[key] === undefined || a[key] !== b[key])) return false;
  }
  return analysis.every(
    (key) => meter.analysis?.[key] !== undefined && meter.analysis[key] === summary.analysis?.[key],
  );
}

export function isReportTime(value?: string): value is string {
  return typeof value === "string" && instant(value) !== null && /T\d\d:\d\d:\d\d\+08:00$/.test(value);
}

function checkedReport(report: ReconciliationReport | null, stationId: string, month: string, grid: GridReport) {
  requireSource(
    report?.stationId === stationId &&
      report.month === month &&
      report.gridSnapshot === grid.snapshot &&
      isSnapshot(report.snapshot) &&
      report.meter &&
      isSnapshot(report.meter.snapshot) &&
      report.defects &&
      isSnapshot(report.defects.snapshot),
    "核对结果的站点、月份或来源快照与月报不符，请重新核对。",
  );
  const { asOf, snapshot, meter, generation, defects } = report;
  requireSource(isReportTime(asOf), "核对结果缺少有效的东八区截至时间，请重新核对。");
  requireSource(
    generation &&
      generation.planKwh !== undefined &&
      (generation.planKwh === null ? generation.planVersion === 0 : versioned(generation.planVersion)) &&
      hasExport(meter.metrics) &&
      (meter.metrics.export.planKwh === null ? meter.exportPlanVersion === null : versioned(meter.exportPlanVersion)) &&
      Array.isArray(meter.days) &&
      meter.days.every(validReading) &&
      Array.isArray(defects.items) &&
      defects.items.every((ticket) => ticket && ticket.lostKwh !== undefined && versioned(ticket.version)),
    "计划、日报或工单缺少有效读数或版本，请重新核对。",
  );
  requireSource(
    sameSummary(meter, grid.months[0]) && sameSummary(meter, grid.total),
    "计量汇总与所选月报不一致，请重新核对。",
  );
  // 发电、上网、限电及损失由逐日核对表核算，另核实月报中的下网和厂用电。
  for (const kind of ["import", "auxiliary"] as const) {
    const values = meter.days.map((day) => day[`${kind}Kwh`]);
    const metric = meter.metrics[kind];
    requireSource(
      metric.actualKwh === (kind === "import" ? gridKwhSum(values) : reportedSum(values)) &&
        metric.dayCount === values.filter((value) => value !== null).length,
      "下网或厂用电日报与月报不一致，请重新核对。",
    );
  }
  const data = reconcileMonth({
    stationId,
    month,
    grid,
    meter,
    generation,
    defects,
    firstPlans: report.firstPlans,
    firstPlanVersions: report.firstPlanVersions,
    nextMonthLoss: report.nextMonthLoss,
  });
  requireSource(!data.issues.length, `${data.issues.join(" ")} 请重新核对。`);
  return { data, asOf, snapshot };
}

export async function readGridReconciliation(
  stationId: string,
  month: string,
  grid: GridReport,
  query: string,
  read: Read,
  purpose: "view" | "export" = "view",
): Promise<{ data: Reconciliation; asOf?: string; snapshot?: string }> {
  const params = new URLSearchParams(query);
  const status = params.get("status");
  const index = month.slice(5);
  const row = Array.isArray(grid.months) ? grid.months[0] : undefined;
  requireSource(
    /^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(month) &&
      grid.stationId === stationId &&
      grid.year === month.slice(0, 4) &&
      row?.month === month &&
      grid.months.length === 1 &&
      hasExport(row.metrics) &&
      params.size === 4 &&
      params.get("year") === grid.year &&
      params.get("startMonth")?.padStart(2, "0") === index &&
      params.get("endMonth")?.padStart(2, "0") === index &&
      (status === "all" || status === progress(row.metrics.export)),
    "请选择与当前电站、月份及完成情况相符的单月报表，再重新核对。",
  );
  async function separateReads() {
    requireSource(purpose === "view", "当前服务只能分次读取，无法核实整月逐日核对表的版本。");
    return { data: await readReconciliation(stationId, month, grid, query, read) };
  }
  if (grid.snapshot === undefined) return separateReads();
  requireSource(isSnapshot(grid.snapshot), "月报快照格式异常，请重新核对。");
  let result: ReconciliationReport | null;
  try {
    result = await read<ReconciliationReport | null>(`reports/grid/reconciliation?${query}&snapshot=${grid.snapshot}`);
  } catch (error) {
    // 仅兼容旧服务没有此入口的情况。冲突、权限和网络错误都不能另取一批数据替换。
    if (error instanceof ApiError && error.status === 404) return separateReads();
    throw error;
  }
  return checkedReport(result, stationId, month, grid);
}
