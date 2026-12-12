import { useState } from "react";

import { ChevronLeft, ChevronRight } from "lucide-react";

import { Button } from "@/components/ui/button";
import { number, statusNames, timestamp } from "@/lib/power";

import { PlanPeriod } from "../tasks/_components/plan-period";
import { HistorySheet } from "./history";
import { type Inspection, statusColor } from "./inspection";

const pageSize = 10;

export function TaskTable({ tasks, refresh }: { tasks: Inspection[]; refresh: () => void }) {
  const [page, setPage] = useState(1);
  const pages = Math.ceil(tasks.length / pageSize);
  const current = Math.min(page, pages);
  const rows = tasks.slice((current - 1) * pageSize, current * pageSize);
  return (
    <section className="panel overflow-hidden">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-3.5 @xl:px-5">
        <h2 className="panel-title">任务明细</h2>
        <span className="text-muted-foreground text-xs tabular-nums">共 {number(tasks.length)} 项 · 最近派单在前</span>
      </div>
      <div className="overflow-x-auto">
        <table className="data-table @max-2xl:[&_td]:px-2 @max-2xl:[&_th]:px-2" aria-label="巡检任务明细">
          <thead>
            <tr>
              <th>巡检任务</th>
              <th className="hidden @4xl:table-cell">工作计划 / 执行周期</th>
              <th>当前状态</th>
              <th className="hidden @2xl:table-cell">派单时间</th>
              <th className="hidden @5xl:table-cell">最近操作时间</th>
              <th className="hidden text-right @lg:table-cell">提交次数</th>
              <th className="text-right">
                退回<span className="hidden @lg:inline">次数</span>
              </th>
              <th className="text-right">追溯</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((item) => (
              <tr key={item.id}>
                <td>
                  <div className="max-w-72 font-medium [overflow-wrap:anywhere] whitespace-normal">{item.title}</div>
                  <div className="text-muted-foreground mt-0.5 text-xs" title={item.id}>
                    #{item.id.slice(0, 8)} · 任务 V{item.version}
                  </div>
                  <div className="text-muted-foreground mt-0.5 max-w-72 text-xs whitespace-normal">
                    <PlanPeriod task={item} /> · {item.planVersion ? `方案 V${item.planVersion}` : "方案版本未记录"}
                  </div>
                  <div className="text-muted-foreground mt-0.5 max-w-56 text-xs [overflow-wrap:anywhere] whitespace-normal @4xl:hidden">
                    工作计划 {item.workPlan ?? "未记录"} · 周期 {item.cycle ?? "未记录"}
                  </div>
                  <time className="text-muted-foreground text-xs @2xl:hidden" dateTime={item.assignedAt}>
                    派单 {timestamp(item.assignedAt).slice(0, 16)}
                  </time>
                </td>
                <td className="hidden max-w-60 [overflow-wrap:anywhere] whitespace-normal @4xl:table-cell">
                  {item.workPlan ?? "未记录"}
                  <div className="text-muted-foreground mt-0.5 text-xs">{item.cycle ?? "未记录"}</div>
                </td>
                <td>
                  <span className="inline-flex items-center gap-1.5">
                    <span className={`size-2 rounded-full ${statusColor[item.status]}`} aria-hidden />
                    {statusNames[item.status]}
                  </span>
                </td>
                <td className="hidden @2xl:table-cell">
                  <time dateTime={item.assignedAt}>{timestamp(item.assignedAt)}</time>
                </td>
                <td className="hidden @5xl:table-cell">
                  <time dateTime={item.updatedAt}>{timestamp(item.updatedAt)}</time>
                </td>
                <td className="hidden text-right @lg:table-cell">{number(item.submitCount)}</td>
                <td className="text-right">{number(item.returnCount)}</td>
                <td className="text-right">
                  <HistorySheet item={item} refresh={refresh} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <nav aria-label="任务明细分页" className="flex flex-wrap items-center justify-end gap-3 border-t px-4 py-3">
          <Button
            variant="outline"
            size="icon-sm"
            aria-label="上一页"
            disabled={current === 1}
            onClick={() => setPage(current - 1)}
          >
            <ChevronLeft />
          </Button>
          <span role="status" className="text-muted-foreground text-xs tabular-nums">
            第 {current} / {pages} 页
          </span>
          <Button
            variant="outline"
            size="icon-sm"
            aria-label="下一页"
            disabled={current === pages}
            onClick={() => setPage(current + 1)}
          >
            <ChevronRight />
          </Button>
        </nav>
      )}
    </section>
  );
}
