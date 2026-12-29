import { type ReactNode, type Ref, useState } from "react";

import { ArrowUpRight, Plus } from "lucide-react";

import { Button } from "@/components/ui/button";

import { useStation } from "../_components/scope";
import { Empty } from "../_components/state";
import { WorkspaceLink } from "../_components/workspace/workspace";
import { Choice, CsvButton } from "./controls";
import { detailLabel, lossKeys } from "./daily-details";
import { DailyHistoryButton } from "./daily-history";
import { DailyExport, DailyRange, limitOptions, useDailyTimes } from "./daily-range";
import { DailyTable } from "./daily-range-table";
import { DailyBasis, timeLabels, timeValues } from "./daily-times";
import { availableDays, decimal, flag, type Monthly, type Target, type Unit } from "./metering";

type Props = {
  data: Monthly;
  unit: Unit;
  open: (target: Target) => void;
  refresh: () => void;
};

type RangeRefresh = { reloadRange: Ref<() => void> };

export function Daily({ data, ...props }: Omit<Props, "data"> & { data?: Monthly | null } & RangeRefresh) {
  // 仅保留筛选值，重读期间不展示旧日报，也不保留旧的补录目标。
  const [day, setDay] = useState("all");
  const [limit, setLimit] = useState("all");
  if (!data) return null;
  return <DailyContent {...props} data={data} filters={{ day, setDay, limit, setLimit }} />;
}

type DayFilters = { day: string; setDay: (value: string) => void; limit: string; setLimit: (value: string) => void };

function DailyContent({ filters, reloadRange, ...props }: Props & RangeRefresh & { filters: DayFilters }) {
  const [range, setRange] = useState(false);
  const heading = (
    <div className="flex flex-wrap items-center gap-3">
      <fieldset className="bg-muted flex gap-1 rounded-lg p-1" aria-label="日报查询方式">
        <Button
          size="sm"
          variant={range ? "ghost" : "outline"}
          aria-pressed={!range}
          onClick={() => {
            if (range) props.refresh();
            setRange(false);
          }}
        >
          当月
        </Button>
        <Button size="sm" variant={range ? "outline" : "ghost"} aria-pressed={range} onClick={() => setRange(true)}>
          日期区间
        </Button>
      </fieldset>
    </div>
  );
  return range ? (
    <DailyRange
      reloadRange={reloadRange}
      heading={heading}
      month={props.data.month}
      calendarDays={props.data.calendarDays}
      unit={props.unit}
      open={props.open}
    />
  ) : (
    <MonthDaily {...props} filters={filters} heading={heading} />
  );
}

function MonthDaily({
  data,
  unit,
  open,
  refresh,
  heading,
  filters,
}: Props & { heading: ReactNode; filters: DayFilters }) {
  const { role } = useStation();
  const timing = useDailyTimes(`month=${data.month}`, data.snapshot);
  const { day, setDay, limit, setLimit } = filters;
  const dates = { startDate: `${data.month}-01`, endDate: `${data.month}-${data.calendarDays}` };
  const available = availableDays(dates, data.days);
  const [selected, setSelected] = useState("");
  const selectedDate = available.includes(selected) ? selected : available[0];
  const rows = data.days.filter(
    (row) => (day === "all" || row.date === day) && (limit === "all" || String(row.limited) === limit),
  );
  const losses = rows.some((row) => lossKeys.some((key) => row.details?.[key] != null)) ? lossKeys : [];

  return (
    <section className="panel overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 @xl:px-5">
        <div className="flex flex-wrap items-center gap-2">
          {heading}
          <span className="text-muted-foreground text-sm tabular-nums">
            {rows.length} / {data.days.length} 条 · {unit}
          </span>
          <DailyBasis>
            <p>整月导出包含本站当月全部日报，不受日期和限电筛选影响。</p>
          </DailyBasis>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Choice
            label="筛选日报日期"
            value={day}
            change={setDay}
            options={{
              all: "全部日期",
              ...Object.fromEntries(data.days.map((record) => [record.date, record.date])),
              ...(day !== "all" && !data.days.some((row) => row.date === day) ? { [day]: `${day}（缺报）` } : {}),
            }}
          />
          <Choice label="筛选限电状态" value={limit} change={setLimit} options={limitOptions} />
          <DailyHistoryButton {...dates} initial={day === "all" ? selectedDate : day} unit={unit} />
          {(day !== "all" || limit !== "all") && (
            <CsvButton
              name={`${data.month}-生产日报筛选`}
              label="导出筛选 CSV"
              headers={[
                "填报日期（日报所属日，东八区）",
                `发电量（${unit}）`,
                `上网电量（${unit}）`,
                `下网电量（${unit}）`,
                `综合厂用电量（${unit}）`,
                "限电状态",
                `限电量（${unit}）`,
                `故障损失电量（${unit}）`,
                "发电日报版本",
                "独立电量日报版本",
                ...losses.map((key) => detailLabel(key, unit)),
                ...(timing.times ? Object.values(timeLabels) : []),
              ]}
              rows={(timing.loading || timing.conflict ? [] : rows).map((row) => [
                row.date,
                decimal(row.generationKwh, unit),
                decimal(row.exportKwh, unit),
                decimal(row.importKwh, unit),
                decimal(row.auxiliaryKwh, unit),
                row.limited === null ? "" : flag(row.limited),
                decimal(row.curtailedKwh, unit),
                decimal(row.faultLossKwh, unit),
                row.generationVersion,
                row.version,
                ...losses.map((key) => decimal(row.details?.[key] ?? null, unit)),
                ...(timing.times ? timeValues(timing.times[row.date]) : []),
              ])}
            />
          )}
          <DailyExport
            key={`${day}:${limit}:${unit}`}
            month={data.month}
            snapshot={data.snapshot}
            timing={timing}
            unit={unit}
            empty={!data.days.length}
            refresh={refresh}
          />
        </div>
      </div>
      <div className="text-muted-foreground flex flex-wrap items-center justify-between gap-2 border-t px-4 py-2 text-sm @xl:px-5">
        <span className="tabular-nums">
          独立日报已报 {data.calendarDays - available.length} / {data.calendarDays} 天
        </span>
        <Button size="sm" variant="ghost" asChild className="text-(--series-primary)">
          <WorkspaceLink href="/dashboard/daily">
            发电量与修订记录
            <ArrowUpRight />
          </WorkspaceLink>
        </Button>
        {role === "operator" && selectedDate && (
          <div className="flex flex-wrap items-center gap-2">
            <Choice
              label="选择补录日期"
              value={selectedDate}
              change={setSelected}
              options={Object.fromEntries(available.map((date) => [date, date]))}
            />
            <Button
              size="sm"
              onClick={() => open({ kind: "daily", period: selectedDate, version: null, values: {}, history: false })}
            >
              <Plus />
              补录日报
            </Button>
          </div>
        )}
      </div>
      {rows.length ? (
        <DailyTable times={timing.times} rows={rows} unit={unit} open={open} refresh={refresh} />
      ) : (
        <Empty>
          {data.days.length ? "没有符合当前筛选的日报" : "该站当月暂无日报"}
          {data.days.length > 0 && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setDay("all");
                setLimit("all");
              }}
            >
              清除筛选
            </Button>
          )}
        </Empty>
      )}
    </section>
  );
}
