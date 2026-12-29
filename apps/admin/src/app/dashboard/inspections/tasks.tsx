import { useRef, useState } from "react";

import { ChevronLeft, ChevronRight, LocateFixed, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { number, statusNames } from "@/lib/power";

import { PageNumbers } from "../_components/page-numbers";
import { PlanPeriod } from "../tasks/_components/plan-period";
import { HistorySheet } from "./history";
import { type Inspection, inspectionTime, statusColor } from "./inspection";

const pageSize = 10;

export function TaskTable({ tasks, refresh }: { tasks: Inspection[]; refresh: () => void }) {
  const [page, setPage] = useState(1);
  const [input, setInput] = useState("");
  const [location, setLocation] = useState<"idle" | "missing" | "found">("idle");
  const [historyId, setHistoryId] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const taskId = input.trim();
  const locatedId = location === "found" ? taskId : null;
  const title = tasks[0]?.withdrawn ? "撤派留存 · 只读" : "任务明细";
  const pages = Math.ceil(tasks.length / pageSize);
  const current = Math.min(page, pages);
  const rows = tasks.slice((current - 1) * pageSize, current * pageSize);

  function edit(value: string) {
    setInput(value);
    setLocation("idle");
  }

  function locate() {
    if (!taskId) return;
    const index = tasks.findIndex((item) => item.id === taskId);
    if (index === -1) {
      setLocation("missing");
      return;
    }
    setPage(Math.floor(index / pageSize) + 1);
    setLocation("found");
    setHistoryId(tasks[index].id);
  }

  function changePage(next: number) {
    setPage(next);
    setLocation("idle");
  }

  return (
    <section className="panel min-w-0">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5">
        <h2 className="panel-title">{title}</h2>
        <span className="text-muted-foreground text-(length:--work-label) tabular-nums">
          共 {number(tasks.length)} 单
        </span>
        <form
          className="ml-auto flex min-w-0 flex-[1_1_20rem] items-center gap-2 @3xl:max-w-[28rem] [&_button]:h-[36px] [&_input]:h-[36px] [&_input]:text-(length:--work-body)"
          aria-label="在本次查询结果中定位任务"
          onSubmit={(event) => {
            event.preventDefault();
            locate();
          }}
        >
          <Input
            ref={inputRef}
            aria-label="完整任务单号"
            aria-invalid={location === "missing"}
            aria-describedby={location === "missing" ? "inspection-locate-error" : undefined}
            placeholder="完整任务单号"
            className="flex-1"
            autoComplete="off"
            spellCheck={false}
            value={input}
            onChange={(event) => edit(event.target.value)}
          />
          <Button type="submit" size="sm" variant="outline" disabled={!taskId} aria-label="定位并查看历史">
            <LocateFixed />
            <span>
              定位<span className="hidden @md:inline">并查看历史</span>
            </span>
          </Button>
          {input && (
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              aria-label="清除定位"
              title="清除定位"
              onClick={() => {
                edit("");
                inputRef.current?.focus();
              }}
            >
              <X />
            </Button>
          )}
        </form>
        {location === "missing" && (
          <p id="inspection-locate-error" role="alert" className="text-destructive w-full text-(length:--work-label)">
            当前结果未找到此单，请核对单号或筛选条件。
          </p>
        )}
      </div>
      <div className="overflow-x-auto">
        <table className="data-table @max-2xl:[&_td]:px-2 @max-2xl:[&_th]:px-2" aria-label={`巡检${title}`}>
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
              <tr
                key={item.id}
                aria-current={item.id === locatedId}
                className={item.id === locatedId ? "bg-(--series-primary)/10" : undefined}
              >
                <td className="min-w-[min(12rem,58vw)]">
                  <div className="max-w-72 font-medium [overflow-wrap:anywhere] whitespace-normal">{item.title}</div>
                  <div className="text-muted-foreground mt-0.5 max-w-80 [overflow-wrap:anywhere] whitespace-normal text-(length:--work-label)">
                    单号 <span className="font-mono select-all">{item.id}</span> · 任务 V{item.version}
                  </div>
                  <div className="text-muted-foreground mt-0.5 max-w-72 whitespace-normal text-(length:--work-label)">
                    <PlanPeriod task={item} /> · {item.planVersion ? `方案 V${item.planVersion}` : "方案版本未记录"}
                  </div>
                  <div className="text-muted-foreground mt-0.5 max-w-56 [overflow-wrap:anywhere] whitespace-normal text-(length:--work-label) @4xl:hidden">
                    工作计划 {item.workPlan ?? "未记录"} · 周期 {item.cycle ?? "未记录"}
                  </div>
                  <time
                    className="text-muted-foreground text-(length:--work-label) @2xl:hidden"
                    dateTime={item.assignedAt}
                  >
                    派单 {inspectionTime(item.assignedAt).slice(0, 16)}
                  </time>
                </td>
                <td className="hidden max-w-[13em] [overflow-wrap:anywhere] whitespace-normal @4xl:table-cell">
                  {item.workPlan ?? "未记录"}
                  <div className="text-muted-foreground mt-0.5 text-(length:--work-label)">
                    {item.cycle ?? "未记录"}
                  </div>
                </td>
                <td>
                  <span className="inline-flex items-center gap-1.5">
                    {!item.withdrawn && (
                      <span className={`size-2 rounded-full ${statusColor[item.status]}`} aria-hidden />
                    )}
                    {item.withdrawn ? "已撤派 · 只读" : statusNames[item.status]}
                  </span>
                </td>
                <td className="hidden @2xl:table-cell">
                  <time dateTime={item.assignedAt}>{inspectionTime(item.assignedAt)}</time>
                </td>
                <td className="hidden @5xl:table-cell">
                  <time dateTime={item.updatedAt}>{inspectionTime(item.updatedAt) || item.updatedAt}</time>
                </td>
                <td className="hidden text-right @lg:table-cell">{number(item.submitCount)}</td>
                <td className="text-right">{number(item.returnCount)}</td>
                <td className="text-right">
                  <HistorySheet
                    item={item}
                    refresh={refresh}
                    open={historyId === item.id}
                    onOpenChange={(open) => setHistoryId(open ? item.id : null)}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <nav aria-label="任务明细分页" className="flex flex-wrap items-center justify-end gap-1.5 border-t px-4 py-3">
          <Button
            variant="outline"
            size="icon-sm"
            aria-label="上一页"
            disabled={current === 1}
            onClick={() => changePage(current - 1)}
          >
            <ChevronLeft />
          </Button>
          <PageNumbers current={current} pages={pages} onChange={changePage} />
          <Button
            variant="outline"
            size="icon-sm"
            aria-label="下一页"
            disabled={current === pages}
            onClick={() => changePage(current + 1)}
          >
            <ChevronRight />
          </Button>
        </nav>
      )}
    </section>
  );
}
