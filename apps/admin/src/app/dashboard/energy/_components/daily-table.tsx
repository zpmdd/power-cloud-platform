import { useState } from "react";

import Link from "next/link";

import { ArrowDown, ArrowRight, ArrowUp } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { type Day, type Energy, number, reconcile, signed } from "@/lib/power";

import { useStation } from "../../_components/scope";
import { Empty } from "../../_components/state";
import type { DayView } from "./energy-report";

export function DailyTable({
  energy,
  daily,
  open,
}: {
  energy?: Energy;
  daily: boolean;
  open: (day: Day, view: DayView) => void;
}) {
  const { role } = useStation();
  const [ascending, setAscending] = useState(false);
  const [filter, setFilter] = useState("all");
  if (!energy?.days.length) return null;
  const { sum, revised, dailyTarget, daysInMonth } = reconcile(energy);
  const missingDate = filter !== "all" && filter !== "changed" && !energy.days.some((day) => day.date === filter);
  const arrow = ascending ? "升序" : "降序";
  const SortIcon = ascending ? ArrowUp : ArrowDown;
  let cumulative = 0;
  const rows = energy.days
    .map((day) => {
      cumulative += day.kwh;
      return { day, cumulative };
    })
    .filter(({ day }) => filter === "all" || (filter === "changed" ? day.version > 1 : day.date === filter));
  if (!ascending) rows.reverse();
  const shown = daily ? rows : rows.slice(0, 5);
  return (
    <section className="panel overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 @xl:px-5">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 className="panel-title">{daily ? "日报明细" : "生产日报"}</h2>
          <span className="text-muted-foreground text-xs tabular-nums">
            本月已报 {energy.days.length} / {daysInMonth} 天 · 已报合计 {number(sum)} kWh
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select value={filter} onValueChange={setFilter}>
            <SelectTrigger size="sm" className="text-xs" aria-label="筛选日报">
              <SelectValue />
            </SelectTrigger>
            <SelectContent position="popper">
              <SelectItem value="all">全部日期</SelectItem>
              <SelectItem value="changed">已修订（{revised}）</SelectItem>
              {missingDate && (
                <SelectItem disabled value={filter}>
                  {filter}（缺报）
                </SelectItem>
              )}
              {energy.days.map((day) => (
                <SelectItem key={day.date} value={day.date}>
                  {day.date}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {!daily && (
            <Button asChild size="sm" variant="ghost" className="text-(--series-primary)">
              <Link href="/dashboard/daily">
                全部日报
                <ArrowRight />
              </Link>
            </Button>
          )}
          {daily && (
            <Button asChild size="sm" variant="ghost" className="text-(--series-primary)">
              <Link href="/dashboard/energy">
                月度对账
                <ArrowRight />
              </Link>
            </Button>
          )}
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="data-table daily-table">
          <thead>
            <tr>
              <th aria-sort={ascending ? "ascending" : "descending"}>
                <button
                  type="button"
                  title={`日期${arrow}，点击切换`}
                  onClick={() => setAscending(!ascending)}
                  className="inline-flex items-center gap-1"
                >
                  日期 <SortIcon className="size-3.5" />
                </button>
              </th>
              <th className="text-right">
                发电量 <span className="hidden @md:inline">(kWh)</span>
              </th>
              {energy.hasPlan && <th className="hidden text-right @3xl:table-cell">较日均计划 (kWh)</th>}
              <th className="hidden text-right @2xl:table-cell">已报累计 (kWh)</th>
              <th className="hidden text-center @md:table-cell">版本</th>
              <th data-row-actions="">操作</th>
            </tr>
          </thead>
          <tbody>
            {shown.map(({ day, cumulative }) => (
              <tr key={day.date}>
                <td className="font-medium">
                  <span className="hidden @lg:inline">{day.date}</span>
                  <span className="@lg:hidden">{day.date.slice(5).replace("-", "/")}</span>
                  {day.version > 1 && (
                    <span className="ml-1 text-xs text-(--series-primary) @md:hidden">V{day.version}</span>
                  )}
                </td>
                <td className="text-right font-medium">{number(day.kwh)}</td>
                {energy.hasPlan && (
                  <td className="text-muted-foreground hidden text-right @3xl:table-cell">
                    {signed(day.kwh - dailyTarget)}
                  </td>
                )}
                <td className="hidden text-right @2xl:table-cell">{number(cumulative)}</td>
                <td className="hidden text-center @md:table-cell">
                  <span className={day.version > 1 ? "font-medium text-(--series-primary)" : "text-muted-foreground"}>
                    V{day.version}
                  </span>
                </td>
                <td data-row-actions="">
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`${day.date} 修订记录`}
                    title="修订记录"
                    onClick={() => open(day, "history")}
                  >
                    记录
                  </Button>
                  {role === "operator" && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-(--series-primary)"
                      aria-label={`${day.date} 修订日报`}
                      onClick={() => open(day, "edit")}
                    >
                      修订
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!shown.length && (
        <Empty>
          {missingDate ? "所选日期暂无日报。" : "本月还没有修订记录。"}
          <Button size="sm" variant="outline" onClick={() => setFilter("all")}>
            查看全部日期
          </Button>
        </Empty>
      )}
      {!daily && rows.length > shown.length && (
        <div className="text-muted-foreground border-t px-4 py-2.5 text-xs">
          当前显示 {shown.length} 条，共 {rows.length} 条
        </div>
      )}
    </section>
  );
}
