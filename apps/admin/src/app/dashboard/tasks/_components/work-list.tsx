import { type ReactNode, useState } from "react";

import { Check, Eye, PencilLine } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import { type Plan, statusNames, type Task } from "@/lib/power";

import { useStation } from "../../_components/scope";
import { Empty, Pending } from "../../_components/state";
import { WorkspaceLink } from "../../_components/workspace/workspace";
import { ListTools, useTableRows } from "../../organization/list-tools";
import { ImportTasks } from "../../plans/import-tasks";
import type { PlannedTask } from "../../plans/plan-dates";
import { BatchReview, reviewLimit } from "./batch-review";
import { OriginalItemsNotice } from "./task-detail";
import type { TaskIssue } from "./task-history";
import { StationField, WorkDialog } from "./work-fields";

function CreateActions({ reload }: { reload: () => void }) {
  const { role, station } = useStation();
  const plans = useResource<Plan[]>(role, stationPath(station.id, "plans"));
  return (
    <>
      <Button asChild variant="outline">
        <WorkspaceLink href="/dashboard/plans">从方案生成任务</WorkspaceLink>
      </Button>
      {plans.data ? (
        <ImportTasks reload={reload} visibleIds={new Set(plans.data.map((plan) => plan.id))} />
      ) : (
        <Pending {...plans} />
      )}
    </>
  );
}

type WorkProps = {
  entry: "inspection-review" | "inspection-create" | "inspection-maintain";
  rows: PlannedTask[];
  all: Task[];
  reviewable: Task[];
  excluded: string;
  issue: Map<Task, TaskIssue>;
  dirty: Task[];
  notice?: string;
  pending?: ReactNode;
  locked: boolean;
  saved: (changed: Task[]) => void;
  reload: () => void;
  refresh: () => void;
  reset: () => void;
  filtering: boolean;
  filters: (first: () => void) => ReactNode;
  editLabel: (task: Task) => string;
  detail: (task: Task, readOnly: boolean) => ReactNode;
};

export function WorkList({
  entry,
  rows,
  all,
  reviewable,
  excluded,
  issue,
  dirty,
  notice,
  pending,
  locked,
  saved,
  reload,
  refresh,
  reset,
  filtering,
  filters,
  editLabel,
  detail,
}: WorkProps) {
  const { station, role, update } = useStation();
  const review = entry === "inspection-review";
  const create = entry === "inspection-create";
  const canBatch = review && role === "reviewer";
  const [opened, open] = useState<{ id: string; trigger: HTMLElement; readOnly: boolean }>();
  const selected = opened && all.find((task) => task.id === opened.id);
  const [checked, check] = useState(new Set<Task>());
  const table = useTableRows(rows, {});
  const eligible = new Set(reviewable);
  const page = table.visible.filter((row) => eligible.has(row));
  const chosen = reviewable.filter((task) => checked.has(task));
  const pageChecked = page.length > 0 && page.every((task) => checked.has(task));
  const pageCount = new Set([...chosen, ...page]).size;
  const summaries = {
    "inspection-review": "审核列表",
    "inspection-create": "新建任务列表",
    "inspection-maintain": "维护列表",
  };
  const icons = { 查看: Eye, 审核: Check, 填报: PencilLine, 补充: PencilLine };
  function first() {
    table.first();
    check(new Set());
  }
  function toggle(tasks: Task[], on: boolean) {
    const next = new Set(chosen);
    for (const task of tasks) {
      if (on) next.add(task);
      else next.delete(task);
    }
    if (next.size <= reviewLimit) check(next);
  }
  function show(task: Task, trigger: HTMLElement, readOnly = false) {
    if (locked) return;
    update({ taskId: task.id });
    open({ id: task.id, trigger, readOnly });
  }
  function action(task: Task) {
    if (review && role === "reviewer" && task.status === "submitted" && !issue.has(task)) return "审核";
    if (!review && !create && role === "operator" && !issue.has(task)) {
      if (task.status === "returned") return "补充";
      if (task.status === "assigned") return "填报";
    }
    return "查看";
  }
  return (
    <section className="panel min-w-0 overflow-hidden">
      <ListTools
        label="巡检任务"
        filtering={filtering}
        reset={() => {
          reset();
          first();
        }}
        refresh={locked ? undefined : refresh}
        summary={summaries[entry]}
        actions={
          <>
            {create && role === "operator" && <CreateActions reload={reload} />}
            {canBatch && (
              <>
                <BatchReview
                  tasks={chosen.length ? chosen : reviewable}
                  preselected={chosen.length > 0}
                  excluded={excluded}
                  disabled={locked}
                  dirtyCount={dirty.length}
                  reload={reload}
                  saved={(changed) => {
                    check(new Set());
                    saved(changed);
                  }}
                />
                {chosen.length > 0 && (
                  <Button size="sm" variant="ghost" onClick={() => check(new Set())}>
                    清除已选（{chosen.length}）
                  </Button>
                )}
              </>
            )}
          </>
        }
      >
        <StationField />
        {filters(first)}
      </ListTools>
      {canBatch && (
        <p className="text-muted-foreground px-4 pb-3 text-xs">
          勾选可审任务，最多 {reviewLimit} 张。未勾选时可在批量审核中选择。{excluded && `已排除：${excluded}。`}
        </p>
      )}
      {notice && (
        <div className="flex flex-wrap items-center gap-2 bg-amber-500/10 px-4 py-2 text-sm">
          <span role="status">{notice}</span>
          {!locked && dirty.length > 0 && (
            <Button variant="outline" size="sm" onClick={(event) => show(dirty[0], event.currentTarget)}>
              查看未提交任务
            </Button>
          )}
        </div>
      )}
      {pending ??
        (rows.length ? (
          <div className="overflow-x-auto">
            <table className="data-table" aria-label="巡检任务列表">
              <thead>
                <tr>
                  {canBatch && (
                    <th>
                      <input
                        aria-label="选择本页可审任务"
                        type="checkbox"
                        checked={pageChecked}
                        disabled={!page.length || pageCount > reviewLimit}
                        onChange={(e) => toggle(page, e.target.checked)}
                      />
                    </th>
                  )}
                  <th>电站名称</th>
                  <th>工作计划</th>
                  <th>工作任务</th>
                  <th>计划开始日期</th>
                  <th>计划结束日期</th>
                  <th>状态</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {table.visible.map((task) => {
                  const label = action(task);
                  const Icon = icons[label];
                  return (
                    <tr key={task.id} className={checked.has(task) && eligible.has(task) ? "bg-muted/50" : undefined}>
                      {canBatch && (
                        <td>
                          <input
                            type="checkbox"
                            aria-label={`选择任务 ${task.id}`}
                            disabled={!eligible.has(task) || (!checked.has(task) && chosen.length >= reviewLimit)}
                            checked={checked.has(task) && eligible.has(task)}
                            onChange={(e) => toggle([task], e.target.checked)}
                          />
                        </td>
                      )}
                      <td className="min-w-32 wrap-anywhere whitespace-normal" title={station.name}>
                        {station.name}
                      </td>
                      <td className="min-w-36 wrap-anywhere whitespace-pre-wrap">
                        {task.workPlan?.trim() || "未记录"}
                      </td>
                      <td className="min-w-44 wrap-anywhere whitespace-normal">
                        <button
                          type="button"
                          className="text-left text-(--series-primary) hover:underline"
                          onClick={(e) => show(task, e.currentTarget)}
                        >
                          {task.title}
                        </button>
                        <p className="text-muted-foreground text-xs">
                          #{task.id} · V{task.version}
                        </p>
                        <OriginalItemsNotice task={task} compact />
                        {issue.has(task) && <p className="text-xs">{issue.get(task)?.reason} · 只读</p>}
                        <span className="text-xs text-amber-800 dark:text-amber-300">{editLabel(task)}</span>
                      </td>
                      <td>{task.plannedDate || "未记录"}</td>
                      <td>{task.plannedEndDate ?? task.plannedDate ?? "未记录"}</td>
                      <td>{statusNames[task.status]}</td>
                      <td>
                        {entry === "inspection-maintain" && label !== "查看" && (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="text-(--series-primary)"
                            aria-label={`查看 · ${task.id}`}
                            onClick={(event) => show(task, event.currentTarget, true)}
                          >
                            <Eye />
                            查看
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-(--series-primary)"
                          title={label}
                          aria-label={`${label} · ${task.id}`}
                          onClick={(e) => show(task, e.currentTarget)}
                        >
                          <Icon />
                          {label}
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty>{all.length ? "没有符合条件的巡检任务" : "本站暂无巡检任务"}</Empty>
        ))}
      {table.pager}
      {opened && selected && (
        <WorkDialog
          trigger={opened.trigger}
          locked={locked}
          close={() => open(undefined)}
          title={
            opened.readOnly
              ? "查看详情"
              : { 审核: "巡检任务审核处理", 查看: "查看详情", 填报: "填报巡检任务", 补充: "补充巡检任务" }[
                  action(selected)
                ]
          }
          description={`${selected.title} · #${selected.id} · V${selected.version}`}
        >
          {notice && (
            <p role="status" className="text-xs text-amber-800 dark:text-amber-300">
              {notice}
            </p>
          )}
          {detail(selected, opened.readOnly)}
        </WorkDialog>
      )}
    </section>
  );
}
