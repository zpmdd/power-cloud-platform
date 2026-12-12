import { CalendarDays, ClipboardCheck, FileCheck2, ListRestart, ShieldAlert } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { useResource } from "@/hooks/use-resource";
import { number } from "@/lib/power";

import { MonthSelect } from "../../_components/controls";
import { useStation } from "../../_components/scope";
import { Pending } from "../../_components/state";
import { type Report, weeksInMonth } from "./safety";

export function SafetyReport({
  report,
  week,
  changeWeek,
}: {
  report: ReturnType<typeof useResource<Report>>;
  week: string;
  changeWeek: (value: string) => void;
}) {
  const { month } = useStation();
  const weeks = weeksInMonth(month);
  const firstWeek = weeks.find((item) => item.start.startsWith(month)) ?? weeks[0];
  const data = report.data;
  return (
    <section className="panel">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3 @xl:px-5">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="panel-title">{week ? "安全管理周报" : "安全管理月报"}</h2>
          {data && (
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
        </div>
      </div>
      {data ? <ReportSummary data={data} /> : <Pending {...report} />}
    </section>
  );
}

function ReportSummary({ data }: { data: Report }) {
  const metrics = [
    { label: "执行检查", icon: ClipboardCheck, count: data.inspectionCount, unit: "次" },
    { label: "发现隐患", icon: ShieldAlert, count: data.hazardCount, unit: "项" },
    { label: "提交整改", icon: ListRestart, count: data.submissionCount, unit: "次" },
    { label: "复查销号", icon: FileCheck2, count: data.closedCount, unit: "项" },
  ];
  return (
    <>
      <dl className="grid grid-cols-2 @4xl:grid-cols-4">
        {metrics.map(({ label, icon: Icon, count, unit }) => (
          <div
            key={label}
            className="space-y-1.5 p-4 not-last:border-r @max-4xl:nth-[-n+2]:border-b @max-4xl:nth-[2]:border-r-0 @xl:px-5"
          >
            <dt className="text-muted-foreground flex items-center gap-2 text-[0.8125rem]">
              <Icon className="size-4" />
              {label}
            </dt>
            <dd className="flex flex-wrap items-baseline gap-1.5">
              <span className="text-[clamp(1.125rem,2.1cqi,1.75rem)] leading-tight font-semibold tracking-tight tabular-nums">
                {number(count)}
              </span>
              <span className="text-muted-foreground text-xs">{unit}</span>
            </dd>
          </div>
        ))}
      </dl>
      <div className="bg-muted/20 flex flex-wrap items-center justify-between gap-2 border-t px-4 py-3 text-[0.8125rem] tabular-nums @xl:px-5">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span>期初未销号 {number(data.openAtStart)}</span>
          <span>＋ 新增 {number(data.hazardCount)}</span>
          <span>− 销号 {number(data.closedCount)}</span>
          <strong className="font-semibold text-(--series-primary)">＝ 期末未销号 {number(data.openAtEnd)} 项</strong>
        </div>
        <span className={data.returnCount ? "text-destructive" : "text-muted-foreground"}>
          复查退回 {number(data.returnCount)} 次
        </span>
      </div>
      <p className="text-muted-foreground px-4 py-2.5 text-xs leading-relaxed @xl:px-5">
        仅统计安全检查和隐患。检查按实际检查日，隐患按发现日，提交、退回和销号按北京时间统计。重新提交会再次计数。
      </p>
    </>
  );
}
