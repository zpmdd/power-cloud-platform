import { useState } from "react";

import { CalendarDays, ChevronRight } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useResource } from "@/hooks/use-resource";
import { number } from "@/lib/power";

import { FileButton, MonthSelect } from "../../_components/controls";
import { useStation } from "../../_components/scope";
import { Pending } from "../../_components/state";
import { ReportDetails } from "./report-details";
import {
  type Breakdown,
  type Metric,
  measures,
  missingTicketFields,
  type Overview,
  type SafetyMetric,
  stationRows,
  unverifiedTicket,
} from "./report-metrics";
import { CompletionList } from "./report-tickets";
import { type Kind, type Report, safetyPath, weeksInMonth } from "./safety";

type ReportScope = {
  query: string;
  project: string;
  showStation: () => void;
  openRecord: (kind: Kind, id: string) => void;
};

function useOverview(report?: Report) {
  const { station, role } = useStation();
  const path = report ? safetyPath(station.id, `overview?from=${report.startDate}&to=${report.endDate}`) : null;
  const enhanced = useResource<Overview>(role, path ? `${path}&includeTicketDetails=1` : null);
  // 旧版只接受 from 和 to。权限、网络等其他错误直接显示。
  const unsupported = enhanced.error === "查询条件无效";
  const original = useResource<Overview>(role, unsupported ? path : null);
  const resource = unsupported ? original : enhanced;
  const result = resource.data;
  const mismatch =
    result &&
    (result.stationId !== station.id ||
      result.from !== report?.startDate ||
      result.to !== report.endDate ||
      !Array.isArray(result.events) ||
      !Array.isArray(result.inspections) ||
      !Array.isArray(result.tickets) ||
      result.tickets.some(
        (row) =>
          !row ||
          typeof row.date !== "string" ||
          row.date < result.from ||
          row.date > result.to ||
          (row.type !== "work" && row.type !== "operation"),
      ));
  const legacy = unsupported || (!mismatch && result?.tickets.some(missingTicketFields));
  return {
    data: mismatch ? undefined : result,
    legacy,
    unverified: !mismatch && result?.tickets.some(unverifiedTicket),
    error: mismatch ? "返回的站点、日期或明细与查询不符，请重试。" : resource.error,
    reload: enhanced.reload,
  };
}

type ReportOverview = ReturnType<typeof useOverview>;

function monthRange(month: string) {
  const [year, index] = month.split("-").map(Number);
  const end = new Date(Date.UTC(year, index, 0)).toISOString().slice(0, 10);
  return { start: `${month}-01`, end };
}

export function SafetyReport({
  report,
  week,
  changeWeek,
  ...scope
}: ReportScope & {
  report: ReturnType<typeof useResource<Report>>;
  week: string;
  changeWeek: (value: string) => void;
}) {
  const { month, station } = useStation();
  const weeks = weeksInMonth(month);
  const firstWeek = weeks.find((item) => item.start.startsWith(month)) ?? weeks[0];
  const data = report.data;
  const title = week ? "安全管理周报" : "安全管理月报";
  const range = week ? weeks.find((item) => item.value === week) : monthRange(month);
  const mismatch =
    data &&
    (!range ||
      data.stationId !== station.id ||
      data.periodType !== (week ? "week" : "month") ||
      data.period !== (week || month) ||
      data.startDate !== range.start ||
      data.endDate !== range.end);
  const overview = useOverview(scope.project || mismatch ? undefined : data);
  const exportQuery = scope.project || overview.legacy ? scope.query : `${scope.query}&includeTicketDetails=1`;
  const canExport = !!data && !mismatch && (!!scope.project || (!!overview.data && !overview.unverified));
  return (
    <section className="panel">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3 @xl:px-5">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="panel-title">{title}</h2>
          {data && !mismatch && (
            <span className="text-muted-foreground inline-flex items-center gap-1.5 text-xs tabular-nums">
              <CalendarDays className="size-3.5" />
              {data.startDate} 至 {data.endDate}
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="bg-muted flex rounded-lg p-0.5">
            <Button size="sm" variant={!week ? "outline" : "ghost"} aria-pressed={!week} onClick={() => changeWeek("")}>
              月报
            </Button>
            <Button
              size="sm"
              variant={week ? "outline" : "ghost"}
              aria-pressed={Boolean(week)}
              onClick={() => changeWeek(week || firstWeek.value)}
            >
              周报
            </Button>
          </div>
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
          <FileButton
            key={canExport ? exportQuery : "disabled"}
            path={safetyPath(station.id, `export?${exportQuery}`)}
            filename={`电力云平台-${station.id}-${title}-${week || month}-${scope.project ? "选定项目部" : "全站"}-虚构.csv`}
            disabled={!canExport}
          />
        </div>
      </div>
      {data && !mismatch ? (
        <ReportSummary key={scope.query} data={data} overview={overview} {...scope} />
      ) : (
        <Pending
          error={mismatch ? "报表的站点或周期与查询不符，无法核实统计范围，已停止展示和导出。" : report.error}
          reload={report.reload}
        />
      )}
    </section>
  );
}

function MetricButton({ metric, count, onClick }: { metric: Metric; count: number; onClick: () => void }) {
  const { title, date, unit } = measures[metric];
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      onClick={onClick}
      className="group hover:bg-muted/50 flex min-w-0 flex-col gap-1.5 px-4 py-3 text-left not-last:border-r focus-visible:-outline-offset-2 @max-4xl:nth-[-n+2]:border-b @max-4xl:nth-[2]:border-r-0 @xl:px-5"
    >
      <span className="flex w-full flex-wrap items-center justify-between gap-x-2 gap-y-1 text-[0.8125rem] font-medium">
        {title}
        <ChevronRight className="text-muted-foreground size-3.5 group-hover:text-(--series-primary)" />
      </span>
      <span className="text-muted-foreground flex w-full flex-wrap items-baseline gap-1.5 text-xs">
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
    <div className="grid grid-cols-2 @4xl:grid-cols-4">
      {(["events", "work", "operation", "patrols"] as const).map((metric) => (
        <MetricButton
          key={metric}
          metric={metric}
          count={groups[metric].length}
          onClick={() => view({ metric, rows: groups[metric] })}
        />
      ))}
      {overview.unverified && (
        <div
          role="alert"
          className="text-destructive col-span-full flex flex-wrap items-center gap-2 border-t px-4 py-2 text-xs @xl:px-5"
        >
          部分票据的状态或完成时间无法核实，已暂停报表导出。
          <Button size="sm" variant="outline" onClick={overview.reload}>
            重试
          </Button>
        </div>
      )}
      {overview.legacy && !overview.unverified && (
        <p role="status" className="text-muted-foreground col-span-full border-t px-4 py-2 text-xs @xl:px-5">
          当前概览接口未完整提供票据项目部、状态和完成时间，报表导出沿用原有列。
        </p>
      )}
      {!result.events.length && !result.tickets.length && !result.inspections.length && (
        <p role="status" className="text-muted-foreground col-span-full border-t px-4 py-2 text-xs @xl:px-5">
          本站本期没有可统计的事件、两票档案和巡检派发记录。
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
}: ReportScope & { data: Report; overview: ReportOverview }) {
  const [selected, select] = useState<Breakdown | undefined>(undefined);
  function view(metric: SafetyMetric) {
    select({ metric, count: data[metric] });
  }

  return (
    <>
      <div className="bg-muted/30 text-muted-foreground flex flex-wrap items-center justify-between gap-1 px-4 py-2 text-xs @xl:px-5">
        <h3 className="text-foreground font-medium [overflow-wrap:anywhere]">
          检查与隐患 · {project || "本站全部项目"}
        </h3>
        <span>按北京时间统计，点选指标查看明细</span>
      </div>
      <div className="grid grid-cols-2 @4xl:grid-cols-4">
        {(["inspectionCount", "hazardCount", "submissionCount", "closedCount"] as const).map((metric) => (
          <MetricButton key={metric} metric={metric} count={data[metric]} onClick={() => view(metric)} />
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-x-1 gap-y-1 border-t px-2 py-1.5 text-[0.8125rem] tabular-nums @xl:px-3">
        <Button variant="ghost" size="sm" aria-haspopup="dialog" onClick={() => view("openAtStart")}>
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
          onClick={() => view("openAtEnd")}
        >
          期末未销号 {number(data.openAtEnd)} 项<ChevronRight />
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className="ml-auto"
          aria-haspopup="dialog"
          onClick={() => view("returnCount")}
        >
          复查退回 {number(data.returnCount)} 次<ChevronRight />
        </Button>
      </div>
      <p className="text-muted-foreground px-4 pb-2.5 text-xs leading-relaxed @xl:px-5">
        退回按退回日统计，重新提交另计一次。未填项目部的检查和隐患只计入全站。
      </p>
      {project ? (
        <div className="text-muted-foreground flex flex-wrap items-center justify-between gap-2 border-t px-4 py-2 text-xs @xl:px-5">
          <span>事件、两票档案和巡检派发仅按全站统计，已从本项目部的报表和导出中排除。</span>
          <Button variant="outline" size="sm" onClick={showStation}>
            查看全站
          </Button>
        </div>
      ) : (
        <section className="border-t">
          <div className="bg-muted/30 text-muted-foreground flex flex-wrap items-center justify-between gap-1 px-4 py-2 text-xs @xl:px-5">
            <h3 className="text-foreground font-medium">本站概览 · 含无项目归属记录</h3>
            <span>报表和导出中的两票按归档日统计，含作废留档。无法据此判定审批结果或执行率。</span>
          </div>
          <StationOverview overview={overview} view={select} />
          <CompletionList report={data} />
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
            openRecord(kind, id);
          }}
        />
      )}
    </>
  );
}
