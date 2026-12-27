import { useState } from "react";

import { Button } from "@/components/ui/button";
import { useResource } from "@/hooks/use-resource";

import { useStation } from "../_components/scope";
import { Pending } from "../_components/state";
import { SearchField } from "./filters";
import {
  type PlanCounts,
  type PlanTasks,
  type PlanWorkRow,
  planWorkRows,
  searchPlanWork,
} from "./plan-work-items-data";
import { instruction, type Plan, type ProductionTask, planPath, productionStatusNames } from "./production";

type Props = { plan: Plan; tasks: ProductionTask[]; taskId?: string | null };

export function PlanWorkItems({ plan, tasks, taskId }: Props) {
  const { station, role, actorId, username } = useStation();
  const history = useResource<PlanTasks>(
    role,
    plan.stationId === station.id && plan.id ? `${planPath(station.id, plan.id)}/tasks` : null,
    JSON.stringify([actorId, username, plan.version]),
  );
  if (plan.stationId !== station.id) {
    return (
      <p role="alert" className="text-destructive text-sm">
        方案与当前电站不匹配，请刷新后重试。
      </p>
    );
  }
  const data = history.data;
  const valid =
    data?.stationId === station.id && data.planId === plan.id && Array.isArray(data.tasks) && data.tasks.every(Boolean);
  const legacy = history.errorStatus === 404;
  const fallback = legacy ? tasks.filter((task) => task.planId === plan.id) : [];
  return (
    <>
      {!valid && (
        <Pending
          error={data === undefined && plan.id ? history.error : "方案工单与当前站点或方案编号不符，请重新读取。"}
          reload={history.reload}
        />
      )}
      {legacy && <p className="text-muted-foreground text-xs">仅显示本站默认清单内的工单，未包含完整留存。</p>}
      <WorkList
        key={JSON.stringify([plan.stationId, plan.id, plan.version, taskId, role, actorId, username])}
        taskId={taskId}
        plan={plan}
        tasks={valid ? data.tasks : fallback}
        counts={valid ? data.counts : undefined}
        reload={history.reload}
      />
    </>
  );
}

function Totals({ label, counts }: { label: string; counts?: PlanCounts }) {
  return (
    <p className="text-muted-foreground text-xs leading-5 wrap-anywhere tabular-nums">
      {label} · 累计派发 {counts?.issued ?? "待核"} · 仍有效 {counts?.effective ?? "待核"} · 已核撤派{" "}
      {counts?.withdrawn ?? "待核"} · 实际执行 {counts?.executed ?? "待核"}
    </p>
  );
}

function executionLabel(executed?: boolean) {
  if (executed === undefined) return "执行待核";
  return executed ? "有过提交" : "无提交记录";
}

function sourceLabel(row: PlanWorkRow) {
  if (row.order && !row.order.sourceKnown) return "来源待核";
  return row.workTaskId ? `任务 ${row.workTaskId}` : "主任务";
}

export function WorkList({
  plan,
  tasks,
  taskId,
  counts,
  reload,
}: Props & Pick<PlanTasks, "counts"> & { reload: () => void }) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(taskId ? `work:${taskId}` : "");
  const { rows, incomplete, counts: all, taskCounts } = planWorkRows(plan, tasks, counts, taskId);
  const missing = rows.filter((row) => row.order && row.order.executed === undefined).length;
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
        <Button type="button" size="sm" variant="outline" onClick={reload}>
          刷新方案工单
        </Button>
      </div>
      <div role="status">
        <Totals label="全方案 · 各派发版本" counts={all} />
        {taskId !== undefined && <Totals label={taskId ? `所选任务 ${taskId}` : "所选主任务"} counts={taskCounts} />}
        <p className="text-muted-foreground text-xs leading-5">
          有效含已归档，实际执行按有过提交的原工单号计一次。搜索只筛明细。
          {!all && " 方案计数或工单资料尚未核全。"}
          {missing > 0 && ` 本范围 ${missing} 张工单资料待核。`}
          {(taskCounts ?? all)?.issued === 0 && " 本范围尚未下达工单，可查看当前模板。"}
        </p>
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
                  {row.order ? `工单 #${row.order.id}` : "当前模板"} · {sourceLabel(row)}
                  {row.order?.missingHistory && <span className="text-destructive ml-2">流转资料不完整</span>}
                  {row.itemIssue && <span className="text-destructive ml-2">执行项或结果异常</span>}
                  {row.photoIssue && <span className="text-destructive ml-2">原图异常</span>}
                </span>
                {row.order && (
                  <span className="block">
                    {productionStatusNames[row.order.status]} · {executionLabel(row.order.executed)}
                    {row.order.approvalRequestId && ` · 预审申请 ${row.order.approvalRequestId}`}
                  </span>
                )}
                <span className="block text-sm font-medium">{row.title}</span>
                <span className="text-muted-foreground line-clamp-2 whitespace-pre-wrap" title={row.category}>
                  任务类别　{row.category}
                </span>
                <span className="text-muted-foreground block">
                  {row.order ? "下达时计划月" : "允许开始月份"} {row.months}
                  {row.order?.currentMonth &&
                    ` · ${row.order.status === "withdrawn" ? "撤派前" : "当前"}计划月 ${row.order.currentMonth}`}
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
            工单 V{row.order.version} · {row.order.id} · {productionStatusNames[row.order.status]}
            {row.order.currentMonth &&
              ` · ${row.order.status === "withdrawn" ? "撤派前" : "当前"}计划月 ${row.order.currentMonth}`}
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
