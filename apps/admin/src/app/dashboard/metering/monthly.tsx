import { useState } from "react";

import { ArrowRight } from "lucide-react";

import { Button } from "@/components/ui/button";

import { Empty } from "../_components/state";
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
            <span className="text-muted-foreground text-xs">
              {data.month} · {unit}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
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
          <span className="text-muted-foreground mr-auto text-xs">
            {hasPlan ? `上网计划 V${data.exportPlanVersion}` : "尚未下达上网计划"} · 发电计划沿用月度对账数据
          </span>
          <PlanActions row={data} open={open} />
        </div>
      </section>
      <section className="panel px-4 py-4 @xl:px-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="panel-title">全站限电与损失</h2>
          <Button size="sm" variant="ghost" className="text-(--series-primary)" onClick={daily}>
            查看生产日报
            <ArrowRight />
          </Button>
        </div>
        <dl className="grid gap-4 py-4 @2xl:grid-cols-3 @2xl:divide-x">
          {breakdown.map(([name, value, days]) => (
            <div key={name} className="min-w-0 space-y-1">
              <dt className="text-muted-foreground text-xs">{name}</dt>
              <dd className="flex flex-wrap items-baseline gap-2 tabular-nums">
                <strong className="text-lg font-semibold [overflow-wrap:anywhere]">{value}</strong>
                <span className="text-muted-foreground text-xs">{days == null ? "已报天数 —" : `已报 ${days} 天`}</span>
              </dd>
            </div>
          ))}
        </dl>
        <p className="text-muted-foreground border-t pt-3 text-xs">
          三项分别按独立日报统计。标记未限电和电量填 0 均计入各自的已报天数。限电率的计算口径待确认。
          {breakdown.some(([, , days]) => days == null) && "未提供的已报天数显示“—”，CSV 留空。"}
        </p>
      </section>
    </>
  );
}
