import { type MouseEventHandler, useState } from "react";

import { CalendarDays, ChevronRight, Info } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { number } from "@/lib/power";

import { FileButton, MonthSelect } from "../../_components/controls";
import { restoreButtonFocus } from "../../_components/return-focus";
import { useStation } from "../../_components/scope";
import { Pending } from "../../_components/state";
import { inspectionScope } from "../../inspections/inspection";
import { RowInfo } from "../../organization/list-tools";
import { ReportDetails } from "./report-details";
import { type Breakdown, type Metric, measures, type SafetyMetric, stationRows } from "./report-metrics";
import { CompletionList } from "./report-tickets";
import { type Kind, type Report, safetyPath, weeksInMonth } from "./safety";
import type { useSafetyReport } from "./use-safety-report";

type ReportScope = {
  project: string;
  showStation: () => void;
  openRecord: (kind: Kind, id: string, trigger?: HTMLButtonElement) => void;
};

type ReportResource = ReturnType<typeof useSafetyReport>;
type ReportOverview = ReportResource["overview"];

export function restoreMetricFocus(trigger: HTMLButtonElement, originalQuery: string, currentQuery: string) {
  if (originalQuery === currentQuery) restoreButtonFocus(trigger);
}

// 限制文件名长度，替换路径符和控制字符。短版本号同时区分清理或截短后同名的项目部。
function reportFilename(stationId: string, title: string, period: string, project: string, version?: string) {
  const clean = (name: string, limit: number) =>
    Array.from(name.replace(/[<>:"/\\|?*\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "_"))
      .slice(0, limit)
      .join("");
  const scope = project ? `项目部「${clean(project, 24)}」` : "全站";
  return `电力云平台-${clean(stationId, 12)}-${title}-${period}-${scope}${version ? `-版本${version}` : ""}-虚构.csv`;
}

export function ReportPeriod({
  week,
  selectWeek,
  changeWeek,
}: {
  week: string;
  selectWeek: string;
  changeWeek: (value: string) => void;
}) {
  return (
    <div className="bg-muted flex gap-1 rounded-lg p-1">
      <Button size="sm" variant={!week ? "default" : "ghost"} aria-pressed={!week} onClick={() => changeWeek("")}>
        月报
      </Button>
      <Button
        size="sm"
        variant={week ? "default" : "ghost"}
        aria-pressed={Boolean(week)}
        onClick={() => changeWeek(week || selectWeek)}
      >
        周报
      </Button>
    </div>
  );
}

export function SafetyReport({
  periodInHeading = false,
  report,
  week,
  changeWeek,
  ...scope
}: ReportScope & {
  periodInHeading?: boolean;
  report: ReportResource;
  week: string;
  changeWeek: (value: string) => void;
}) {
  const { month, station } = useStation();
  const weeks = weeksInMonth(month);
  const firstWeek = weeks.find((item) => item.start.startsWith(month)) ?? weeks[0];
  const { data, snapshot, overview, query } = report;
  const version = snapshot?.slice(0, 12);
  const title = week ? "安全管理周报" : "安全管理月报";
  const exportQuery = scope.project ? query : `${query}&includeTicketDetails=1`;
  const path =
    snapshot && !overview.unverified ? safetyPath(station.id, `export?${exportQuery}&snapshot=${snapshot}`) : null;
  return (
    <section className="panel">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3 @xl:px-5">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="panel-title">{title}</h2>
          {data && (
            <span className="text-muted-foreground inline-flex items-center gap-1.5 text-sm tabular-nums">
              <CalendarDays className="size-3.5" />
              {data.startDate} 至 {data.endDate}
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!periodInHeading && <ReportPeriod week={week} selectWeek={firstWeek.value} changeWeek={changeWeek} />}
          <MonthSelect />
          {week && (
            <Select value={week} onValueChange={changeWeek}>
              <SelectTrigger aria-label="选择统计周">
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper" align="end">
                {weeks.map(({ value, start, end }) => (
                  <SelectItem key={value} value={value}>
                    {value} · {start.slice(5)} 至 {end.slice(5)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          {data && (
            <RowInfo label="汇总统计口径" icon={<Info aria-hidden />}>
              {version && <p>汇总版本 {version} · 导出时核对版本</p>}
              <p>退回按退回日统计，重新提交另计。未填项目部的检查和隐患仅计入全站汇总。</p>
              {!scope.project && <p>两票按归档日统计，含作废留档，不能据此判定审批结果或执行率。</p>}
            </RowInfo>
          )}
          <FileButton
            key={path ?? "disabled"}
            path={path ?? ""}
            filename={reportFilename(station.id, title, week || month, scope.project, version)}
            disabled={!path}
          />
        </div>
      </div>
      {data ? (
        <>
          {report.legacy && (
            <p role="status" className="border-b px-4 py-2 text-sm @xl:px-5">
              旧版服务无法核对版本，仅可查看统计和明细，暂不支持导出。
            </p>
          )}
          <ReportSummary key={query} data={data} query={query} overview={overview} {...scope} />
        </>
      ) : (
        <Pending error={report.error} reload={report.reload} />
      )}
    </section>
  );
}

function MetricButton({
  metric,
  count,
  onClick,
}: {
  metric: Metric;
  count: number;
  onClick: MouseEventHandler<HTMLButtonElement>;
}) {
  const { title, date, unit } = measures[metric];
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      onClick={onClick}
      className="group hover:bg-muted/50 flex min-w-0 flex-col gap-1.5 px-4 py-3 text-left not-last:border-r focus-visible:-outline-offset-2 @max-4xl:nth-[-n+2]:border-b @max-4xl:nth-[2]:border-r-0 @xl:px-5"
    >
      <span className="flex w-full flex-wrap items-center justify-between gap-x-2 gap-y-1 text-sm font-medium">
        {title}
        <ChevronRight className="text-muted-foreground size-3.5 group-hover:text-(--series-primary)" />
      </span>
      <span className="text-muted-foreground flex w-full flex-wrap items-baseline gap-1.5 text-sm">
        <span className="text-foreground text-[clamp(1.125rem,2cqi,1.5rem)] leading-tight font-semibold tracking-tight tabular-nums group-hover:text-(--series-primary)">
          {number(count)}
        </span>
        {unit}
        <span className="ml-auto">按{date}</span>
      </span>
    </button>
  );
}

function StationOverview({ overview, view }: { overview: ReportOverview; view: (target: Breakdown) => void }) {
  const result = overview.data;
  if (!result)
    return <Pending error={overview.error && `本站概览暂不可用，${overview.error}`} reload={overview.reload} />;
  const groups = stationRows(result);
  return (
    <div className="grid @sm:grid-cols-2 @4xl:grid-cols-4">
      {(["events", "work", "operation", "patrols"] as const).map((metric) => (
        <MetricButton
          key={metric}
          metric={metric}
          count={groups[metric].length}
          onClick={() => view({ metric, rows: groups[metric] })}
        />
      ))}
      <div className="text-muted-foreground col-span-full flex flex-wrap items-center justify-between gap-2 border-t px-4 py-2 text-sm tabular-nums @xl:px-5">
        <span>巡检按首次派发日统计 · {inspectionScope({ ...result.patrolCounts, total: groups.patrols.length })}</span>
        {groups.withdrawnPatrols.length > 0 && (
          <Button
            variant="outline"
            size="sm"
            aria-haspopup="dialog"
            onClick={() => view({ metric: "withdrawnPatrols", rows: groups.withdrawnPatrols })}
          >
            查看巡检撤派留存
            <ChevronRight />
          </Button>
        )}
      </div>
      {overview.unverified && (
        <div
          role="alert"
          className="text-destructive col-span-full flex flex-wrap items-center gap-2 border-t px-4 py-2 text-sm @xl:px-5"
        >
          部分票据的状态或完成时间无法核实，已暂停报表导出。
          <Button size="sm" variant="outline" onClick={overview.reload}>
            重试
          </Button>
        </div>
      )}
      {overview.legacy && !overview.unverified && (
        <p role="status" className="text-muted-foreground col-span-full border-t px-4 py-2 text-sm @xl:px-5">
          旧版概览未完整提供票据项目部、状态和完成时间，缺失字段按未提供列示。
        </p>
      )}
      {!result.events.length && !result.tickets.length && !groups.patrols.length && !groups.withdrawnPatrols.length && (
        <p role="status" className="text-muted-foreground col-span-full border-t px-4 py-2 text-sm @xl:px-5">
          本站本期未列出事件、两票档案和有效巡检单。
        </p>
      )}
    </div>
  );
}

function ReportSummary({
  data,
  project,
  showStation,
  openRecord,
  query,
  overview,
}: ReportScope & { data: Report; query: string; overview: ReportOverview }) {
  const [selected, select] = useState<Breakdown & { trigger?: HTMLButtonElement }>();
  function view(metric: SafetyMetric): MouseEventHandler<HTMLButtonElement> {
    return (event) => select({ metric, count: data[metric], trigger: event.currentTarget });
  }

  return (
    <>
      <div className="bg-muted/30 text-muted-foreground flex flex-wrap items-center justify-between gap-1 px-4 py-2 text-sm @xl:px-5">
        <h3 className="text-foreground font-medium [overflow-wrap:anywhere]">
          检查与隐患 · {project ? `项目部「${project}」` : "本站全部项目"}
        </h3>
        <span>北京时间</span>
      </div>
      <div className="grid @sm:grid-cols-2 @4xl:grid-cols-4">
        {(["inspectionCount", "hazardCount", "submissionCount", "closedCount"] as const).map((metric) => (
          <MetricButton key={metric} metric={metric} count={data[metric]} onClick={view(metric)} />
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-x-1 gap-y-1 border-t px-2 py-1.5 text-sm tabular-nums @xl:px-3">
        <Button variant="ghost" size="sm" aria-haspopup="dialog" onClick={view("openAtStart")}>
          期初未销号 {number(data.openAtStart)}
        </Button>
        <span>
          ＋ 新增 {number(data.hazardCount)} − 销号 {number(data.closedCount)} ＝
        </span>
        <Button
          variant="ghost"
          size="sm"
          className="text-(--series-primary)"
          aria-haspopup="dialog"
          onClick={view("openAtEnd")}
        >
          期末未销号 {number(data.openAtEnd)} 项<ChevronRight />
        </Button>
        <Button variant="ghost" size="sm" className="ml-auto" aria-haspopup="dialog" onClick={view("returnCount")}>
          复查退回 {number(data.returnCount)} 次<ChevronRight />
        </Button>
      </div>
      {project ? (
        <div className="text-muted-foreground flex flex-wrap items-center justify-between gap-2 border-t px-4 py-2 text-sm @xl:px-5">
          <span>本项汇总与导出不含事件、两票或巡检派发。</span>
          <Button variant="outline" size="sm" onClick={showStation}>
            查看全站
          </Button>
        </div>
      ) : (
        <section className="border-t">
          <div className="bg-muted/30 text-muted-foreground flex flex-wrap items-center justify-between gap-1 px-4 py-2 text-sm @xl:px-5">
            <h3 className="text-foreground font-medium">本站概览 · 含无项目归属记录</h3>
            <CompletionList report={data} />
          </div>
          <StationOverview overview={overview} view={select} />
        </section>
      )}
      {selected && (
        <ReportDetails
          target={selected}
          report={data}
          project={project}
          query={query}
          close={() => select(undefined)}
          openRecord={(kind, id) => {
            select(undefined);
            openRecord(kind, id, selected.trigger);
          }}
        />
      )}
    </>
  );
}
