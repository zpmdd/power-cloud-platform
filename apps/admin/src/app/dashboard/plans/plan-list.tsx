"use client";

import { useEffect, useState } from "react";

import Link from "next/link";

import { cn } from "cn";
import { ArrowRight, ChevronDown, ClipboardList, RotateCw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/api";

import { PageHeading } from "../_components/controls";
import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { PlanAction, planStates } from "../standards/plan-editor";
import { Items, Picker } from "../standards/shared";
import { Assign } from "./assign";
import { ImportTasks } from "./import-tasks";
import { type Details, detailPath, detailProblem, loadPlans, type PlanRow } from "./plan-data";

type PlanProps = { plan: PlanRow; reload: () => void };

function Status({ plan }: Pick<PlanProps, "plan">) {
  if (plan.enabled === undefined) return <span className="text-muted-foreground text-xs">旧版方案</span>;
  return (
    <span
      className={cn(
        "flex shrink-0 items-center gap-1.5 text-xs",
        plan.enabled ? "text-(--series-secondary)" : "text-muted-foreground",
      )}
    >
      <span className="size-1.5 rounded-full bg-current" />
      {plan.enabled ? "启用" : "停用"}
    </span>
  );
}

function Preview({ plan, reload }: PlanProps) {
  const { role, station } = useStation();
  const { data, error } = useResource<Details>(role, "legacy" in plan ? null : detailPath(station.id, plan.id));
  if ("legacy" in plan) {
    return (
      <div className="space-y-4 p-5">
        <p className="text-muted-foreground text-sm">旧版服务仅提供方案目录，暂无周期和标准版本信息。</p>
        <p className="text-sm tabular-nums">
          已归档 {plan.archivedCount} 条 · 未归档 {plan.taskCount - plan.archivedCount} 条
        </p>
        <Assign plan={plan} reload={reload} />
      </div>
    );
  }
  if (!data) return <Pending error={error} reload={reload} />;
  const problem = detailProblem(plan, data);
  if (problem)
    return (
      <div role="alert" className="text-destructive flex flex-wrap items-center gap-3 p-5 text-sm">
        {problem}
        <Button size="sm" variant="outline" onClick={reload}>
          <RotateCw />
          刷新方案
        </Button>
      </div>
    );
  const count = data.standards.reduce((total, standard) => total + standard.items.length, 0);
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3 p-4 @xl:px-5">
        <div className="space-y-1.5">
          <h3 className="text-sm font-semibold">巡检项目预览</h3>
          <p className="text-muted-foreground text-xs">
            {data.standards.length} 项标准 · {count} 个巡视项目
            {!plan.enabled && " · 方案已停用，无法生成任务"}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <PlanAction id={plan.id} saved={reload} reload={reload} />
          {count > 0 && <Assign plan={plan} reload={reload} />}
        </div>
      </div>
      {!count && <Empty>方案暂无可执行的巡视项目</Empty>}
      {data.standards.map((standard, index) => (
        <details key={standard.id} className="group border-t" open={index === 0}>
          <summary className="bg-muted/35 flex cursor-pointer list-none flex-wrap items-center gap-x-2 gap-y-1 px-4 py-3 text-sm @xl:px-5">
            <ChevronDown className="text-muted-foreground size-4 shrink-0 -rotate-90 group-open:rotate-0" />
            <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{standard.name}</span>
            <span className="text-xs font-semibold text-(--series-primary)">V{standard.version}</span>
            <span className="text-muted-foreground ml-auto text-xs">
              {standard.deviceType} · {standard.inspectionType} · {standard.items.length} 项
            </span>
          </summary>
          <Items standard={standard} />
        </details>
      ))}
      {role === "operator" && (
        <p className="text-muted-foreground border-t p-4 text-xs leading-relaxed @xl:px-5">
          点击「配置」可调整启停和周期。更新标准引用请在
          <Link className="text-(--series-primary) hover:underline" href="/dashboard/standards">
            「巡检标准」
          </Link>
          中选择「巡检方案」。
        </p>
      )}
    </>
  );
}

function PlanPanel({ plan, reload }: PlanProps) {
  return (
    <section className="panel min-w-0 overflow-hidden" aria-label="方案详情">
      <div className="space-y-4 border-b p-4 @xl:p-5">
        <div className="flex flex-wrap items-center gap-2">
          <ClipboardList className="size-5 text-(--series-primary)" />
          <h2 className="panel-title min-w-0 [overflow-wrap:anywhere]">{plan.name}</h2>
          {!("legacy" in plan) && (
            <span className="text-muted-foreground text-xs tabular-nums">方案 V{plan.version}</span>
          )}
          <div className="ml-auto">
            <Status plan={plan} />
          </div>
        </div>
        <dl className="flex flex-wrap gap-x-8 gap-y-3 text-[0.8125rem]">
          <div>
            <dt className="text-muted-foreground text-xs">方案编号</dt>
            <dd className="mt-1 [overflow-wrap:anywhere]">{plan.id}</dd>
          </div>
          {!("legacy" in plan) && (
            <>
              <div>
                <dt className="text-muted-foreground text-xs">执行周期</dt>
                <dd className="mt-1">{plan.cycle}</dd>
              </div>
              <div className="min-w-0">
                <dt className="text-muted-foreground text-xs">生产工作计划</dt>
                <dd className="mt-1 [overflow-wrap:anywhere]">{plan.workPlan || "未配置"}</dd>
              </div>
            </>
          )}
        </dl>
      </div>
      <Preview plan={plan} reload={reload} />
    </section>
  );
}

function Directory({
  reload,
  selectedId,
  select,
}: {
  reload: () => void;
  selectedId: string;
  select: (id: string) => void;
}) {
  const { station, role } = useStation();
  const [rows, setRows] = useState<PlanRow[] | null>(null);
  const [error, setError] = useState<string>();
  const [filter, setFilter] = useState("all");
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void loadPlans(role, station.id, signal).then(
      (list) => {
        if (!signal.aborted) setRows(list);
      },
      (reason) => {
        if (!signal.aborted) setError(errorMessage(reason));
      },
    );
    return () => controller.abort();
  }, [role, station.id]);

  if (!rows) return <Pending error={error} reload={reload} />;
  if (!rows.length) return <Empty>当前站点还没有巡检方案</Empty>;
  const visible = rows.filter((row) => filter === "all" || String(row.enabled) === filter);
  const selected = visible.find((row) => row.id === selectedId) ?? visible[0];
  return (
    <div className="grid items-start gap-4 @3xl:grid-cols-[minmax(16rem,29%)_minmax(0,1fr)]">
      <section className="panel overflow-hidden">
        <div className="flex items-center justify-between gap-2 p-4">
          <h2 className="panel-title">
            方案列表 <span className="text-muted-foreground ml-1 text-xs">{visible.length}</span>
          </h2>
          {rows.some((row) => row.enabled !== undefined) && (
            <div className="w-28">
              <Picker
                label="筛选方案状态"
                value={filter}
                change={setFilter}
                options={{ all: "全部状态", ...planStates }}
              />
            </div>
          )}
        </div>
        <div className="max-h-64 divide-y overflow-y-auto border-y @3xl:max-h-[55dvh]">
          {visible.map((plan) => (
            <button
              type="button"
              key={plan.id}
              onClick={() => select(plan.id)}
              aria-pressed={selected.id === plan.id}
              className="hover:bg-muted/50 block w-full space-y-2.5 p-4 text-left focus-visible:-outline-offset-2 aria-pressed:bg-blue-500/7 aria-pressed:inset-shadow-[3px_0_var(--series-primary)]"
            >
              <span className="flex items-center justify-between gap-2">
                <span className="text-sm font-medium [overflow-wrap:anywhere]">{plan.name}</span>
                <Status plan={plan} />
              </span>
              <span className="text-muted-foreground flex flex-wrap gap-x-3 gap-y-1 text-xs tabular-nums">
                {!("legacy" in plan) && <span>{plan.cycle}</span>}
                <span>
                  派单数 <strong className="text-foreground font-semibold">{plan.taskCount}</strong>
                </span>
                <span>
                  执行数 <strong className="text-foreground font-semibold">{plan.executedCount}</strong>
                </span>
              </span>
            </button>
          ))}
          {!visible.length && (
            <Empty>
              没有符合条件的方案
              <Button variant="outline" size="sm" onClick={() => setFilter("all")}>
                显示全部
              </Button>
            </Empty>
          )}
        </div>
        <p className="text-muted-foreground p-4 text-xs leading-relaxed">
          按方案累计统计。执行数为至少提交过一次的任务数，退回重提只计一次。
        </p>
      </section>
      {selected && (
        <PlanPanel
          key={selected.id}
          plan={selected}
          reload={() => {
            select(selected.id);
            reload();
          }}
        />
      )}
    </div>
  );
}

export function PlanList() {
  const { station, role } = useStation();
  const [revision, setRevision] = useState(0);
  const [selectedId, select] = useState("");
  const reload = () => setRevision((value) => value + 1);
  return (
    <div className="space-y-5">
      <PageHeading
        title="巡检方案"
        detail={
          <>
            {station.name} · {role === "operator" ? "选择方案，核对后生成巡检任务" : "只读"}
          </>
        }
        reload={reload}
      >
        <PlanAction
          reload={reload}
          saved={({ id }) => {
            select(id);
            reload();
          }}
        />
        {role === "operator" && <ImportTasks key={station.id} reload={reload} />}
        <Button variant="outline" asChild>
          <Link href="/dashboard/tasks">
            巡检任务 <ArrowRight />
          </Link>
        </Button>
      </PageHeading>
      <Directory key={`${role}:${station.id}:${revision}`} reload={reload} selectedId={selectedId} select={select} />
    </div>
  );
}
