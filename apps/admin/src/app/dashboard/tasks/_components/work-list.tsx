import { type MouseEventHandler, type ReactElement, type ReactNode, useMemo, useRef, useState } from "react";

import { Eye, Info, Undo2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import type { Plan, Role, Task } from "@/lib/power";

import { restoreButtonFocus } from "../../_components/return-focus";
import { useStation } from "../../_components/scope";
import { Empty, Pending } from "../../_components/state";
import { ViewHint } from "../../_components/view-hint";
import { WorkspaceLink } from "../../_components/workspace/workspace";
import { ListTools, RowInfo, useTableRows } from "../../organization/list-tools";
import { ImportTasks } from "../../plans/import-tasks";
import { dateProblem, type PlannedTask } from "../../plans/plan-dates";
import { type RowAction, RowMore } from "../../plans/row-more";
import { BatchReview, reviewLimit } from "./batch-review";
import { RescheduleDialog } from "./reschedule-dialog";
import { useReviewPosition } from "./review-list-state";
import { type AdjustableTask, canAdjustPlan } from "./task-action";
import { OriginalItemsNotice, Timeline } from "./task-detail";
import { resumeTaskEntry } from "./task-focus";
import { hasTaskHistory, type TaskIssue, taskIssue } from "./task-history";
import { canCheckWithdrawal, withdrawalTarget } from "./withdrawal";
import { WithdrawalDialog } from "./withdrawal-dialog";
import { type InspectionPosition, InspectionPositions, TaskFacts, WorkDialog } from "./work-fields";
import { useWorkSelection } from "./work-selection";
import { WorkTabs } from "./work-tabs";
import { workStatus, workTitle } from "./work-task";

function CreateActions({ reload }: { reload: () => void }) {
  const { role, station } = useStation();
  const plans = useResource<Plan[]>(role, stationPath(station.id, "plans"));
  return (
    <>
      <Button asChild>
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
  replaceActive: (active: Task[]) => void;
  reload: () => void;
  refresh: () => void;
  reset: () => void;
  filtering: boolean;
  filters: (first: () => void) => ReactNode;
  editLabel: (task: Task) => string;
  detail: (task: Task, readOnly: boolean) => ReactNode;
};

// 仅调整清单行序。同日保留来序，缺少有效开始日的行留在筛选后的位置。
export function orderByPlannedStart(rows: readonly PlannedTask[]) {
  const positions: number[] = [];
  const dated: { start: string; task: PlannedTask }[] = [];
  rows.forEach((task, index) => {
    const start = task.plannedDate;
    if (!start || dateProblem(start, "")) return;
    positions.push(index);
    dated.push({ start, task });
  });
  dated.sort((a, b) => a.start.localeCompare(b.start));
  const ordered = rows.slice();
  dated.forEach(({ task }, index) => {
    ordered[positions[index]] = task;
  });
  return ordered;
}

export function focusWorkEntry(list: HTMLElement | null, id: string, trigger?: HTMLButtonElement) {
  if (!list || list.closest("[hidden], [inert]")) return;
  if (trigger?.dataset.task === id && list.contains(trigger) && !trigger.disabled) {
    restoreButtonFocus(trigger);
    return;
  }
  const row = list.querySelector<HTMLButtonElement>(`button[data-task="${CSS.escape(id)}"]:enabled`);
  (row ?? list.querySelector("h2"))?.focus();
}

function reviewHint(text: string, trigger: ReactElement) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{trigger}</TooltipTrigger>
      <TooltipContent sideOffset={4} className="wrap-anywhere whitespace-pre-wrap">
        {text}
      </TooltipContent>
    </Tooltip>
  );
}

export function WorkStationCell({ name, review }: { name: string; review: boolean }) {
  const cell = (
    <td className="min-w-24 wrap-anywhere whitespace-normal" title={review ? undefined : name}>
      {name}
    </td>
  );
  return review ? reviewHint(name, cell) : cell;
}

export function WorkActionButton({
  entry,
  taskId,
  label,
  disabled,
  onClick,
}: {
  entry: WorkProps["entry"];
  taskId: string;
  label: "查看" | "审核" | "填报" | "补充";
  disabled?: boolean;
  onClick: MouseEventHandler<HTMLButtonElement>;
}) {
  const showHint = label === "审核" || (label === "查看" && entry !== "inspection-review");
  const button = (
    <Button
      size="sm"
      variant="ghost"
      className="text-(--series-primary)"
      title={showHint ? undefined : label}
      aria-label={`${label} · ${taskId}`}
      data-task={label === "查看" ? taskId : undefined}
      data-edit-task={label === "填报" || label === "补充" ? taskId : undefined}
      disabled={disabled}
      onClick={onClick}
    >
      {label}
    </Button>
  );
  if (entry === "inspection-maintain" && label === "查看") return <ViewHint sideOffset={4}>{button}</ViewHint>;
  return showHint ? reviewHint(label, button) : button;
}

export function WorkRowMenu({
  task,
  adjust,
  history,
  withdraw,
  changeLocked,
  locked,
  checkable,
}: {
  task: Task;
  adjust?: RowAction["select"];
  history?: RowAction["select"];
  withdraw?: RowAction["select"];
  changeLocked: boolean;
  locked: boolean;
  checkable?: boolean;
}) {
  const actions: RowAction[] = [];
  const pending = changeLocked ? "请先处理未完成的修改" : undefined;
  if (adjust) actions.push({ label: "调整计划", disabled: changeLocked, hint: pending, select: adjust });
  if (history)
    actions.push({
      label: "处理记录",
      disabled: locked,
      hint: locked ? "请先处理当前操作" : undefined,
      select: history,
    });
  if (withdraw) {
    const reason = task.status === "assigned" ? "原单依据不全" : "已有办理记录";
    actions.push({
      label: "核对撤派",
      disabled: changeLocked || !checkable,
      hint: checkable ? pending : reason,
      select: withdraw,
    });
  }
  return <RowMore row={task.id} actions={actions} />;
}

export function workRowAction(entry: WorkProps["entry"], role: Role, task: PlannedTask, issue: WorkProps["issue"]) {
  let label: "查看" | "审核" | "补充" | "填报" = "查看";
  if (entry === "inspection-review" && role === "reviewer" && task.status === "submitted" && !issue.has(task))
    label = "审核";
  if (entry === "inspection-maintain" && role === "operator" && !issue.has(task)) {
    if (task.status === "returned") label = "补充";
    if (task.status === "assigned") label = "填报";
  }
  return { entry, task, label };
}

export function workRowContent(
  { entry, task, label }: ReturnType<typeof workRowAction>,
  show: (task: Task, trigger: HTMLButtonElement) => void,
  withdrawalBlocked: boolean,
) {
  const open: MouseEventHandler<HTMLButtonElement> = (event) => show(task, event.currentTarget);
  return {
    open,
    reference: (
      <p className="text-muted-foreground text-xs">
        {task.workYear && `${task.workYear}年度 · `}#{task.id} · V{task.version}
      </p>
    ),
    status: (
      <td>
        {workStatus(task)}
        {withdrawalBlocked && (
          <p className="text-muted-foreground text-xs">
            {task.status === "assigned" ? "原单依据不全" : "已有办理记录"}，不可撤派
          </p>
        )}
      </td>
    ),
    button: <WorkActionButton entry={entry} taskId={task.id} label={label} onClick={open} />,
  };
}

export function workTabState(all: Task[], openIds: string[], activeId: string) {
  const byId = new Map(all.map((task) => [task.id, task]));
  const tabs = openIds.flatMap((id) => byId.get(id) ?? []);
  return {
    tabs,
    current: activeId ? byId.get(activeId) : undefined,
    open(tasks: Task[]) {
      if (!tasks.length) return;
      return { ids: [...new Set([...openIds, ...tasks.map((task) => task.id)])], active: tasks[0].id };
    },
    close(id: string) {
      return {
        task: byId.get(id),
        ids: openIds.filter((value) => value !== id),
        returnToList: id === activeId || (!activeId && tabs.length <= 1),
      };
    },
  };
}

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
  replaceActive,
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
  const canSelect = !review || canBatch;
  const [editing, edit] = useState<{ id: string; trigger: HTMLElement; history?: boolean }>();
  const [adjusting, adjust] = useState<{ task: AdjustableTask; trigger: HTMLButtonElement }>();
  const [withdrawing, withdraw] = useState<{
    task: AdjustableTask;
    trigger: HTMLButtonElement;
    entry: WorkProps["entry"];
    fromSelection: boolean;
  }>();
  // 调期和撤派都要重读本站，先保护所有任务（含筛选隐藏行）的草稿。
  const changeLocked = locked || dirty.length > 0 || (!review && all.some((task) => editLabel(task)));
  const adjustmentLocked = entry === "inspection-maintain" && changeLocked;
  const withdrawalEntry = !review && role === "operator";
  // 仅保留当前页签的选择。重读或变更版本时工单对象会替换。
  const [positions] = useState(() => new WeakMap<Task, InspectionPosition>());
  const [viewTriggers] = useState(() => new WeakMap<Task, HTMLButtonElement>());
  const selected = editing && all.find((task) => task.id === editing.id);
  const [openIds, setOpenIds] = useState<string[]>([]);
  const [activeId, setActiveId] = useState("");
  const { tabs, current, open, close: closeTab } = workTabState(all, openIds, activeId);
  const list = useRef<HTMLElement>(null);
  const displayRows = useMemo(() => orderByPlannedStart(rows), [rows]);
  const table = useTableRows(displayRows, {}, useReviewPosition(review));
  const {
    selected: chosen,
    setChecked,
    marked,
    header,
    checkbox,
  } = useWorkSelection<Task>(review ? reviewable : rows, table.visible, review ? reviewLimit : undefined);
  const targetOnPage = withdrawalEntry && withdrawalTarget(chosen, table.visible, station.id);
  const summaries = {
    "inspection-review": "审核列表",
    "inspection-create": "新建任务列表",
    "inspection-maintain": "维护列表",
  };
  function first() {
    table.first();
    setChecked([]);
  }
  function select(id: string) {
    if (locked) return;
    if (id) update({ taskId: id });
    setActiveId(id);
  }
  function showTabs(tasks: Task[], trigger?: HTMLButtonElement) {
    if (locked) return;
    const next = open(tasks);
    if (!next) return;
    for (const task of tasks) {
      if (trigger?.dataset.task === task.id) viewTriggers.set(task, trigger);
      else viewTriggers.delete(task);
    }
    setOpenIds(next.ids);
    select(next.active);
  }
  function close(id: string) {
    if (locked) return;
    const { task: closing, ids, returnToList } = closeTab(id);
    const trigger = closing && viewTriggers.get(closing);
    if (closing) {
      positions.delete(closing);
      viewTriggers.delete(closing);
    }
    setOpenIds(ids);
    if (!returnToList) return;
    select("");
    requestAnimationFrame(() => focusWorkEntry(list.current, id, trigger));
  }
  function show(task: Task, trigger: HTMLButtonElement) {
    if (locked) return;
    const { label } = action(task);
    if (label === "填报" || label === "补充") {
      update({ taskId: task.id });
      edit({ id: task.id, trigger });
    } else showTabs([task], label === "查看" ? trigger : undefined);
  }
  function action(task: Task) {
    return workRowAction(entry, role, task, issue);
  }
  const noticeText = notice && (
    <p role="status" className="bg-amber-500/10 px-4 py-2 text-sm">
      {notice}
    </p>
  );
  const main = (
    <section ref={list} className="panel min-w-0 overflow-hidden">
      <ListTools
        label="巡检任务"
        filtering={filtering}
        reset={() => {
          reset();
          first();
        }}
        refresh={locked ? undefined : refresh}
        summary={
          <>
            {summaries[entry]}{" "}
            <RowInfo label="巡检筛选范围" icon={<Info aria-hidden />}>
              未记任务年度时取计划开始年。计划期与查询日期有交集即计入，每单只列一次。
              {withdrawalEntry && "撤派仅限本页单选一张可核对的未执行任务。"}
            </RowInfo>
          </>
        }
        actions={
          <>
            {create && role === "operator" && <CreateActions reload={reload} />}
            {withdrawalEntry && (
              <Button
                size="sm"
                variant="outline"
                disabled={changeLocked || !targetOnPage}
                onClick={(event) => {
                  if (targetOnPage)
                    withdraw({ task: targetOnPage, trigger: event.currentTarget, entry, fromSelection: true });
                }}
              >
                <Undo2 /> 核对撤派
              </Button>
            )}
            {canBatch && (
              <BatchReview
                tasks={chosen.length ? chosen : reviewable}
                preselected={chosen.length > 0}
                excluded={excluded}
                disabled={locked}
                dirtyCount={dirty.length}
                reload={reload}
                saved={(changed) => {
                  setChecked([]);
                  saved(changed);
                }}
              />
            )}
            {!review && chosen.length > 0 && (
              <Button size="sm" variant="outline" disabled={locked} onClick={() => showTabs(chosen)}>
                <Eye /> 查看已选（{chosen.length}）
              </Button>
            )}
            {chosen.length > 0 && (
              <Button size="sm" variant="ghost" onClick={() => setChecked([])}>
                清除已选（{chosen.length}）
              </Button>
            )}
          </>
        }
      >
        {filters(first)}
      </ListTools>
      {withdrawalEntry && (changeLocked || (chosen.length > 0 && !targetOnPage)) && (
        <p role="status" className="text-muted-foreground px-4 pb-3 text-sm">
          {changeLocked ? "有未存内容或待核记录，暂不能撤派。" : "撤派仅限本页单选一张可核对的未执行任务。"}
        </p>
      )}
      {canBatch && (
        <p className="text-muted-foreground px-4 pb-3 text-xs">
          每批最多 {reviewLimit} 张{excluded && ` · 已排除 ${excluded}`}
        </p>
      )}
      {notice && (
        <div className="flex flex-wrap items-center gap-2 bg-amber-500/10 px-4 py-2 text-sm">
          <span role="status">{notice}</span>
          {!locked && dirty.length > 0 && (
            <Button
              key={dirty[0].id}
              data-edit-task={dirty[0].id}
              variant="outline"
              size="sm"
              onClick={(event) => show(dirty[0], event.currentTarget)}
            >
              查看未提交任务
            </Button>
          )}
        </div>
      )}
      {pending ??
        (rows.length ? (
          <div className="overflow-x-auto">
            <table className="data-table [&_td]:px-2 [&_th]:px-2" aria-label="巡检任务列表">
              <thead>
                <tr>
                  {canSelect && <th>{header(review ? "选择本页可审任务" : "全选本页任务")}</th>}
                  <th>电站名称</th>
                  <th>工作计划</th>
                  <th>工作任务</th>
                  <th>计划开始日期</th>
                  <th>计划结束日期</th>
                  <th>状态</th>
                  <th className="text-right">操作</th>
                </tr>
              </thead>
              <tbody>
                {table.visible.map((task) => {
                  const row = action(task);
                  const { label } = row;
                  const target =
                    entry === "inspection-maintain" && label === "填报" && canAdjustPlan(task, station.id)
                      ? task
                      : undefined;
                  const checkable = withdrawalEntry && canCheckWithdrawal(task, station.id) ? task : undefined;
                  const content = workRowContent(row, show, withdrawalEntry && !checkable);
                  return (
                    <tr key={task.id} className={marked.has(task) ? "bg-muted/50" : undefined}>
                      {canSelect && <td>{checkbox(task, `选择任务 ${task.id}`)}</td>}
                      <WorkStationCell name={station.name} review={review} />
                      <td className="min-w-28 wrap-anywhere whitespace-pre-wrap">
                        {task.workPlan?.trim() || "未记录"}
                      </td>
                      <td className="min-w-36 wrap-anywhere whitespace-normal">
                        <button
                          type="button"
                          data-task={label === "查看" || label === "审核" ? task.id : undefined}
                          className="text-left text-(--series-primary) hover:underline"
                          onClick={content.open}
                        >
                          {workTitle(task)}
                        </button>
                        {content.reference}
                        <OriginalItemsNotice task={task} compact />
                        {issue.has(task) && <p className="text-xs">{issue.get(task)?.reason} · 只读</p>}
                        <span className="text-xs text-amber-800 dark:text-amber-300">{editLabel(task)}</span>
                      </td>
                      <td className="tabular-nums">{task.plannedDate || "未记录"}</td>
                      <td className="tabular-nums">{task.plannedEndDate ?? task.plannedDate ?? "未记录"}</td>
                      {content.status}
                      <td className="text-right">
                        {entry === "inspection-maintain" && label !== "查看" && (
                          <WorkActionButton
                            entry={entry}
                            taskId={task.id}
                            label="查看"
                            onClick={(e) => showTabs([task], e.currentTarget)}
                          />
                        )}
                        {content.button}
                        {entry === "inspection-maintain" && (
                          <WorkRowMenu
                            task={task}
                            locked={locked}
                            changeLocked={changeLocked}
                            checkable={!!checkable}
                            adjust={target ? (trigger) => adjust({ task: target, trigger }) : undefined}
                            history={
                              hasTaskHistory(task)
                                ? (trigger) => edit({ id: task.id, trigger, history: true })
                                : undefined
                            }
                            withdraw={
                              withdrawalEntry
                                ? (trigger) => {
                                    if (checkable) withdraw({ task: checkable, trigger, entry, fromSelection: false });
                                  }
                                : undefined
                            }
                          />
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty>{all.length ? "没有符合条件的有效巡检任务" : "本站暂无有效巡检任务"}</Empty>
        ))}
      {table.pager}
      {withdrawing && (
        <WithdrawalDialog
          task={withdrawing.task}
          trigger={withdrawing.trigger}
          stale={
            changeLocked ||
            entry !== withdrawing.entry ||
            !table.visible.includes(withdrawing.task) ||
            (withdrawing.fromSelection && targetOnPage !== withdrawing.task)
          }
          close={() => withdraw(undefined)}
          refresh={() => {
            withdraw(undefined);
            if (!changeLocked && entry === withdrawing.entry && withdrawing.task.stationId === station.id) {
              update({ taskId: withdrawing.task.id });
              reload();
            }
          }}
          verified={(active) => {
            withdraw(undefined);
            setChecked([]);
            update({ taskId: withdrawing.task.id });
            replaceActive(active);
          }}
        />
      )}
      {adjusting && (
        <RescheduleDialog
          task={adjusting.task}
          trigger={adjusting.trigger}
          stale={adjustmentLocked || entry !== "inspection-maintain" || !rows.includes(adjusting.task)}
          close={() => adjust(undefined)}
          refresh={() => {
            adjust(undefined);
            if (!adjustmentLocked) reload();
          }}
        />
      )}
      {editing && selected && (
        <WorkDialog
          trigger={editing.trigger}
          locked={locked}
          close={() => {
            edit(undefined);
            if (editing.history || editing.trigger.isConnected) return;
            requestAnimationFrame(() => resumeTaskEntry(list.current, editing.id));
          }}
          title={
            editing.history
              ? "巡检处理记录"
              : { 填报: "填报巡检任务", 补充: "补充巡检任务", 查看: "查看详情", 审核: "巡检任务审核处理" }[
                  action(selected).label
                ]
          }
          description={`任务编号 ${selected.id} · V${selected.version}`}
        >
          {noticeText}
          {editing.history ? (
            <>
              <TaskFacts task={selected} stationName={station.name} />
              <Timeline task={selected} compact />
            </>
          ) : (
            detail(selected, false)
          )}
        </WorkDialog>
      )}
    </section>
  );
  return (
    <WorkTabs
      listTitle={summaries[entry]}
      tabs={tabs}
      current={current}
      locked={locked}
      title={(task) => (canBatch && task.status === "submitted" && !taskIssue(task) ? "巡检任务审核处理" : "查看详情")}
      select={select}
      close={close}
      detail={
        current && (
          <>
            {noticeText}
            <InspectionPositions.Provider value={positions}>{detail(current, !review)}</InspectionPositions.Provider>
          </>
        )
      }
      list={main}
    />
  );
}
