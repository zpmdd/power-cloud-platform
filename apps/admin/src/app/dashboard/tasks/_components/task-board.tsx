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
import { TaskDetail } from "./task-detail";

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

export function TaskBoard() {
  const { station, role, taskId, update } = useStation();
  const tasks = useResource<Task[]>(role, stationPath(station.id, "tasks"));
  const [status, setStatus] = useState("all");
  const [query, setQuery] = useState("");
  const wrongStation = tasks.data?.some((task) => task.stationId !== station.id);
  const all = wrongStation ? [] : (tasks.data ?? []);
  const filtered = all.filter(
    (task) =>
      (status === "all" || task.status === status) &&
      [task.title, task.id, task.planId].some((value) => value.toLowerCase().includes(query.trim().toLowerCase())),
  );
  const selected = filtered.find((task) => task.id === taskId) ?? filtered[0];
  function clear() {
    setStatus("all");
    setQuery("");
  }
  function saved(next: Task) {
    tasks.replace(all.map((task) => (task.id === next.id ? next : task)));
    update({ taskId: next.id });
    clear();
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
            key={JSON.stringify([station.id, status, query])}
            tasks={filtered.filter((task) => task.status === "submitted")}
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
                        {label}（{all.filter((task) => task.status === key).length}）
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="relative">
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
            </div>
            <div className="max-h-56 divide-y overflow-y-auto @3xl:max-h-[calc(100dvh-20rem)] @3xl:min-h-44">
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
                    {task.plannedDate && <span>计划 {task.plannedDate}</span>}
                    {!task.plannedDate && task.history[0] && <span>{timestamp(task.history[0].at).slice(0, 16)}</span>}
                  </span>
                </button>
              ))}
              {!filtered.length && (
                <Empty>
                  没有符合条件的任务
                  <Button variant="outline" size="sm" onClick={clear}>
                    清除筛选
                  </Button>
                </Empty>
              )}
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
                {(selected.plannedDate || selected.planVersion !== undefined) && (
                  <div className="flex flex-wrap gap-x-5 gap-y-1 pt-1 text-[0.8125rem] tabular-nums">
                    {selected.plannedDate && (
                      <span>
                        计划日期 <time dateTime={selected.plannedDate}>{selected.plannedDate}</time>
                      </span>
                    )}
                    {selected.planVersion !== undefined && <span>方案版本 V{selected.planVersion}</span>}
                  </div>
                )}
              </div>
              <TaskDetail
                key={`${selected.id}:${selected.version}`}
                task={selected}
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
