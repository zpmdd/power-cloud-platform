import { useState } from "react";

import Link from "next/link";

import { ArrowUpRight, Download, History, PencilLine, Plus } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { useOperation } from "@/hooks/use-resource";
import { download, stationPath } from "@/lib/api";

import { useStation } from "../_components/scope";
import { Empty, Failure } from "../_components/state";
import { Choice, CsvButton } from "./controls";
import { DailyDetail } from "./daily-detail";
import { amount, decimal, flag, type Monthly, type Reading, type Target, type Unit } from "./metering";

export function Daily({
  data,
  unit,
  open,
  refresh,
}: {
  data: Monthly;
  unit: Unit;
  open: (target: Target) => void;
  refresh: () => void;
}) {
  const { role, station } = useStation();
  const { busy, failure, execute } = useOperation();
  const [detail, setDetail] = useState<Reading>();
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
        <div className="flex flex-wrap items-baseline gap-2">
          <h2 className="panel-title">生产日报</h2>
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
          <Choice
            label="筛选限电状态"
            value={limit}
            change={setLimit}
            options={{ all: "全部限电状态", true: "限电", false: "未限电", null: "未填状态" }}
          />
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
        <div className="overflow-x-auto">
          <table className="data-table" aria-label={`生产日报，单位${unit}`}>
            <thead>
              <tr>
                <th>日期</th>
                <th className="text-right">发电量</th>
                <th className="text-right">上网电量</th>
                <th className="text-right">下网电量</th>
                <th className="text-right">综合厂用</th>
                <th>限电状态</th>
                <th className="text-right">限电量</th>
                <th className="text-right">故障损失</th>
                <th>独立日报版本</th>
                <th className="text-right">操作</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.date}>
                  <td className="font-medium">
                    <button
                      type="button"
                      className="text-(--series-primary) underline-offset-4 hover:underline"
                      aria-label={`查看 ${row.date} 生产日报`}
                      onClick={() => setDetail(row)}
                    >
                      {row.date}
                    </button>
                  </td>
                  <td className="text-right">
                    {amount(row.generationKwh, unit)}
                    {row.generationVersion !== null && row.generationVersion > 1 && (
                      <span className="text-muted-foreground ml-1 text-xs">V{row.generationVersion}</span>
                    )}
                  </td>
                  <td className="text-right font-medium">{amount(row.exportKwh, unit)}</td>
                  <td className="text-right">{amount(row.importKwh, unit)}</td>
                  <td className="text-right">{amount(row.auxiliaryKwh, unit)}</td>
                  <td className={row.limited ? "font-medium text-(--series-primary)" : "text-muted-foreground"}>
                    {flag(row.limited)}
                  </td>
                  <td className="text-right">{amount(row.curtailedKwh, unit)}</td>
                  <td className="text-right">{amount(row.faultLossKwh, unit)}</td>
                  <td className="text-muted-foreground">{row.version === null ? "—" : `V${row.version}`}</td>
                  <td className="text-right">
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={`${row.date} 生产日报详情与修订记录`}
                      onClick={() => setDetail(row)}
                    >
                      <History />
                      详情与记录
                    </Button>
                    {role === "operator" && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-(--series-primary)"
                        aria-label={row.date + (row.version === null ? " 补录日报" : " 修订日报")}
                        onClick={() =>
                          open({ kind: "daily", version: row.version, period: row.date, values: row, history: false })
                        }
                      >
                        <PencilLine />
                        {row.version === null ? "补录" : "修订"}
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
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
      {detail && <DailyDetail row={detail} unit={unit} close={() => setDetail(undefined)} refresh={refresh} />}
    </section>
  );
}
