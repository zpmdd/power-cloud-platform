"use client";

import { useCallback, useRef, useState } from "react";

import Link from "next/link";

import { cn } from "cn";
import { BookOpenCheck, Search, Tablet } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useResource } from "@/hooks/use-resource";
import { localIdentity, stationPath } from "@/lib/api";
import { statusNames, type Task, type TaskStatus } from "@/lib/power";

import { PageHeading } from "../../_components/controls";
import { useDiscardChanges } from "../../_components/discard-changes";
import { useScopeChangeNotice, useStation } from "../../_components/scope";
import { Empty, Pending } from "../../_components/state";
import type { BusinessView } from "../../_components/workspace/business";
import { useBusinessView } from "../../_components/workspace/business-view";
import { inspectionTime } from "../../inspections/inspection";
import { FilterRow } from "../../plans/filter-grid";
import { BatchReview } from "./batch-review";
import { overlapsPeriod, PlanPeriod, startYear } from "./plan-period";
import { useTaskFilters } from "./review-list-state";
import { type EditState, OriginalItemsNotice, TaskDetail, type TaskDraft } from "./task-detail";
import { resumeTaskEntry } from "./task-focus";
import { hasWithdrawal, type TaskIssue, taskIssue, taskVersionKey } from "./task-history";
import { Withdrawals } from "./withdrawals";
import { StationField } from "./work-fields";
import { WorkList } from "./work-list";
import { matchesWorkTask, taskYear, workTag, workYear } from "./work-task";

// 两个页面独立登录，链接只指向对应模式的首页。
const padEnabled = !localIdentity || process.env.NEXT_PUBLIC_ACCOUNT_PAD === "1";
const padUrl = localIdentity ? "http://127.0.0.1:3101/" : "http://127.0.0.1:5180/";

const tones = {
  assigned: "bg-blue-500/10 text-(--series-primary)",
  submitted: "bg-amber-500/10 text-amber-800 dark:text-amber-300",
  returned: "bg-red-500/10 text-red-700 dark:text-red-300",
  archived: "bg-teal-500/10 text-(--series-secondary)",
};

function Status({ value }: { value: TaskStatus }) {
  return (
    <span className={cn("shrink-0 rounded-md px-1.5 py-0.5 text-xs font-medium", tones[value])}>
      {statusNames[value]}
    </span>
  );
}

function planValue(value?: string) {
  return value?.trim() ? `value:${value.trim()}` : "missing";
}

function isWorkList(entry: BusinessView | undefined) {
  return entry === "inspection-create" || entry === "inspection-review" || entry === "inspection-maintain";
}

export function taskYearDescription(year: string, total: number, matches: number, reversed: boolean) {
  const rule = "按任务年度筛选，未填写时按计划开始年筛选";
  if (!total || matches || reversed) return null;
  const selected = /^value:(\d{4})$/.exec(year)?.[1];
  return selected ? `${rule} · 当前筛选的任务年度为 ${selected}` : null;
}

export function workPlanOptions(
  entry: BusinessView | undefined,
  tasks: readonly Pick<Task, "workPlan">[],
  value: string,
) {
  const names = new Set(tasks.map((task) => task.workPlan?.trim() ?? "").filter(Boolean));
  // 重读后有效单可能已不含所选计划，只为当前清单筛选保留其原名。
  if (isWorkList(entry) && value.startsWith("value:")) names.add(value.slice("value:".length));
  return [...names].sort((a, b) => a.localeCompare(b, "zh-CN"));
}

function issueSummary(issues: Iterable<Pick<TaskIssue, "reason">>) {
  const counts = new Map<string, number>();
  for (const { reason } of issues) counts.set(reason, (counts.get(reason) ?? 0) + 1);
  return Array.from(counts, ([reason, count]) => `${reason} ${count} 张`).join("，");
}

function editLabel(state?: EditState) {
  if (state?.conflict) return "需重新加载核对";
  if (state?.busy) return "正在提交";
  if (state?.preparing) return "正在处理照片";
  return "修改未提交";
}

export function PlanFilter({
  label,
  value,
  options,
  change,
  disabled,
  quoteNames = false,
  allLabel = "全部",
}: {
  label: string;
  value: string;
  options: string[];
  change: (value: string) => void;
  disabled: boolean;
  quoteNames?: boolean;
  allLabel?: string;
}) {
  const choices: { value: string; title: string; textValue?: string }[] = [
    { value: "all", title: allLabel },
    { value: "missing", title: "未记录" },
    ...options.map((name) => ({
      value: planValue(name),
      title: quoteNames ? `「${name}」` : name,
      textValue: name,
    })),
  ];
  const selected = choices.find((choice) => choice.value === value)?.title;
  return (
    <div className="grid min-w-0 gap-1">
      <span className="text-muted-foreground text-xs">{label}</span>
      <Select value={value} onValueChange={change} disabled={disabled}>
        <SelectTrigger aria-label={label} title={selected} size="sm" className="w-full min-w-0 text-xs">
          <SelectValue>
            <span className="truncate whitespace-pre">{selected}</span>
          </SelectValue>
        </SelectTrigger>
        <SelectContent position="popper" align="start" className="max-w-[min(24rem,90vw)]">
          {choices.map((choice) => (
            <SelectItem
              key={choice.value}
              value={choice.value}
              title={choice.title}
              textValue={choice.textValue}
              className="[overflow-wrap:anywhere] whitespace-pre-wrap"
            >
              {choice.title}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

export function TaskBoard() {
  const { station, role, taskId, month, update } = useStation();
  const tasks = useResource<Task[]>(role, stationPath(station.id, "tasks"));
  const taskList = useRef<HTMLDivElement>(null);
  // Filtering reuses task objects. A reload, new version or new station gets fresh drafts.
  const [drafts, setDrafts] = useState(() => new WeakMap<Task, TaskDraft>());
  const [editing, setEditing] = useState(() => new Map<Task, EditState>());
  const track = useCallback((task: Task, state: EditState) => {
    setEditing((previous) => {
      const active = state.dirty || state.busy || state.conflict;
      if (!active && !previous.has(task)) return previous;
      const next = new Map(previous);
      if (active) next.set(task, state);
      else next.delete(task);
      return next;
    });
  }, []);
  const entry = useBusinessView();
  const initialYear = workYear(entry, month);
  const defaultYear = initialYear ? planValue(initialYear) : "all";
  const { status, setStatus, year, setYear, from, setFrom, to, setTo, workPlan, setWorkPlan, query, setQuery, clear } =
    useTaskFilters(entry === "inspection-review", defaultYear);
  const wrongStation = tasks.data?.some((task) => task.stationId !== station.id || hasWithdrawal(task));
  const all = wrongStation ? [] : (tasks.data ?? []);
  const dirty = all.filter((task) => editing.get(task)?.dirty);
  const busy = all.some((task) => editing.get(task)?.busy);
  const preparing = all.some((task) => editing.get(task)?.preparing);
  const locked = busy || preparing;
  let notice: string | undefined;
  if (busy) notice = "正在提交操作，请等待结果后再切换。";
  else if (preparing) notice = "正在处理照片，请等待完成或取消本次添加后再切换。";
  else if (dirty.length)
    notice = `本页有 ${dirty.length} 张任务的修改未提交。离页、切站或切换角色前，请先提交或放弃修改。`;
  useScopeChangeNotice(notice, { navigation: true });
  const { confirmDiscard, discardDialog } = useDiscardChanges(
    dirty.length > 0,
    `刷新将放弃本页全部 ${dirty.length} 张任务未提交的内容和选图，包括筛选隐藏的任务。重新加载后无法恢复。`,
  );
  const yearOf = entry ? taskYear : startYear;
  const years = new Set(all.map(yearOf).filter(Boolean));
  if (initialYear) years.add(initialYear);
  if (year.startsWith("value:")) years.add(year.slice("value:".length));
  const yearChoices = [...years].sort().reverse();
  const plans = workPlanOptions(entry, all, workPlan);
  const keyword = query.trim().toLowerCase();
  const reversed = !!from && !!to && from > to;
  const matching = all.filter(
    (task) =>
      !reversed &&
      (year === "all" || planValue(yearOf(task)) === year) &&
      overlapsPeriod(task, from, to) &&
      (workPlan === "all" || planValue(task.workPlan) === workPlan) &&
      (!keyword || matchesWorkTask(task, keyword)),
  );
  const filtered = matching.filter((task) => status === "all" || task.status === status);
  const incomplete = new Map<Task, TaskIssue>();
  const excluded: Pick<TaskIssue, "reason">[] = [];
  const reviewable: Task[] = [];
  for (const task of filtered) {
    const issue = taskIssue(task);
    if (issue) incomplete.set(task, issue);
    if (task.status !== "submitted") continue;
    if (issue) excluded.push(issue);
    else if (editing.get(task)?.conflict) excluded.push({ reason: "需重新加载核对" });
    else if (editing.get(task)?.dirty) excluded.push({ reason: "有未提交的单笔审核意见" });
    else reviewable.push(task);
  }
  const missing = tasks.data && !wrongStation && taskId && !all.some((task) => task.id === taskId) ? taskId : undefined;
  const selected = missing ? undefined : (filtered.find((task) => task.id === taskId) ?? filtered[0]);
  const retained = tasks.data && !wrongStation && (
    <Withdrawals key={JSON.stringify([station.id, role, missing])} missing={missing} />
  );
  function reload() {
    setDrafts(new WeakMap());
    setEditing(new Map());
    tasks.reload();
  }
  function refresh() {
    if (!busy) confirmDiscard(reload);
  }
  function saved(changed: Task[]) {
    const updated = new Map(changed.map((task) => [task.id, task]));
    for (const task of editing.keys()) {
      if (updated.has(task.id)) drafts.delete(task);
    }
    tasks.replace(all.map((task) => updated.get(task.id) ?? task));
    setEditing((previous) => new Map(Array.from(previous).filter(([task]) => !updated.has(task.id))));
  }
  if (isWorkList(entry)) {
    const yearDescription = taskYearDescription(year, all.length, filtered.length, reversed);
    const modes = {
      "inspection-review": "review",
      "inspection-create": "view",
      "inspection-maintain": "maintain",
    } as const;
    return (
      <div className="space-y-4">
        <PageHeading
          title="巡检任务"
          detail={[role === "manager" && "只读", yearDescription].filter(Boolean).join(" · ")}
        />
        {wrongStation ? (
          <Pending error="有效任务列表与本站或留存范围不符，请重新加载。" reload={refresh} />
        ) : (
          <WorkList
            entry={entry}
            rows={filtered}
            all={all}
            reviewable={reviewable}
            excluded={issueSummary(excluded)}
            pending={!tasks.data ? <Pending {...tasks} /> : undefined}
            issue={incomplete}
            dirty={dirty}
            notice={notice}
            locked={locked}
            saved={saved}
            replaceActive={tasks.replace}
            reload={reload}
            refresh={refresh}
            reset={clear}
            filtering={!!(status !== "all" || year !== "all" || workPlan !== "all" || query || from || to)}
            editLabel={(task) => (editing.has(task) ? editLabel(editing.get(task)) : "")}
            filters={(first) => (
              <>
                <FilterRow layout="inspections">
                  <StationField />
                  <PlanFilter
                    label="年度"
                    value={year}
                    options={yearChoices}
                    allLabel="全部年度"
                    change={(value) => {
                      setYear(value);
                      first();
                    }}
                    disabled={locked}
                  />
                  <PlanFilter
                    label="工作计划"
                    value={workPlan}
                    options={plans}
                    change={(value) => {
                      setWorkPlan(value);
                      first();
                    }}
                    disabled={locked}
                    quoteNames
                  />
                  <label
                    htmlFor="work-task"
                    className="text-muted-foreground grid min-w-0 flex-1 basis-44 gap-1 text-xs"
                  >
                    工作任务
                    <Input
                      id="work-task"
                      type="search"
                      className="text-foreground"
                      placeholder="名称、次数、日期或编号"
                      value={query}
                      onChange={(e) => {
                        setQuery(e.target.value);
                        first();
                      }}
                    />
                  </label>
                  <label className="text-muted-foreground grid min-w-0 gap-1 text-xs">
                    状态
                    <select
                      aria-label={entry === "inspection-review" ? "审核状态" : "任务状态"}
                      className="bg-background text-foreground h-9 rounded-md border px-2 text-sm"
                      value={status}
                      onChange={(e) => {
                        setStatus(e.target.value);
                        first();
                      }}
                    >
                      <option value="all">全部状态</option>
                      {Object.entries(statusNames).map(([value, label]) => (
                        <option key={value} value={value}>
                          {label}（{matching.filter((task) => task.status === value).length}）
                        </option>
                      ))}
                    </select>
                  </label>
                </FilterRow>
                <details className="order-last min-w-0 basis-full text-sm">
                  <summary
                    className="cursor-pointer text-(--series-primary)"
                    aria-description="按计划期与查询区间相交筛选，含起止日"
                  >
                    {from || to ? `计划期筛选 · ${from || "不限"} 至 ${to || "不限"}` : "按计划期筛选"}
                  </summary>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <label htmlFor="inspection-query-from" className="text-muted-foreground grid min-w-0 gap-1 text-xs">
                      查询开始日
                      <Input
                        id="inspection-query-from"
                        className="text-foreground w-auto max-w-full"
                        aria-label="查询开始日"
                        type="date"
                        value={from}
                        onChange={(e) => {
                          setFrom(e.target.value);
                          first();
                        }}
                      />
                    </label>
                    <label htmlFor="inspection-query-to" className="text-muted-foreground grid min-w-0 gap-1 text-xs">
                      查询结束日
                      <Input
                        id="inspection-query-to"
                        className="text-foreground w-auto max-w-full"
                        aria-label="查询结束日"
                        type="date"
                        value={to}
                        onChange={(e) => {
                          setTo(e.target.value);
                          first();
                        }}
                      />
                    </label>
                  </div>
                  {reversed && (
                    <p className="text-destructive" role="alert">
                      查询结束日不能早于开始日。
                    </p>
                  )}
                </details>
              </>
            )}
            detail={(task, readOnly) => (
              <TaskDetail
                key={`${task.id}:${taskVersionKey(task)}`}
                task={task}
                drafts={drafts}
                track={track}
                work={readOnly ? "view" : modes[entry]}
                refresh={refresh}
                saved={(next) => {
                  saved([next]);
                  update({ taskId: next.id });
                }}
              />
            )}
          />
        )}
        {retained}
        {discardDialog}
      </div>
    );
  }
  return (
    <div className="space-y-5">
      <PageHeading title="巡检任务执行" detail={role === "manager" ? "只读" : null} reload={busy ? undefined : refresh}>
        {role === "reviewer" && tasks.data && !wrongStation && (
          <BatchReview
            key={JSON.stringify([station.id, status, year, from, to, workPlan, query])}
            tasks={reviewable}
            excluded={issueSummary(excluded)}
            disabled={busy}
            dirtyCount={dirty.length}
            reload={reload}
            saved={saved}
          />
        )}
        {role === "operator" && station.id === "S1" && padEnabled && (
          <Button asChild variant="outline">
            <a href={padUrl} target="_blank" rel="noopener noreferrer">
              <Tablet />
              PAD 现场填报
            </a>
          </Button>
        )}
        <Button asChild variant={role === "operator" ? "default" : "outline"}>
          <Link href="/dashboard/plans">
            <BookOpenCheck />
            {role === "operator" ? "从方案生成任务" : "查看方案"}
          </Link>
        </Button>
      </PageHeading>
      {retained}
      {notice && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg bg-amber-500/10 px-4 py-3 text-sm text-amber-900 dark:text-amber-200">
          <p role="status" className="mr-auto">
            {notice}
          </p>
          {dirty.length > 0 && !busy && (
            <>
              {!locked && (!selected || !dirty.includes(selected)) && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    clear();
                    update({ taskId: dirty[0].id });
                    requestAnimationFrame(() => resumeTaskEntry(taskList.current, dirty[0].id));
                  }}
                >
                  查看未提交任务
                </Button>
              )}
              <Button size="sm" variant="outline" onClick={refresh}>
                放弃全部修改并刷新
              </Button>
            </>
          )}
        </div>
      )}
      {!tasks.data && <Pending {...tasks} />}
      {wrongStation && <Pending error="有效任务列表与本站或留存范围不符，请重新加载。" reload={refresh} />}
      {tasks.data && !wrongStation && !all.length && (
        <div className="panel">
          <Empty>
            本站暂无有效巡检任务
            {role === "operator" && (
              <Button asChild variant="outline">
                <Link href="/dashboard/plans">选择巡检方案</Link>
              </Button>
            )}
          </Empty>
        </div>
      )}
      {all.length > 0 && (
        <div className="grid items-start gap-4 @3xl:grid-cols-[minmax(17rem,33%)_minmax(0,1fr)]">
          <section className="panel overflow-hidden">
            <div className="space-y-3 border-b p-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="panel-title">
                  任务列表 <span className="text-muted-foreground ml-1 text-xs font-normal">{filtered.length}</span>
                </h2>
                <Select value={status} onValueChange={setStatus} disabled={locked}>
                  <SelectTrigger aria-label="任务状态" className="text-xs" size="sm">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent position="popper">
                    <SelectItem value="all">全部状态</SelectItem>
                    {Object.entries(statusNames).map(([key, label]) => (
                      <SelectItem key={key} value={key}>
                        {label}（{matching.filter((task) => task.status === key).length}）
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {(incomplete.size > 0 || (role === "reviewer" && excluded.length > 0)) && (
                <p
                  role="status"
                  className="rounded-md bg-amber-500/10 p-2 text-xs leading-relaxed text-amber-900 dark:text-amber-200"
                >
                  {incomplete.size > 0 &&
                    `当前筛选中 ${incomplete.size} 张任务仅可查看（${issueSummary(incomplete.values())}）。`}
                  {role === "reviewer" &&
                    excluded.length > 0 &&
                    `待审任务已排除 ${excluded.length} 张，可批审 ${reviewable.length} 张。排除原因包括${issueSummary(excluded)}。`}
                </p>
              )}
              <div className="grid grid-cols-[minmax(6rem,1fr)_minmax(0,1.6fr)] gap-2">
                <PlanFilter
                  label="计划开始年度"
                  value={year}
                  options={yearChoices}
                  change={setYear}
                  disabled={locked}
                />
                <PlanFilter
                  label="工作计划"
                  value={workPlan}
                  options={plans}
                  change={setWorkPlan}
                  disabled={locked}
                  quoteNames
                />
              </div>
              <details className="space-y-2 text-xs">
                <summary
                  className="cursor-pointer text-(--series-primary)"
                  aria-description="按计划期与查询区间相交筛选，含起止日"
                >
                  {from || to ? `计划期筛选 · ${from || "不限"} 至 ${to || "不限"}` : "按计划期筛选"}
                </summary>
                <label htmlFor="task-period-from" className="flex items-center gap-2">
                  <span className="shrink-0">查询开始日</span>
                  <Input
                    id="task-period-from"
                    disabled={locked}
                    type="date"
                    className="min-w-0 flex-1"
                    value={from}
                    aria-invalid={reversed}
                    aria-describedby={reversed ? "task-period-error" : undefined}
                    onChange={(event) => setFrom(event.target.value)}
                  />
                </label>
                <label htmlFor="task-period-to" className="flex items-center gap-2">
                  <span className="shrink-0">查询结束日</span>
                  <Input
                    id="task-period-to"
                    disabled={locked}
                    type="date"
                    className="min-w-0 flex-1"
                    value={to}
                    aria-invalid={reversed}
                    aria-describedby={reversed ? "task-period-error" : undefined}
                    onChange={(event) => setTo(event.target.value)}
                  />
                </label>
              </details>
              {reversed && (
                <p id="task-period-error" role="alert" className="text-destructive text-xs">
                  查询结束日不能早于开始日。
                </p>
              )}
              <div className="flex items-center gap-1">
                <div className="relative min-w-0 flex-1">
                  <Search className="text-muted-foreground pointer-events-none absolute top-2 left-2.5 size-4" />
                  <Input
                    type="search"
                    disabled={locked}
                    aria-label="搜索任务"
                    className="pl-8"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="名称、次数、日期或编号"
                  />
                </div>
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={clear}
                  disabled={
                    locked || (status === "all" && year === "all" && workPlan === "all" && !query && !from && !to)
                  }
                >
                  清除筛选
                </Button>
              </div>
            </div>
            <div
              ref={taskList}
              className="max-h-56 divide-y overflow-y-auto @3xl:max-h-[calc(100dvh-24rem)] @3xl:min-h-44"
            >
              {filtered.map((task) => (
                <button
                  key={task.id}
                  data-edit-task={task.id}
                  type="button"
                  disabled={locked}
                  aria-pressed={task.id === selected?.id}
                  onClick={() => update({ taskId: task.id })}
                  className="hover:bg-muted/50 block w-full space-y-2 px-4 py-3.5 text-left focus-visible:-outline-offset-2 aria-pressed:bg-blue-500/7 aria-pressed:inset-shadow-[3px_0_var(--series-primary)]"
                >
                  <span className="flex items-center justify-between gap-2 text-sm font-medium">
                    <span className="min-w-0 wrap-anywhere">{task.title}</span>
                    <Status value={task.status} />
                  </span>
                  <span className="text-muted-foreground flex flex-wrap justify-between gap-1 text-xs tabular-nums">
                    <span>#{task.id.slice(0, 8)}</span>
                    {workTag(task)}
                    <PlanPeriod task={task} />
                    {!task.plannedDate && !incomplete.get(task)?.historyIncomplete && (
                      <span>派单 {(inspectionTime(task.history[0].at) || task.history[0].at).slice(0, 16)}</span>
                    )}
                  </span>
                  <span className="text-muted-foreground block text-xs wrap-anywhere" title={task.workPlan}>
                    工作计划 {task.workPlan?.trim() || "未记录"}
                  </span>
                  {editing.has(task) && (
                    <span className="block text-xs font-medium text-amber-800 dark:text-amber-300">
                      {editLabel(editing.get(task))}
                    </span>
                  )}
                  {incomplete.has(task) && (
                    <span className="block text-xs font-medium text-amber-800 dark:text-amber-300">
                      {incomplete.get(task)?.reason} · 只读
                    </span>
                  )}
                  <OriginalItemsNotice task={task} compact />
                </button>
              ))}
              {!filtered.length && !reversed && <Empty>没有符合条件的任务</Empty>}
            </div>
          </section>
          {selected && (
            <section className="panel min-w-0 wrap-anywhere">
              <div className="space-y-1 border-b p-4 @xl:px-5">
                <div className="flex flex-wrap items-center gap-3">
                  <h2 className="font-semibold [overflow-wrap:anywhere]">{selected.title}</h2>
                  <Status value={selected.status} />
                </div>
                <p className="text-muted-foreground text-xs [overflow-wrap:anywhere]">
                  任务编号 {selected.id} · V{selected.version}
                </p>
                <div className="flex flex-wrap gap-x-5 gap-y-1 pt-1 text-[0.8125rem] [overflow-wrap:anywhere] tabular-nums">
                  {workTag(selected)}
                  <PlanPeriod task={selected} />
                  <span>执行周期 {selected.cycle?.trim() || "未记录"}</span>
                  {selected.planVersion !== undefined && <span>方案版本 V{selected.planVersion}</span>}
                  <span className="basis-full">工作计划 {selected.workPlan?.trim() || "未记录"}</span>
                </div>
              </div>
              <TaskDetail
                key={`${selected.id}:${taskVersionKey(selected)}`}
                task={selected}
                drafts={drafts}
                track={track}
                saved={(next) => {
                  saved([next]);
                  update({ taskId: next.id });
                }}
                refresh={refresh}
              />
            </section>
          )}
        </div>
      )}
      {discardDialog}
    </div>
  );
}
