import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";

import Link from "next/link";

import { Download, RefreshCw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useOperation } from "@/hooks/use-resource";
import { errorMessage, jsonRequest, stationPath } from "@/lib/api";

import { useStation } from "../_components/scope";
import { Pending } from "../_components/state";
import { ViewHint } from "../_components/view-hint";
import { useMenuApplication } from "../_components/workspace/menu-application";
import { pageFor } from "../_components/workspace/navigation";
import { amount, flag, labels, rate, types, type Unit } from "../metering/metering";
import { EnergyChart, ReportBasis } from "./energy-chart";
import { type Reconciliation, type ReconciliationDay, readGridReconciliation } from "./grid-reconciliation";
import { canExportDays, type DailyExport, exportGridDays } from "./grid-reconciliation-export";
import { planBasis } from "./grid-reconciliation-plans";
import { ReconciliationTrial } from "./grid-reconciliation-trial-panel";
import { type GridReport, useReportFilter } from "./grid-report";
import { gridKwhSum, reportedSum } from "./report";

function version(value: number | null | undefined) {
  return value != null && Number.isSafeInteger(value) && value > 0 ? `V${value}` : "版本未核";
}

function reportedAmount(value: number | null, unit: Unit) {
  return value === null ? "未报" : amount(value, unit);
}

function planNote(plan: Reconciliation["plans"][number]) {
  if (!plan.available || plan.planKwh === null) return planBasis(plan);
  if (plan.planKwh === 0) return "零计划，无完成率";
  if (plan.actualKwh === null) return "实绩未报";
  return "";
}

function PlanChecks({ data, unit }: { data: Reconciliation; unit: Unit }) {
  return (
    <dl className="grid gap-4 border-b px-4 py-3 @xl:px-5 @3xl:grid-cols-2">
      {data.plans.map((plan) => {
        const available = plan.available && plan.planKwh !== null;
        const reason = planNote(plan);
        return (
          <div key={plan.name} className="space-y-1">
            <dt className="text-sm font-medium">
              {plan.name}完成率 · {rate(plan.completionRate)}
            </dt>
            <dd className="text-sm tabular-nums">
              实绩 {reportedAmount(plan.actualKwh, unit)} / 计划 {amount(plan.planKwh, unit)}{" "}
              {available && version(plan.version)}
              {available && ` · ${planBasis(plan)}`}
              {reason && ` · ${reason}`}
            </dd>
            <dd className="text-muted-foreground leading-5 text-(length:--work-note) tabular-nums">
              已报 {plan.count}/{data.days.length} 天 · 实绩减计划 {amount(plan.deviationKwh, unit)}
              {plan.available && plan.mismatch && (
                <span className="text-destructive">
                  {" "}
                  · 月报计划 {amount(plan.reportedPlan, unit)} · 计划差 {amount(plan.planDelta, unit)}
                </span>
              )}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

function MonthChecks({ data, unit }: { data: Reconciliation; unit: Unit }) {
  return (
    <div className="overflow-x-auto">
      <table className="data-table tabular-nums [&_td:not(:first-child)]:text-right" aria-label="日报合计与月报核对">
        <thead>
          <tr>
            <th className="text-left">指标</th>
            <th className="text-right">已报 / 应报天数</th>
            <th className="text-right">月报已报天数</th>
            <th className="text-right">日报合计</th>
            <th className="text-right">月报值</th>
            <th className="text-right">日报减月报</th>
          </tr>
        </thead>
        <tbody>
          {data.checks.map((row) => {
            const format = (n: number | null) => (row.isDays ? String(n ?? "—") : amount(n, unit));
            return (
              <tr key={row.key}>
                <td className="text-left font-medium">
                  {row.key} {row.mismatch && <span className="text-destructive">待核</span>}
                </td>
                <td>
                  {row.count} / {data.days.length}
                </td>
                <td>{row.reportedDays ?? "未核"}</td>
                <td>{row.value === null ? "未报" : format(row.value)}</td>
                <td>{format(row.reported)}</td>
                <td>{format(row.delta)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

type TicketTrace = { stationId: string; locate: (id: string) => void };

function TicketLoss({
  day,
  unit,
  trace,
  expanded,
}: {
  day: ReconciliationDay;
  unit: Unit;
  trace?: TicketTrace;
  expanded: boolean;
}) {
  if (!day.tickets) return "未核";
  if (!day.tickets.length) return "无工单";
  const tickets = day.tickets.filter((ticket) => !expanded || ticket.lostKwh == null);
  return (
    <details open={expanded || undefined}>
      <summary className="cursor-pointer text-(--series-primary) @xl:scroll-ml-32">
        {reportedAmount(day.ticketLoss, unit)} · 已填 {day.known}/{day.tickets.length} 单
      </summary>
      {trace && tickets.some((ticket) => ticket.stationId === trace.stationId) && (
        <p className="text-muted-foreground mt-1 ml-auto w-max max-w-[min(12em,65cqi)] whitespace-normal text-(length:--work-label)">
          本表为核对时的版本，工单页显示最新记录。
        </p>
      )}
      {tickets.map((ticket) => (
        <p
          className="mt-1 ml-auto w-max max-w-[min(24rem,75cqi)] [overflow-wrap:anywhere] whitespace-normal text-(length:--work-note)"
          key={ticket.id}
        >
          {trace && trace.stationId === ticket.stationId ? (
            <Link
              href="/dashboard/defects"
              prefetch={false}
              aria-label={`定位本站工单 ${ticket.id}`}
              className="inline-block max-w-full text-(--series-primary) underline underline-offset-4 @xl:scroll-ml-32"
              onNavigate={() => trace.locate(ticket.id)}
            >
              {ticket.id}
            </Link>
          ) : (
            ticket.id
          )}{" "}
          · {version(ticket.version)} · {reportedAmount(ticket.lostKwh ?? null, unit)}
        </p>
      ))}
    </details>
  );
}

function DailyChecks({ data, unit, trace }: { data: Reconciliation; unit: Unit; trace?: TicketTrace }) {
  const [view, setView] = useReportFilter<"all" | "review" | "unfilled" | "difference">("all");
  const review = data.days.filter((day) => day.missing || day.notes.length);
  const unfilled = data.days.filter((day) => day.tickets && day.tickets.length > day.known);
  const missingCount = (data.ticketCount ?? 0) - data.knownCount;
  const attention = view === "review";
  const onlyMissing = view === "unfilled" && unfilled.length > 0;
  const onlyDifferences = view === "difference" && data.differences.length > 0;
  const rows = {
    all: data.days,
    review,
    unfilled: onlyMissing ? unfilled : data.days,
    difference: onlyDifferences ? data.differences : data.days,
  }[view];
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-1.5">
        <div className="flex flex-[1_1_145px] flex-wrap items-baseline gap-x-3 gap-y-1">
          <h3 className="font-medium text-(length:--work-body)">逐日来源 · {rows.length} 天</h3>
          {data.missing > 0 && (
            <span className="text-muted-foreground text-(length:--work-label)">整月 {data.missing} 天缺项或未核</span>
          )}
        </div>
        <div className="*:aria-pressed:border-primary *:aria-pressed:text-primary flex min-w-0 flex-wrap gap-2 *:h-auto *:min-h-[36px] *:max-w-full *:whitespace-normal *:aria-pressed:bg-(--row-selected)">
          {data.differences.length > 0 && (
            <Button
              size="sm"
              variant="outline"
              aria-pressed={onlyDifferences}
              onClick={() => setView(onlyDifferences ? "all" : "difference")}
            >
              {onlyDifferences ? "查看全部日期" : `只看损失差额（${data.differences.length} 天）`}
            </Button>
          )}
          {missingCount > 0 && (
            <Button
              size="sm"
              variant="outline"
              aria-pressed={onlyMissing}
              onClick={() => setView(onlyMissing ? "all" : "unfilled")}
            >
              {onlyMissing ? "查看全部日期" : `只看未填损失量（${unfilled.length} 天，${missingCount} 单）`}
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            aria-pressed={attention}
            onClick={() => setView(attention ? "all" : "review")}
          >
            {attention ? "查看全部日期" : `只看缺项或待核（${review.length}）`}
          </Button>
        </div>
      </div>
      {onlyMissing && (
        <p role="status" className="text-muted-foreground px-4 py-2 leading-5 text-(length:--work-note) @xl:px-5">
          仅列未填工单，合计与已填笔数按整天统计，导出整月。
        </p>
      )}
      {rows.length > 0 && (
        <EnergyChart
          key={view}
          title={onlyDifferences ? "逐日损失差额" : "逐日上网与发电"}
          unit={unit}
          kind={rows.length === data.days.length && !onlyDifferences ? "line" : "bar"}
          series={onlyDifferences ? ["日报减工单"] : ["上网电量", "发电量"]}
          data={rows.map((day) => ({
            label: day.date,
            values: onlyDifferences ? [day.delta] : [day.supplied, day.generation],
          }))}
        />
      )}
      <div className="@container max-h-96 scroll-px-2 scroll-pt-12 overflow-auto border-y">
        <table
          data-ledger="reconciliation"
          className="data-table text-right tabular-nums [&_td:not(:first-child,:last-child)]:text-right"
          aria-label="逐日发电、独立日报和缺陷工单"
        >
          <thead className="bg-card sticky top-0 z-10">
            <tr>
              <th className="bg-card text-left @xl:sticky @xl:left-0">日期</th>
              <th className="text-right">发电量 / 版本</th>
              <th className="text-right">独立日报</th>
              <th className="text-right">上网电量</th>
              <th className="text-right">限电标记</th>
              <th className="text-right">限电量</th>
              <th className="text-right">日报故障损失</th>
              <th className="text-right">工单损失 / 明细</th>
              <th className="text-right">日报减工单</th>
              <th className="text-left">核对提示</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((day) => (
              <tr key={day.date}>
                <td className="bg-card text-left font-medium @xl:sticky @xl:left-0">{day.date}</td>
                <td>
                  {reportedAmount(day.generation, unit)} {day.generation !== null && version(day.generationVersion)}
                </td>
                <td>{day.hasMeter ? version(day.meterVersion) : "未报"}</td>
                <td>{reportedAmount(day.supplied, unit)}</td>
                <td>{day.limited === null ? "未报" : flag(day.limited)}</td>
                <td>{reportedAmount(day.curtailed, unit)}</td>
                <td>{reportedAmount(day.fault, unit)}</td>
                <td>
                  <TicketLoss day={day} unit={unit} trace={trace} expanded={onlyMissing} />
                </td>
                <td>{amount(day.delta, unit)}</td>
                <td className="text-left text-(length:--work-note)">
                  {day.missing && <p>有缺项</p>}
                  {day.notes.map((note) => (
                    <p key={note} className="text-(--series-primary)">
                      {note}
                    </p>
                  ))}
                  {!day.missing && !day.notes.length && "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && <p className="text-muted-foreground p-4 text-sm">没有缺项或需逐日核对的记录。</p>}
      </div>
    </>
  );
}

const readingFields = [
  ["generation", types.generation],
  ["supplied", types.export],
  ["imported", types.import],
  ["auxiliary", types.auxiliary],
  ["curtailed", labels.curtailedKwh],
  ["limited", "限电天数"],
] as const;

// 只保留上次合并核对的日读数和损失合计，不复制工单、图片或试算输入。
export function readingSummary(data: Reconciliation, asOf?: string, snapshot?: string) {
  if (!asOf || !snapshot || data.issues.length) return;
  const days = data.days.map((day) => ({
    date: day.date,
    generation: day.generation,
    supplied: day.supplied,
    imported: day.imported,
    auxiliary: day.auxiliary,
    curtailed: day.curtailed,
    limited: day.limited,
    fault: day.fault,
    ticketLoss: day.ticketLoss,
    known: day.known,
    total: day.tickets?.length,
    delta: day.delta,
  }));
  return { stationId: data.stationId, month: data.month, asOf, plans: data.plans, days };
}

type Comparison = NonNullable<ReturnType<typeof readingSummary>>;

function LastReading({ previous, data, unit }: { previous: Comparison; data: Reconciliation; unit: Unit }) {
  if (previous.stationId !== data.stationId || previous.month !== data.month) return null;
  const readings = readingFields.flatMap(([key, label]) => {
    const sumReadings = key === "supplied" || key === "imported" ? gridKwhSum : reportedSum;
    const rows = data.days.flatMap((day, index) => {
      const old = previous.days[index];
      if (old?.date !== day.date || old[key] === day[key]) return [];
      const before = old[key];
      const after = day[key];
      const delta = typeof before === "number" && typeof after === "number" ? sumReadings([after, -before]) : null;
      return [{ date: day.date, before, after, delta }];
    });
    if (!rows.length) return [];
    const total = (days: Comparison["days"] | ReconciliationDay[]) => {
      const sum = sumReadings(days.map((day) => (day[key] === null ? null : Number(day[key]))));
      if (sum === null) return "未报";
      return key === "limited" ? `${sum} 天` : `${amount(sum, unit)} ${unit}`;
    };
    return [{ label, rows, before: total(previous.days), after: total(data.days) }];
  });
  function reading(value: number | boolean | null) {
    return typeof value === "boolean" ? flag(value) : reportedAmount(value, unit);
  }
  const changes = data.plans.flatMap((row) => {
    const old = previous.plans.find((p) => p.kind === row.kind);
    if (
      !old ||
      (old.count === row.count &&
        old.actualKwh === row.actualKwh &&
        old.planKwh === row.planKwh &&
        old.version === row.version &&
        old.firstVersion === row.firstVersion &&
        old.firstKwh === row.firstKwh)
    )
      return [];
    return [
      {
        row,
        old,
        delta: old.actualKwh === null || row.actualKwh === null ? null : gridKwhSum([row.actualKwh, -old.actualKwh]),
      },
    ];
  });
  const days = data.days.flatMap((day) => {
    const old = previous.days.find((entry) => entry.date === day.date);
    if (!old || old.total === undefined || !day.tickets) return [];
    if (
      old.fault === day.fault &&
      old.known === day.known &&
      old.total === day.tickets.length &&
      old.ticketLoss === day.ticketLoss
    )
      return [];
    return [{ day, old, total: day.tickets.length }];
  });
  if (!changes.length && !readings.length && !days.length) return null;
  function plan(row: Comparison["plans"][number]) {
    return row.planKwh === null ? planBasis(row) : `${amount(row.planKwh, unit)} V${row.version}`;
  }
  return (
    <section className="bg-muted/50 mx-4 mt-3 space-y-2 rounded-md p-3 text-sm leading-6 tabular-nums @xl:mx-5">
      <h3 className="font-medium">上次核对 → 本次核对（{unit}）</h3>
      <p className="text-muted-foreground leading-5 text-(length:--work-note)">
        上次截至 {previous.asOf.slice(0, 19).replace("T", " ")}（东八区）。只对照两次查询，未锁定结月版本。
      </p>
      {changes.length > 0 && (
        <dl className="grid gap-3 @xl:grid-cols-2">
          {changes.map(({ row, old, delta }) => (
            <div key={row.kind} className="min-w-0 [overflow-wrap:anywhere]">
              <dt className="font-medium">{row.name}</dt>
              <dd>
                实绩 {reportedAmount(old.actualKwh, unit)}（{old.count} 天）→ {reportedAmount(row.actualKwh, unit)}（
                {row.count} 天）
              </dd>
              <dd>
                计划 {plan(old)} → {plan(row)}
              </dd>
              {(old.firstVersion !== row.firstVersion || old.firstKwh !== row.firstKwh) && (
                <dd>
                  {planBasis(old)} {amount(old.firstKwh ?? null, unit)} → {planBasis(row)}{" "}
                  {amount(row.firstKwh ?? null, unit)}
                </dd>
              )}
              <dd>
                已报合计变化{" "}
                {delta === null ? "缺报，暂不计算" : `${delta > 0 ? "+" : ""}${amount(delta, unit)} ${unit}`}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {readings.map(({ label, rows, before, after }) => (
        <details key={label} className="[overflow-wrap:anywhere]">
          <summary className="cursor-pointer font-medium text-(--series-primary)">
            {label} · 当月已报合计 {before} → {after} · {rows.length} 天读数变化
          </summary>
          <ul className="mt-1 divide-y">
            {rows.map((row) => (
              <li key={row.date} className="flex flex-wrap gap-x-5 py-1">
                <time dateTime={row.date} className="font-medium">
                  {row.date}
                </time>
                <span>
                  {reading(row.before)} → {reading(row.after)}
                </span>
                {row.delta !== null && (
                  <span>
                    {row.delta > 0 ? "+" : ""}
                    {amount(row.delta, unit)} {unit}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </details>
      ))}
      {days.length > 0 && (
        <details open={days.length <= 3}>
          <summary className="cursor-pointer font-medium text-(--series-primary)">损失变化 · {days.length} 天</summary>
          <ul className="mt-1 divide-y">
            {days.map(({ day, old, total }) => (
              <li key={day.date} className="flex flex-wrap gap-x-5 py-1">
                <time dateTime={day.date} className="font-medium">
                  {day.date}
                </time>
                <span>
                  日报损失 {reportedAmount(old.fault, unit)} → {reportedAmount(day.fault, unit)}
                </span>
                <span>
                  工单已填 {old.known}/{old.total} → {day.known}/{total} 单
                </span>
                <span>
                  已填合计 {old.total ? reportedAmount(old.ticketLoss, unit) : "无工单"} →{" "}
                  {total ? reportedAmount(day.ticketLoss, unit) : "无工单"}
                </span>
                <span>
                  日报减工单 {old.delta === null ? "未核" : amount(old.delta, unit)} →{" "}
                  {day.delta === null ? "未核" : amount(day.delta, unit)}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

// 当前接口没有细分冲突码，仅确认这三种快照变化，其他失败仍可重试。
export function gridExportExpired(failure: ReturnType<typeof useOperation>["failure"]) {
  return (
    failure?.conflict === true &&
    [
      "报表数据或筛选条件已变更，请刷新后重新导出",
      "月报或筛选条件已变更，请刷新后重新核对",
      "月报、日报或工单已变化，请重新核对后再导出。",
    ].includes(failure.message)
  );
}

function DailyDownload({ source }: { source: DailyExport }) {
  const download = useOperation({ readOnly: true });
  const expired = gridExportExpired(download.failure);
  const mounted = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    const controller = new AbortController();
    mounted.current = controller;
    return () => controller.abort();
  }, []);

  function save() {
    const signal = mounted.current?.signal;
    if (!signal || signal.aborted || expired) return;
    void download.execute(
      (operation) => exportGridDays(source, AbortSignal.any([signal, operation])),
      ({ name, href }) => {
        if (signal.aborted) return;
        const link = document.createElement("a");
        link.download = name;
        link.href = href;
        link.click();
      },
    );
  }

  if (!canExportDays(source)) return null;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2 text-(length:--work-note)">
      <Button
        size="sm"
        type="button"
        variant="outline"
        className="h-auto min-h-[36px] max-w-full whitespace-normal"
        disabled={download.busy || expired}
        onClick={save}
      >
        <Download />
        {download.busy ? "正在核对版本…" : "导出整月核对 CSV（kWh）"}
        {expired && "（请先重新核对）"}
      </Button>
      {download.failure && (
        <p role="alert" className="text-destructive w-full">
          未导出。{download.failure.message}
        </p>
      )}
    </div>
  );
}

type Result = {
  report: GridReport;
  data?: Reconciliation;
  error?: string;
  changed?: boolean;
  previous?: Comparison;
  asOf?: string;
  snapshot?: string;
};

export function GridReconciliation({
  report,
  query,
  unit,
  refresh,
}: {
  report?: GridReport;
  query: string;
  unit: Unit;
  refresh: () => void;
}) {
  const { station, role, month, actorId, update } = useStation();
  const menu = useMenuApplication();
  const [result, setResult] = useState<Result | undefined>(undefined);
  // 只对照同一查询下连续两次有效的合并读取。失败时撤下明细并清除对照值。
  const lastReading = useRef<{ sources: Reconciliation["sources"]; snapshot: string; summary: Comparison } | undefined>(
    undefined,
  );
  useEffect(() => {
    if (!report?.months.length) return;
    const controller = new AbortController();
    const { signal } = controller;
    void readGridReconciliation(station.id, month, report, query, (path) =>
      jsonRequest(role, stationPath(station.id, path), signal),
    ).then(
      ({ data, snapshot, asOf }) => {
        if (signal.aborted) return;
        const summary = readingSummary(data, asOf, snapshot);
        const previous = summary && lastReading.current;
        const changed =
          previous &&
          (previous.snapshot !== snapshot || previous.sources.some((value, index) => value !== data.sources[index]));
        lastReading.current = summary && snapshot ? { sources: data.sources, snapshot, summary } : undefined;
        setResult({
          report,
          data,
          changed,
          asOf,
          snapshot,
          previous: changed ? previous.summary : undefined,
        });
      },
      (error) => {
        if (signal.aborted) return;
        lastReading.current = undefined;
        setResult({ report, error: errorMessage(error) });
      },
    );
    return () => controller.abort();
  }, [station.id, role, month, report, query]);
  if (!report?.months.length) return null;
  const current = result?.report === report ? result : undefined;
  const data = current?.data;
  const actions = (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <ReportBasis label="核对口径">
        <p>发电和上网按各自已报实绩与当月正计划核对。只合计已填值，缺报留空，实报零保留。</p>
        <p>核对结果以查询时的数据为准，修订后需重新核对。</p>
        <p>工单按东八区报缺日统计。初报有值即计入，未填时只计已归档确认的最后一次补报。</p>
        <p>当天有工单且日报、工单损失均填全才计算差额。限电标记为是或限电量为正，且任一来源有正损失时计为同日。</p>
      </ReportBasis>
      {data && (
        <DailyDownload
          source={{
            role,
            actorId,
            stationId: station.id,
            month,
            query,
            grid: report,
            reading: { data, asOf: current.asOf, snapshot: current.snapshot },
          }}
        />
      )}
      <ViewHint text="重新核对">
        <Button
          type="button"
          size="icon-sm"
          aria-label="重新核对"
          variant="outline"
          disabled={!current}
          onClick={refresh}
        >
          <RefreshCw aria-hidden />
        </Button>
      </ViewHint>
    </div>
  );
  return (
    <section className="panel min-w-0 overflow-hidden" aria-label="月度电量分析与逐日核对">
      {!data && (
        <>
          <ReconciliationHeading unit={unit} actions={actions} pending />
          <Pending error={current?.error} reload={refresh} />
        </>
      )}
      {data && (
        <ReconciliationDetails
          actions={actions}
          data={data}
          unit={unit}
          changed={current.changed}
          previous={current.previous}
          asOf={current.asOf}
          snapshot={current.snapshot}
          trace={
            menu && pageFor("/dashboard/defects", menu.available)
              ? { stationId: station.id, locate: (id) => update({ recordDefectId: id }) }
              : undefined
          }
        />
      )}
    </section>
  );
}

function ReconciliationHeading({
  unit,
  asOf,
  actions,
  pending,
}: {
  unit: Unit;
  asOf?: string;
  actions?: ReactNode;
  pending?: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 py-1.5">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="panel-title">
          逐日核对 <span className="text-muted-foreground font-normal text-(length:--work-label)">{unit}</span>
        </h2>
        {!pending && (
          <p role="status" className="text-muted-foreground text-(length:--work-label) tabular-nums">
            {asOf ? (
              <>
                截至 <time dateTime={asOf}>{asOf.slice(0, 19).replace("T", " ")}</time>（东八区）
              </>
            ) : (
              "分次核对 · 各来源时间可能不同"
            )}
          </p>
        )}
      </div>
      {actions}
    </div>
  );
}

export function ReconciliationDetails({
  actions,
  data,
  unit,
  changed,
  previous,
  asOf,
  snapshot,
  trace,
}: {
  actions?: ReactNode;
  data: Reconciliation;
  trace?: TicketTrace;
  unit: Unit;
  changed?: boolean;
  previous?: Comparison;
  asOf?: string;
  snapshot?: string;
}) {
  return (
    <>
      <ReconciliationHeading unit={unit} actions={actions} asOf={asOf} />
      {changed && (
        <p role="status" className="px-4 pb-2 text-(--series-primary) text-(length:--work-body)">
          同月来源版本已变化，已更新明细。
        </p>
      )}
      {data.issues.length > 0 && (
        <p role="alert" className="text-destructive px-4 pb-2 text-(length:--work-body)">
          {data.issues.join(" ")}
        </p>
      )}
      {previous && changed && asOf && snapshot && !data.issues.length && (
        <LastReading previous={previous} data={data} unit={unit} />
      )}
      <DailyChecks data={data} unit={unit} trace={trace} />
      <PlanChecks data={data} unit={unit} />
      <MonthChecks data={data} unit={unit} />
      <div className="space-y-1.5 px-4 py-3 text-sm leading-6 tabular-nums @xl:px-5">
        <p>
          已报记录中，限电与故障同日 {data.overlap ?? "—"} 天 · 日报和工单均报损 {data.sharedLoss ?? "—"} 天
        </p>
        {data.ticketCount === undefined ? (
          <p>工单损失未核</p>
        ) : (
          <p>
            已填损失 {data.knownCount}/{data.ticketCount} 单 · 工单已填合计 {amount(data.ticketLoss, unit)} · 可逐日比较{" "}
            {data.paired} 天 · 日报减工单 {amount(data.lossDelta, unit)}
          </p>
        )}
        {data.differences.length > 0 && (
          <p className="font-medium">
            {data.higher.days > 0 && `日报高于工单 ${data.higher.days} 天（+${amount(data.higher.kwh, unit)} ${unit}）`}
            {data.higher.days > 0 && data.lower.days > 0 && " · "}
            {data.lower.days > 0 && `日报低于工单 ${data.lower.days} 天（${amount(data.lower.kwh, unit)} ${unit}）`}
            {data.lossDelta === 0 && "。正负差额相抵，请逐日核对。"}
          </p>
        )}
        {data.sharedLoss != null && data.sharedLoss > 0 && (
          <p className="text-muted-foreground text-(length:--work-label)">
            同日报损可能来自不同事件，不合并损失或加回实绩。
          </p>
        )}
      </div>
      <ReconciliationTrial key={snapshot} data={data} unit={unit} snapshot={asOf ? snapshot : undefined} />
    </>
  );
}
