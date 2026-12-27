import { useState } from "react";

import { Button } from "@/components/ui/button";

import { useStation } from "../_components/scope";
import { SearchField } from "./filters";
import { type PlanWorkRow, planWorkRows, searchPlanWork } from "./plan-work-items-data";
import { instruction, type Plan, type ProductionTask } from "./production";

type Props = { plan: Plan; tasks: ProductionTask[]; taskId?: string };

export function PlanWorkItems({ plan, tasks, taskId }: Props) {
  const { station } = useStation();
  if (plan.stationId !== station.id) {
    return (
      <p role="alert" className="text-destructive text-sm">
        方案与当前电站不匹配，请刷新后重试。
      </p>
    );
  }
  return (
    <WorkList
      key={JSON.stringify([plan.stationId, plan.id, plan.version, taskId])}
      taskId={taskId}
      plan={plan}
      tasks={tasks}
    />
  );
}

function WorkList({ plan, tasks, taskId }: Props) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(taskId ? `work:${taskId}` : "");
  const { rows, incomplete } = planWorkRows(plan, tasks);
  const orders = rows.filter((row) => row.order).length;
  const missing = rows.filter(
    (row) => row.order && (row.order.missingHistory || Boolean(row.itemIssue) || Boolean(row.photoIssue)),
  ).length;
  const matches = searchPlanWork(rows, query);
  const active = matches.find((row) => row.key === selected) ?? matches[0];

  function search(value: string) {
    setQuery(value);
    setSelected("");
  }

  return (
    <section aria-label="方案任务与执行项" className="@container/work min-w-0 space-y-3 border-t pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-medium">任务内容</h3>
        <span className="text-muted-foreground text-xs">
          {!orders && !incomplete && "尚未下达工单，可查看当前模板"}
          {orders > 0 && (missing ? `共 ${orders} 张工单 · ${missing} 张资料不完整` : `已下达 ${orders} 张工单`)}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <SearchField value={query} change={search} placeholder="搜索任务内容、执行项或工单号" />
        {query && (
          <Button type="button" size="sm" variant="ghost" onClick={() => search("")}>
            清空查询
          </Button>
        )}
      </div>
      {incomplete && (
        <p role="alert" className="text-destructive text-xs">
          部分工单编号或版本无法核对，已隐藏相关记录，请刷新后重试。
        </p>
      )}
      {active ? (
        <div className="grid min-w-0 overflow-hidden rounded-lg border @lg/work:grid-cols-2">
          <div
            key={query}
            className="max-h-64 min-w-0 divide-y overflow-y-auto border-b @lg/work:max-h-80 @lg/work:border-r @lg/work:border-b-0"
          >
            {matches.map((row) => (
              <button
                key={row.key}
                type="button"
                aria-pressed={active.key === row.key}
                onClick={() => setSelected(row.key)}
                className="hover:bg-muted/50 block w-full space-y-1 border-l-2 border-transparent p-3 text-left text-xs leading-5 [overflow-wrap:anywhere] focus-visible:-outline-offset-2 aria-pressed:border-(--series-primary) aria-pressed:bg-(--series-primary)/5"
              >
                <span className="block font-medium text-(--series-primary)">
                  {row.order ? `工单 #${row.order.id.slice(-10)}` : "当前模板"}
                  {row.workTaskId && ` · 任务 ${row.workTaskId}`}
                  {row.order?.missingHistory && <span className="text-destructive ml-2">流转资料不完整</span>}
                  {row.itemIssue && <span className="text-destructive ml-2">执行项或结果异常</span>}
                  {row.photoIssue && <span className="text-destructive ml-2">原图异常</span>}
                </span>
                <span className="block text-sm font-medium">{row.title}</span>
                <span className="text-muted-foreground line-clamp-2 whitespace-pre-wrap" title={row.category}>
                  任务类别　{row.category}
                </span>
                <span className="text-muted-foreground block">
                  {row.order ? "下达时计划月" : "允许开始月份"} {row.months}
                </span>
                <span className="text-muted-foreground block">
                  {row.cycle} · {row.planVersion ? `方案 V${row.planVersion}` : "方案版本未记录"}
                </span>
              </button>
            ))}
          </div>
          <WorkRequirements row={active} />
        </div>
      ) : (
        <p role="status" className="text-muted-foreground py-4 text-center text-sm">
          当前方案中没有匹配的任务内容
        </p>
      )}
    </section>
  );
}

function WorkRequirements({ row }: { row: PlanWorkRow }) {
  return (
    <div className="min-w-0 space-y-2 p-3 [overflow-wrap:anywhere]">
      <h4 className="text-sm font-medium">工作任务执行项 · {row.items.length} 项</h4>
      {row.itemIssue && (
        <p role="alert" className="text-destructive text-xs">
          {row.itemIssue}
        </p>
      )}
      {row.photoIssue && (
        <p role="alert" className="text-destructive text-xs">
          {row.photoIssue}
        </p>
      )}
      <div aria-live="polite" className="text-muted-foreground text-xs leading-5">
        <p>
          {row.order?.missingHistory && "无法核实"}
          {row.order ? "下达时快照" : "当前模板"} · {row.title}
        </p>
        <p className="max-h-24 overflow-y-auto whitespace-pre-wrap">任务类别　{row.category}</p>
        {row.order && (
          <p>
            工单 V{row.order.version} · {row.order.id}
            {row.order.currentMonth && ` · 当前计划月 ${row.order.currentMonth}`}
          </p>
        )}
      </div>
      <ol className="divide-y border-t">
        {row.items.map((item) => (
          <li key={item.id} className="space-y-1 py-2.5 text-sm">
            <p>{item.label}</p>
            <p className="text-muted-foreground text-xs leading-5">{instruction(item)}</p>
          </li>
        ))}
      </ol>
      {!row.items.length && !row.itemIssue && (
        <p className="text-muted-foreground text-sm">
          {row.order ? "该工单未记录执行项。" : "方案缺少执行项，暂时无法下达。"}
        </p>
      )}
    </div>
  );
}
