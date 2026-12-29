import { type ReactNode, type Ref, useImperativeHandle, useState } from "react";

import { Download } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useOperation, useResource } from "@/hooks/use-resource";
import { download, isSnapshot, stationPath } from "@/lib/api";

import { useStation } from "../_components/scope";
import { Empty, Failure, Pending } from "../_components/state";
import { Choice } from "./controls";
import { DailyHistoryButton } from "./daily-history";
import { DailyTable } from "./daily-range-table";
import { dailyTimeNote, type TimesByDate } from "./daily-times";
import type { Reading, Target, Unit } from "./metering";

export const limitOptions = { all: "全部限电状态", true: "限电", false: "未限电", null: "未填状态" };
type Limit = keyof typeof limitOptions;
export type Filters = { startDate: string; endDate: string; limit: Limit };
export type DailyResult = { stationId: string; startDate: string; endDate: string; days: Reading[]; snapshot?: string };

function calendarDay(value: string) {
  if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return null;
  const day = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(day.getTime()) && day.toISOString().startsWith(value) ? day.getTime() : null;
}

export function rangeError({ startDate, endDate }: Filters): string | null {
  if (!startDate || !endDate) return "请同时填写起始和结束日报日期。";
  const start = calendarDay(startDate);
  const end = calendarDay(endDate);
  if (start === null || end === null) return "请填写有效日期，年份限 1000 至 9999。";
  if (start > end) return "起始日期不能晚于结束日期。";
  if ((end - start) / 86400000 + 1 > 366) return "本机单次查询最多 366 个自然日，含起止两天。";
  return null;
}

export function queryFor({ startDate, endDate, limit }: Filters) {
  const params = new URLSearchParams({ startDate, endDate });
  if (limit !== "all") params.set("curtailed", limit);
  return params.toString();
}

export function matches(result: DailyResult | null, stationId: string, { startDate, endDate, limit }: Filters) {
  return (
    result?.stationId === stationId &&
    result.startDate === startDate &&
    result.endDate === endDate &&
    Array.isArray(result.days) &&
    result.days.every(
      (day, index, days) =>
        calendarDay(day.date) !== null &&
        day.date >= startDate &&
        day.date <= endDate &&
        (index === 0 || day.date > days[index - 1].date) &&
        (limit === "all" || String(day.limited) === limit),
    )
  );
}

type TimeReport = { stationId: string; snapshot: string; times: TimesByDate };

export function useDailyTimes(query: string, snapshot?: string) {
  const { role, station } = useStation();
  const path = isSnapshot(snapshot)
    ? stationPath(station.id, `metering/daily/times?${query}&snapshot=${snapshot}`)
    : null;
  const { data, error, errorStatus } = useResource<TimeReport>(role, path);
  const times = data?.stationId === station.id && data.snapshot === snapshot ? data.times : undefined;
  const loading = Boolean(path && data === undefined && !error);
  return { times, loading, conflict: errorStatus === 409 || (data !== undefined && !times) };
}

type DailyExportProps = {
  timing: ReturnType<typeof useDailyTimes>;
  unit: Unit;
  snapshot?: string;
  empty: boolean;
  refresh: () => void;
} & ({ month: string } | { filters: Filters });

export function DailyExport(props: DailyExportProps) {
  const { station, role } = useStation();
  const { busy, failure, execute } = useOperation({ readOnly: true });
  const { unit, snapshot, empty, refresh, timing } = props;
  const wholeMonth = "month" in props;
  const ready = isSnapshot(snapshot);
  const disabled = busy || !ready || timing.loading || timing.conflict || (wholeMonth && empty);
  function save() {
    if (disabled) return;
    const query = wholeMonth ? `month=${props.month}` : queryFor(props.filters);
    const scale = unit === "万 kWh" ? "wan" : "kwh";
    const extra = timing.times ? "&includeTimes=1" : "";
    const path = stationPath(station.id, `metering/daily/export?${query}&unit=${scale}&snapshot=${snapshot}${extra}`);
    const name = wholeMonth
      ? `${props.month}-合并生产日报`
      : `生产日报-${props.filters.startDate}至${props.filters.endDate}-${limitOptions[props.filters.limit]}`;
    const filename = `电力云平台-${station.id}-${name}-${unit}.csv`;
    void execute(
      (signal) => download(role, path, signal, filename),
      () => toast.success(`已请求下载 ${filename}`),
    );
  }
  const rangeLabel = empty ? "导出空表 CSV" : "导出区间 CSV";
  const label = wholeMonth ? "导出整月合并日报 CSV" : rangeLabel;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        size="sm"
        variant={wholeMonth ? "default" : "outline"}
        onClick={save}
        disabled={disabled}
        title={wholeMonth ? "导出本站整月全部日报，包含未选中的日期和限电状态" : undefined}
      >
        <Download />
        {busy ? "正在导出…" : label}
      </Button>
      {!ready && (
        <p role="status" className="text-muted-foreground text-xs">
          当前服务无法核对查询结果的版本，暂不能导出{wholeMonth ? "整月" : "区间"}日报。
        </p>
      )}
      {timing.loading && (
        <span role="status" className="text-xs">
          正在读取填报时刻…
        </span>
      )}
      {timing.conflict ? (
        <Button size="sm" variant="outline" onClick={refresh}>
          日报已更新，刷新列表
        </Button>
      ) : (
        ready &&
        !timing.loading &&
        !timing.times && (
          <span role="status" className="text-muted-foreground text-xs">
            暂未取得填报时刻，导出仅含原有列。
          </span>
        )
      )}
      <Failure failure={failure} onRefresh={refresh} />
    </div>
  );
}

type Props = {
  heading: ReactNode;
  reloadRange: Ref<() => void>;
  month: string;
  calendarDays: number;
  unit: Unit;
  open: (target: Target) => void;
};

export function DailyRange({ heading, month, calendarDays, unit, open, reloadRange }: Props) {
  const { station, role } = useStation();
  const initial: Filters = { startDate: `${month}-01`, endDate: `${month}-${calendarDays}`, limit: "all" };
  const [filters, setFilters] = useState(initial);
  const [submitted, setSubmitted] = useState(true);
  const error = rangeError(filters);
  const query = submitted && !error ? queryFor(filters) : "";
  const result = useResource<DailyResult | null>(
    role,
    query ? stationPath(station.id, `metering/daily?${query}`) : null,
  );
  // 页头刷新只重读已提交的区间，保留日期和限电条件。保存后仍走原来的月报回读。
  useImperativeHandle(reloadRange, () => result.reload);
  const mismatch = result.data !== undefined && !matches(result.data, station.id, filters);
  const days = mismatch ? undefined : result.data?.days;
  const timing = useDailyTimes(query, mismatch ? undefined : result.data?.snapshot);
  function change(patch: Partial<Filters>) {
    setFilters({ ...filters, ...patch });
    setSubmitted(false);
  }
  function search() {
    if (error) return;
    setSubmitted(true);
    result.reload();
  }
  return (
    <section className="panel overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 @xl:px-5">
        {heading}
        <span className="text-muted-foreground text-xs">
          按北京时间的日报日期查询，可跨月、跨年，含首尾最多 366 天。
        </span>
      </div>
      <form
        className="flex flex-wrap items-end justify-end gap-2 border-t p-4"
        onSubmit={(event) => {
          event.preventDefault();
          search();
        }}
      >
        <div data-energy-fields="range">
          {(["startDate", "endDate"] as const).map((key) => (
            <div key={key} data-energy-field="">
              <Label htmlFor={`daily-${key}`}>{key === "startDate" ? "起始日期" : "结束日期"}</Label>
              <Input
                id={`daily-${key}`}
                type="date"
                min="1000-01-01"
                max="9999-12-31"
                required
                value={filters[key]}
                onChange={(event) => change({ [key]: event.target.value })}
                aria-invalid={Boolean(error)}
                aria-describedby={error ? "daily-range-error" : undefined}
              />
            </div>
          ))}
          <div data-energy-field="">
            <span>限电状态</span>
            <Choice
              label="筛选区间限电状态"
              options={limitOptions}
              value={filters.limit}
              change={(value) => change({ limit: value as Limit })}
            />
          </div>
        </div>
        <Button type="submit" disabled={Boolean(error)}>
          查询
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            setFilters(initial);
            setSubmitted(true);
            result.reload();
          }}
        >
          重置为当月
        </Button>
      </form>
      {error && (
        <p id="daily-range-error" role="alert" className="text-destructive px-4 pb-3 text-sm @xl:px-5">
          {error}
        </p>
      )}
      {!error && !submitted && <Empty>条件已修改，请点击查询查看区间日报。</Empty>}
      {query && !days && (
        <Pending
          error={
            mismatch
              ? "返回的站点、日期或限电状态与查询不符，请重新加载。"
              : result.error && `${result.error} 可重试或切回当月查看。`
          }
          reload={result.reload}
        />
      )}
      {days && (
        <>
          <div className="text-muted-foreground flex flex-wrap items-center justify-between gap-2 border-t px-4 py-2 text-xs @xl:px-5">
            <div className="space-y-1">
              <p className="text-foreground font-medium tabular-nums">
                {filters.startDate} 至 {filters.endDate} · {limitOptions[filters.limit]} · {days.length} 条 · {unit}
              </p>
              <p>{dailyTimeNote}</p>
              <p>缺报显示为“—”，实报零值保留。两种日报都未报的日期不列出，限电状态按填报值筛选。</p>
              {role === "operator" && days.length > 0 && (
                <p>补录和修订以行内日期为准，保存后返回 {month} 的日报列表。</p>
              )}
            </div>
            <DailyHistoryButton startDate={filters.startDate} endDate={filters.endDate} unit={unit} />
            <DailyExport
              key={query + unit}
              filters={filters}
              snapshot={result.data?.snapshot}
              timing={timing}
              unit={unit}
              empty={!days.length}
              refresh={result.reload}
            />
          </div>
          {days.length ? (
            <DailyTable times={timing.times} rows={days} unit={unit} open={open} refresh={result.reload} />
          ) : (
            <Empty>
              {filters.limit === "all" ? "该站在此区间暂无日报" : "没有符合当前限电状态的日报"}。
              {isSnapshot(result.data?.snapshot) && "导出仅含表头。"}
            </Empty>
          )}
        </>
      )}
    </section>
  );
}
