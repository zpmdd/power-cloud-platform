import { useState } from "react";

import { ArrowRight } from "lucide-react";

import { Button } from "@/components/ui/button";

import { Empty } from "../_components/state";
import { EnergyChart, ReportBasis } from "../reports/energy-chart";
import { Choice, CsvButton, PlanActions } from "./controls";
import {
  amount,
  type Kind,
  kinds,
  type Monthly,
  monthlyCsvRows,
  rate,
  type Target,
  types,
  type Unit,
} from "./metering";

export function DailyTrend({
  data,
  unit,
  kind,
}: {
  data: Pick<Monthly, "days" | "month" | "calendarDays">;
  unit: Unit;
  kind: Kind;
}) {
  const readings = new Map(data.days.map((day) => [day.date, day[`${kind}Kwh`]]));
  return (
    <EnergyChart
      title={`${types[kind]}日趋势`}
      kind="line"
      unit={unit}
      series={["实绩"]}
      data={Array.from({ length: data.calendarDays }, (_, i) => {
        const label = `${data.month}-${String(i + 1).padStart(2, "0")}`;
        return { label, values: [readings.get(label) ?? null] };
      })}
    />
  );
}

export function MonthReport({
  data,
  unit,
  kind,
  choose,
  open,
  daily,
}: {
  data?: Monthly | null;
  unit: Unit;
  kind: Kind;
  choose: (value: Kind) => void;
  open: (target: Target) => void;
  daily: () => void;
}) {
  const [progress, setProgress] = useState("all");
  if (!data) return null;
  const rows = kinds.filter((key) => {
    const { deviationKwh, completionRate } = data.metrics[key];
    if (progress === "all") return true;
    if (completionRate === null || deviationKwh === null) return progress === "unknown";
    return progress === (deviationKwh < 0 ? "below" : "met");
  });
  const analysis = data.analysis;
  const breakdown = [
    ["限电天数", analysis.limitedDays === null ? "—" : `${analysis.limitedDays} 天`, analysis.flagDays],
    [`限电量（${unit}）`, amount(analysis.curtailedKwh, unit), analysis.curtailedDays],
    [`故障损失电量（${unit}）`, amount(analysis.faultLossKwh, unit), analysis.faultLossDays],
  ] as const;
  const hasData = data.days.length > 0 || kinds.some((key) => data.metrics[key].planKwh !== null);
  const hasPlan = data.exportPlanVersion !== null;
  return (
    <>
      <section className="panel overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 @xl:px-5">
          <div className="flex flex-wrap items-baseline gap-2">
            <h2 className="panel-title">月度计划与实绩</h2>
            <span className="text-muted-foreground text-sm">
              {data.month} · {unit}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <ReportBasis label="计量口径">
              <p>虚构电量按已报日合计，缺报为 —。发电计划取自月度对账，下网和厂用电无计划。</p>
              <p>限电与损失按独立日报分别计数，未限电和实报零均算已报。限电率口径待确认。</p>
              {breakdown.some(([, , days]) => days == null) && <p>未提供的已报天数显示 —，导出留空。</p>}
            </ReportBasis>
            <Choice
              label="进度偏差"
              value={progress}
              change={setProgress}
              options={{ all: "全部进度", below: "低于计划", met: "达到计划", unknown: "不可比较" }}
            />
            <CsvButton
              name={`${data.month}-月度电量分析`}
              headers={[
                "月份",
                "口径",
                `计划（${unit}）`,
                `实绩（${unit}）`,
                "已报天数",
                `偏差（${unit}）`,
                "完成率",
                "上网计划版本",
                "全站限电天数",
                `全站限电量（${unit}）`,
                `全站故障损失电量（${unit}）`,
                "全站限电标记已报天数",
                "全站限电量已报天数",
                "全站故障损失电量已报天数",
              ]}
              rows={hasData ? monthlyCsvRows(data, rows, unit) : []}
            />
          </div>
        </div>
        {hasData && rows.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="data-table" aria-label="月度电量对比">
              <thead>
                <tr>
                  <th>口径</th>
                  <th className="text-right">计划</th>
                  <th className="text-right">实绩</th>
                  <th className="text-right">已报天数</th>
                  <th className="text-right">偏差</th>
                  <th className="text-right">完成率</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((key) => {
                  const metric = data.metrics[key];
                  return (
                    <tr key={key} className={key === kind ? "bg-(--series-primary)/5" : ""}>
                      <td>
                        <button
                          type="button"
                          aria-pressed={key === kind}
                          onClick={() => choose(key)}
                          className={
                            key === kind ? "font-semibold text-(--series-primary)" : "font-medium hover:underline"
                          }
                        >
                          {types[key]}
                        </button>
                      </td>
                      <td className="text-right">{amount(metric.planKwh, unit)}</td>
                      <td className="text-right font-medium">{amount(metric.actualKwh, unit)}</td>
                      <td className="text-right">
                        {metric.dayCount} / {data.calendarDays}
                      </td>
                      <td className="text-right">{amount(metric.deviationKwh, unit)}</td>
                      <td className="text-right">{rate(metric.completionRate)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty>
            {hasData ? "没有符合当前进度的口径" : "该站当月暂无计划及日报"}
            {progress !== "all" && (
              <Button variant="outline" onClick={() => setProgress("all")}>
                查看全部进度
              </Button>
            )}
          </Empty>
        )}
        <div className="flex flex-wrap items-center gap-2 border-t px-4 py-3 @xl:px-5">
          <span className="text-muted-foreground mr-auto text-sm">
            {hasPlan ? `上网计划 V${data.exportPlanVersion}` : "尚未下达上网计划"}
          </span>
          <PlanActions row={data} open={open} />
        </div>
        {rows.includes(kind) && data.metrics[kind].dayCount > 0 && <DailyTrend data={data} unit={unit} kind={kind} />}
      </section>
      <section className="panel px-4 py-4 @xl:px-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="panel-title">全站限电与损失</h2>
          <Button size="sm" variant="ghost" className="text-(--series-primary)" onClick={daily}>
            查看生产日报
            <ArrowRight />
          </Button>
        </div>
        <dl className="grid gap-4 pt-4 @2xl:grid-cols-3">
          {breakdown.map(([name, value, days]) => (
            <div key={name} className="min-w-0 space-y-1">
              <dt className="text-muted-foreground text-sm">{name}</dt>
              <dd className="flex flex-wrap items-baseline gap-2 tabular-nums">
                <strong className="text-lg font-semibold [overflow-wrap:anywhere]">{value}</strong>
                <span className="text-muted-foreground text-sm">{days == null ? "已报天数 —" : `已报 ${days} 天`}</span>
              </dd>
            </div>
          ))}
        </dl>
      </section>
    </>
  );
}
