import { type ReactNode, useState } from "react";

import Link from "next/link";

import { ArrowUpRight, Download, Plus } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { useOperation } from "@/hooks/use-resource";
import { download, stationPath } from "@/lib/api";

import { useStation } from "../_components/scope";
import { Empty, Failure } from "../_components/state";
import { Choice, CsvButton } from "./controls";
import { DailyRange, limitOptions } from "./daily-range";
import { DailyTable } from "./daily-range-table";
import { decimal, flag, type Monthly, type Target, type Unit } from "./metering";

type Props = {
  data: Monthly;
  unit: Unit;
  open: (target: Target) => void;
  refresh: () => void;
};

export function Daily(props: Props) {
  const [range, setRange] = useState(false);
  const heading = (
    <div className="flex flex-wrap items-center gap-3">
      <h2 className="panel-title">生产日报</h2>
      <fieldset className="bg-muted flex gap-1 rounded-lg p-1" aria-label="日报查询方式">
        <Button size="sm" variant={range ? "ghost" : "outline"} aria-pressed={!range} onClick={() => setRange(false)}>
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
      heading={heading}
      month={props.data.month}
      calendarDays={props.data.calendarDays}
      unit={props.unit}
      open={props.open}
    />
  ) : (
    <MonthDaily {...props} heading={heading} />
  );
}

function MonthDaily({ data, unit, open, refresh, heading }: Props & { heading: ReactNode }) {
  const { role, station } = useStation();
  const { busy, failure, execute } = useOperation();
  const [day, setDay] = useState("all");
  const [limit, setLimit] = useState("all");
  const dates = Array.from({ length: data.calendarDays }, (_, i) => `${data.month}-${String(i + 1).padStart(2, "0")}`);
  const existing = new Set(data.days.filter((record) => record.version !== null).map((record) => record.date));
  const available = dates.filter((date) => !existing.has(date));
  const [selected, setSelected] = useState("");
  const selectedDate = available.includes(selected) ? selected : available[0];
  const rows = data.days.filter(
    (row) => (day === "all" || row.date === day) && (limit === "all" || String(row.limited) === limit),
  );

  function exportMonth() {
    const scale = unit === "万 kWh" ? "wan" : "kwh";
    const path = stationPath(station.id, `metering/daily/export?month=${data.month}&unit=${scale}`);
    const filename = `电力云平台-${station.id}-${data.month}-合并生产日报-${unit}.csv`;
    void execute(
      (signal) => download(role, path, signal, filename),
      () => toast.success(`已请求下载 ${filename}`),
    );
  }

  return (
    <section className="panel overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 @xl:px-5">
        <div className="flex flex-wrap items-center gap-2">
          {heading}
          <span className="text-muted-foreground text-xs">
            {rows.length} / {data.days.length} 条 · {unit}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Choice
            label="筛选日报日期"
            value={day}
            change={setDay}
            options={{ all: "全部日期", ...Object.fromEntries(data.days.map((record) => [record.date, record.date])) }}
          />
          <Choice label="筛选限电状态" value={limit} change={setLimit} options={limitOptions} />
          {(day !== "all" || limit !== "all") && (
            <CsvButton
              name={`${data.month}-生产日报筛选`}
              label="导出筛选 CSV"
              headers={[
                "日期",
                `发电量（${unit}）`,
                `上网电量（${unit}）`,
                `下网电量（${unit}）`,
                `综合厂用电量（${unit}）`,
                "限电状态",
                `限电量（${unit}）`,
                `故障损失电量（${unit}）`,
                "发电日报版本",
                "独立电量日报版本",
              ]}
              rows={rows.map((row) => [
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
              ])}
            />
          )}
          <Button
            size="sm"
            onClick={exportMonth}
            disabled={busy || !data.days.length}
            title="导出本站整月全部日报，包含未选中的日期和限电状态"
          >
            <Download />
            {busy ? "正在导出…" : "导出整月合并日报 CSV"}
          </Button>
        </div>
      </div>
      <Failure failure={failure} />
      <div className="text-muted-foreground flex flex-wrap items-center justify-between gap-2 border-t px-4 py-2 text-xs @xl:px-5">
        <span>
          独立日报已报 {existing.size} / {data.calendarDays} 天。留空为缺报，实报为零显示数值。
        </span>
        <Button size="sm" variant="ghost" asChild className="text-(--series-primary)">
          <Link href="/dashboard/daily">
            发电量与修订记录
            <ArrowUpRight />
          </Link>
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
        <DailyTable rows={rows} unit={unit} open={open} refresh={refresh} />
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
