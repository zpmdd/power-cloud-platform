import { useState } from "react";

import Link from "next/link";

import { ArrowUpRight, History, PencilLine, Plus } from "lucide-react";

import { Button } from "@/components/ui/button";

import { useStation } from "../_components/scope";
import { Empty } from "../_components/state";
import { Choice, CsvButton } from "./controls";
import { amount, decimal, flag, type Monthly, type Reading, type Target, type Unit } from "./metering";

export function Daily({ data, unit, open }: { data: Monthly; unit: Unit; open: (target: Target) => void }) {
  const { role } = useStation();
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

  function show(record: Reading, history: boolean) {
    open({ kind: "daily", version: record.version, period: record.date, values: record, history });
  }

  return (
    <section className="panel overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 @xl:px-5">
        <div className="flex flex-wrap items-baseline gap-2">
          <h2 className="panel-title">生产日报</h2>
          <span className="text-muted-foreground text-xs">
            {rows.length} 条 · {unit}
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
          <CsvButton
            name={`${data.month}-生产日报`}
            headers={[
              "日期",
              `发电量（${unit}）`,
              `上网电量（${unit}）`,
              `下网电量（${unit}）`,
              `综合厂用电量（${unit}）`,
              "限电状态",
              `限电量（${unit}）`,
              `故障损失电量（${unit}）`,
              "发电版本",
              "独立日报版本",
            ]}
            rows={rows.map((row) => [
              row.date,
              decimal(row.generationKwh, unit),
              decimal(row.exportKwh, unit),
              decimal(row.importKwh, unit),
              decimal(row.auxiliaryKwh, unit),
              flag(row.limited),
              decimal(row.curtailedKwh, unit),
              decimal(row.faultLossKwh, unit),
              row.generationVersion,
              row.version,
            ])}
          />
        </div>
      </div>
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
                <th>版本</th>
                <th className="text-right">操作</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.date}>
                  <td className="font-medium">{row.date}</td>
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
                    {row.version !== null && (
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={`${row.date} 电量日报记录`}
                        onClick={() => show(row, true)}
                      >
                        <History />
                        记录
                      </Button>
                    )}
                    {role === "operator" && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-(--series-primary)"
                        aria-label={row.date + (row.version === null ? " 补录日报" : " 修订日报")}
                        onClick={() => show(row, false)}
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
    </section>
  );
}
