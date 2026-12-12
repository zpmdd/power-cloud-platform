"use client";

import { useState } from "react";

import Link from "next/link";

import { cn } from "cn";
import { BookOpenCheck, Search, Tablet } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useResource } from "@/hooks/use-resource";
import { localIdentity, stationPath } from "@/lib/api";
import { statusNames, type Task, type TaskStatus, timestamp } from "@/lib/power";

import { PageHeading } from "../../_components/controls";
import { useStation } from "../../_components/scope";
import { Empty, Pending } from "../../_components/state";
import { BatchReview } from "./batch-review";
import { overlapsPeriod, PlanPeriod, startYear } from "./plan-period";
import { TaskDetail, type TaskDraft } from "./task-detail";
import { type TaskIssue, taskIssue } from "./task-history";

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

function issueSummary(issues: Iterable<TaskIssue>) {
  const counts = new Map<string, number>();
  for (const { reason } of issues) counts.set(reason, (counts.get(reason) ?? 0) + 1);
  return Array.from(counts, ([reason, count]) => `${reason} ${count} 张`).join("，");
}

function PlanFilter({
  label,
  value,
  options,
  change,
  quoteNames = false,
}: {
  label: string;
  value: string;
  options: string[];
  change: (value: string) => void;
  quoteNames?: boolean;
}) {
  const choices: { value: string; title: string; textValue?: string }[] = [
    { value: "all", title: "全部" },
    { value: "missing", title: "未记录" },
    ...options.map((name) => ({
      value: planValue(name),
      title: quoteNames ? `「${name}」` : name,
      textValue: name,
    })),
  ];
  const selected = choices.find((choice) => choice.value === value)?.title;
  return (
    <div className="min-w-0 space-y-1">
      <span className="text-muted-foreground text-xs">{label}</span>
      <Select value={value} onValueChange={change}>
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
  const { station, role, taskId, update } = useStation();
  const tasks = useResource<Task[]>(role, stationPath(station.id, "tasks"));
  // Filtering reuses task objects. A reload, new version or new station gets fresh drafts.
  const [drafts] = useState(() => new WeakMap<Task, TaskDraft>());
  const [status, setStatus] = useState("all");
  const [year, setYear] = useState("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [workPlan, setWorkPlan] = useState("all");
  const [query, setQuery] = useState("");
  const wrongStation = tasks.data?.some((task) => task.stationId !== station.id);
  const all = wrongStation ? [] : (tasks.data ?? []);
  const years = [...new Set(all.map(startYear).filter(Boolean))].sort().reverse();
  const plans = [...new Set(all.map((task) => task.workPlan?.trim() ?? "").filter(Boolean))].sort((a, b) =>
    a.localeCompare(b, "zh-CN"),
  );
  const keyword = query.trim().toLowerCase();
  const reversed = !!from && !!to && from > to;
  const matching = all.filter(
    (task) =>
      !reversed &&
      (year === "all" || planValue(startYear(task)) === year) &&
      overlapsPeriod(task, from, to) &&
      (workPlan === "all" || planValue(task.workPlan) === workPlan) &&
      [task.title, task.id, task.planId].some((value) => value.toLowerCase().includes(keyword)),
  );
  const filtered = matching.filter((task) => status === "all" || task.status === status);
  const incomplete = new Map<Task, TaskIssue>();
  const excluded: TaskIssue[] = [];
  const reviewable: Task[] = [];
  for (const task of filtered) {
    const issue = taskIssue(task);
    if (issue) incomplete.set(task, issue);
    if (task.status !== "submitted") continue;
    if (issue) excluded.push(issue);
    else reviewable.push(task);
  }
  const selected = filtered.find((task) => task.id === taskId) ?? filtered[0];
  function clear() {
    setStatus("all");
    setYear("all");
    setFrom("");
    setTo("");
    setWorkPlan("all");
    setQuery("");
  }
  function saved(next: Task) {
    tasks.replace(all.map((task) => (task.id === next.id ? next : task)));
    update({ taskId: next.id });
  }
  return (
    <div className="space-y-5">
      <PageHeading
        title="巡检任务"
        detail={`${station.name} · ${role === "manager" ? "只读" : "按任务追溯填报和审核记录"}`}
        reload={tasks.reload}
      >
        {role === "reviewer" && tasks.data && !wrongStation && (
          <BatchReview
            key={JSON.stringify([station.id, status, year, from, to, workPlan, query])}
            tasks={reviewable}
            excluded={issueSummary(excluded)}
            refresh={tasks.reload}
          />
        )}
        {role === "operator" && !localIdentity && (
          <Button asChild variant="outline">
            <a href="http://127.0.0.1:5180/" target="_blank" rel="noopener noreferrer">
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
      {!tasks.data && <Pending {...tasks} />}
      {wrongStation && <Pending error="任务列表与当前站点不符，请重新加载。" reload={tasks.reload} />}
      {tasks.data && !wrongStation && !all.length && (
        <div className="panel">
          <Empty>
            本站暂无巡检任务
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
                <Select value={status} onValueChange={setStatus}>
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
              {incomplete.size > 0 && (
                <p
                  role="status"
                  className="rounded-md bg-amber-500/10 p-2 text-xs leading-relaxed text-amber-900 dark:text-amber-200"
                >
                  当前筛选中 {incomplete.size} 张任务仅可查看（{issueSummary(incomplete.values())}）。
                  {role === "reviewer" &&
                    excluded.length > 0 &&
                    `待审任务已排除 ${excluded.length} 张，可批审 ${reviewable.length} 张。`}
                </p>
              )}
              <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-2">
                <PlanFilter label="计划开始年度" value={year} options={years} change={setYear} />
                <PlanFilter label="工作计划" value={workPlan} options={plans} change={setWorkPlan} quoteNames />
              </div>
              <details className="space-y-2 text-xs">
                <summary className="cursor-pointer text-(--series-primary)">
                  {from || to ? `计划期筛选 · ${from || "不限"} 至 ${to || "不限"}` : "按计划期筛选"}
                </summary>
                <label htmlFor="task-period-from" className="flex items-center gap-2">
                  <span className="shrink-0">查询开始日</span>
                  <Input
                    id="task-period-from"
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
                    type="date"
                    className="min-w-0 flex-1"
                    value={to}
                    aria-invalid={reversed}
                    aria-describedby={reversed ? "task-period-error" : undefined}
                    onChange={(event) => setTo(event.target.value)}
                  />
                </label>
                <p className="text-muted-foreground">含起止日。与计划期重叠的任务只列一次。</p>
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
                    aria-label="搜索任务"
                    className="pl-8"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="任务名称或编号"
                  />
                </div>
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={clear}
                  disabled={status === "all" && year === "all" && workPlan === "all" && !query && !from && !to}
                >
                  清除筛选
                </Button>
              </div>
            </div>
            <div className="max-h-56 divide-y overflow-y-auto @3xl:max-h-[calc(100dvh-24rem)] @3xl:min-h-44">
              {filtered.map((task) => (
                <button
                  key={task.id}
                  type="button"
                  aria-pressed={task.id === selected?.id}
                  onClick={() => update({ taskId: task.id })}
                  className="hover:bg-muted/50 block w-full space-y-2 px-4 py-3.5 text-left focus-visible:-outline-offset-2 aria-pressed:bg-blue-500/7 aria-pressed:inset-shadow-[3px_0_var(--series-primary)]"
                >
                  <span className="flex items-center justify-between gap-2 text-sm font-medium">
                    <span className="truncate">{task.title}</span>
                    <Status value={task.status} />
                  </span>
                  <span className="text-muted-foreground flex flex-wrap justify-between gap-1 text-xs tabular-nums">
                    <span>#{task.id.slice(0, 8)}</span>
                    <PlanPeriod task={task} />
                    {!task.plannedDate && !incomplete.get(task)?.historyIncomplete && (
                      <span>派单 {timestamp(task.history[0].at).slice(0, 16)}</span>
                    )}
                  </span>
                  <span className="text-muted-foreground block truncate text-xs" title={task.workPlan}>
                    工作计划 {task.workPlan?.trim() || "未记录"}
                  </span>
                  {incomplete.has(task) && (
                    <span className="block text-xs font-medium text-amber-800 dark:text-amber-300">
                      {incomplete.get(task)?.reason} · 只读
                    </span>
                  )}
                </button>
              ))}
              {!filtered.length && !reversed && <Empty>没有符合条件的任务</Empty>}
            </div>
          </section>
          {selected && (
            <section className="panel">
              <div className="space-y-1 border-b p-4 @xl:px-5">
                <div className="flex flex-wrap items-center gap-3">
                  <h2 className="font-semibold [overflow-wrap:anywhere]">{selected.title}</h2>
                  <Status value={selected.status} />
                </div>
                <p className="text-muted-foreground text-xs [overflow-wrap:anywhere]">
                  任务编号 {selected.id} · V{selected.version}
                </p>
                <div className="flex flex-wrap gap-x-5 gap-y-1 pt-1 text-[0.8125rem] [overflow-wrap:anywhere] tabular-nums">
                  <PlanPeriod task={selected} />
                  <span>执行周期 {selected.cycle?.trim() || "未记录"}</span>
                  {selected.planVersion !== undefined && <span>方案版本 V{selected.planVersion}</span>}
                  <span className="basis-full">工作计划 {selected.workPlan?.trim() || "未记录"}</span>
                </div>
              </div>
              <TaskDetail
                key={`${selected.id}:${selected.version}`}
                task={selected}
                drafts={drafts}
                saved={saved}
                refresh={tasks.reload}
              />
            </section>
          )}
        </div>
      )}
    </div>
  );
}
