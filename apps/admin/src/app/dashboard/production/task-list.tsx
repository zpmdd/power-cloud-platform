import { useState } from "react";

import { cn } from "cn";
import { RotateCcw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useResource } from "@/hooks/use-resource";
import { allowedActions, statusNames, timestamp } from "@/lib/power";

import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { Filter, LocatedNumber, ProjectFilter, SearchField } from "./filters";
import { ListExport } from "./list-export";
import {
  type Criteria,
  hasTaskFlow,
  hasTaskHistory,
  type Production,
  type ProductionTask,
  projectName,
  type Review,
  taskIssues,
  taskLabel,
  taskPath,
  taskQuery,
  versionedPlans,
} from "./production";
import { TaskDialog } from "./task-dialog";
import { retainsTask } from "./task-items";
import { RescheduleDialog, ReviewDialog } from "./task-operations";
import { allDates, overlapsPeriod, periodError, TaskPeriodFilter } from "./task-period-filter";

const titles = { execute: "待执行任务", review: "待审核的执行结果", history: "生产任务维护" };
const tones = {
  assigned: "bg-blue-500/10 text-(--series-primary)",
  submitted: "bg-amber-500/10 text-amber-800 dark:text-amber-300",
  returned: "bg-red-500/10 text-red-700 dark:text-red-300",
  archived: "bg-teal-500/10 text-(--series-secondary)",
};
const clear: Criteria = { q: "", project: "", category: "", year: "", month: "", planId: "", status: "" };
const months: [string, string][] = Array.from({ length: 12 }, (_, index) => [
  String(index + 1).padStart(2, "0"),
  `${index + 1} 月`,
]);

type Props = {
  mode: keyof typeof titles;
  fromRecord: boolean;
  locatedId: string;
  clearLocation: () => void;
  locateRequest?: (id: string) => void;
  data: Production;
  currentProject?: string;
  rows: ProductionTask[];
  refresh: () => void;
  saved: (task: ProductionTask) => void;
};

export function TaskList({
  mode,
  data,
  currentProject,
  rows,
  fromRecord,
  locatedId,
  clearLocation,
  locateRequest,
  refresh,
  saved,
}: Props) {
  const { role, station, month } = useStation();
  const [filters, setFilters] = useState(clear);
  const [number, setNumber] = useState("");
  const [period, setPeriod] = useState(allDates);
  const [selected, setSelected] = useState(() =>
    fromRecord && mode === "history"
      ? rows.find((task) => task.stationId === station.id && task.id === locatedId)
      : undefined,
  );
  const [adjusting, setAdjusting] = useState<ProductionTask>();
  const [selection, setChecked] = useState<ProductionTask[]>([]);
  const [decision, setDecision] = useState<Review["action"]>();
  const maintenance = mode === "history";
  const byPeriod = maintenance && !locatedId && (period.from !== "" || period.to !== "");
  const dateError = byPeriod ? periodError(period) : "";
  const enhanced = versionedPlans(data.plans);
  const batch = enhanced && mode === "review" && role === "reviewer";
  const canAdjust = enhanced && !fromRecord && mode !== "review" && role === "operator";
  const query = taskQuery(
    filters,
    data.tasks.some((task) => !!task.project),
  );
  const remote = useResource<ProductionTask[]>(role, maintenance && query ? `${taskPath(station.id)}?${query}` : null);
  const years = [
    month.slice(0, 4),
    ...data.tasks.flatMap((task) => (task.startDate ? [task.startDate.slice(0, 4)] : [])),
  ];
  const plans = Object.fromEntries([
    ...data.tasks.map((task) => [task.planId, task.planName]),
    ...data.plans.map((plan) => [plan.id, plan.name]),
  ]);
  const startPrefix = filters.month ? `${filters.year}-${filters.month}` : filters.year;
  const matching =
    maintenance && query
      ? remote.data
      : rows.filter(
          (task) =>
            (!filters.category || task.category === filters.category) &&
            (!filters.planId || task.planId === filters.planId) &&
            (!filters.status || task.status === filters.status) &&
            (!startPrefix || task.startDate.startsWith(startPrefix)) &&
            (task.title.includes(filters.q.trim()) || task.planName.includes(filters.q.trim())),
        );

  const needle = number.trim().replace(/^#/, "").toLowerCase();
  const filtering = query || filters.project || needle || byPeriod;
  const shown = matching?.filter((task) => {
    if (task.stationId !== station.id || (filters.project && projectName(task) !== filters.project)) return false;
    if (locatedId) return task.id === locatedId;
    if (dateError || (byPeriod && !overlapsPeriod(task, period))) return false;
    return task.id.toLowerCase().includes(needle) || task.approvalRequestId?.toLowerCase().includes(needle);
  });
  const canAct = (mode === "execute" && role === "operator") || (mode === "review" && role === "reviewer");
  const versions = new Map(selection.map((task) => [task.id, task]));
  const reviewable = batch ? (shown?.filter((task) => task.status === "submitted" && hasTaskHistory(task)) ?? []) : [];
  const checked = reviewable.filter((task) => {
    const selected = versions.get(task.id);
    return selected && retainsTask(selected, task);
  });
  const checkedIds = new Set(checked.map((task) => task.id));
  const selectionChanged = selection.length !== checked.length;
  // 维护页按条件另查清单，同版工单不能因切换数据来源丢失或替换已见依据。
  const overview = maintenance && query ? new Map(rows.map((task) => [task.id, task])) : undefined;
  function listMismatch(task: ProductionTask) {
    const known = overview?.get(task.id);
    return known && known.version === task.version && known.taskRevision !== task.taskRevision;
  }
  function stale(task: ProductionTask) {
    const current = shown?.find((row) => row.id === task.id);
    return !current || listMismatch(current) || !hasTaskHistory(current) || !retainsTask(task, current);
  }

  function change(patch: Partial<Criteria>) {
    setChecked([]);
    setDecision(undefined);
    setFilters((current) => ({ ...current, ...patch }));
  }

  return (
    <section className="panel overflow-hidden">
      <div className="space-y-3 p-4 @xl:px-5">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 className="panel-title">{titles[mode]}</h2>
          <span role="status" className="text-muted-foreground text-xs tabular-nums">
            本站共 {rows.length} 条{shown && (filtering || locatedId) && ` · 当前显示 ${shown.length} 条`}
            {mode === "execute" && canAct && " · 运行员可填报或补充"}
            {mode === "review" && canAct && " · 审核员可退回或归档"}
            {!canAct && !canAdjust && " · 本页只读"}
            {!locatedId && " · 年度和月份按计划开始日筛选"}
          </span>
          {!fromRecord && <ListExport title={titles[mode]} rows={shown ?? []} />}
        </div>
        {locatedId && <LocatedNumber kind="工单" id={locatedId} clear={clearLocation} />}
        <div className={locatedId ? "hidden" : "flex flex-wrap gap-2"}>
          <SearchField value={filters.q} change={(q) => change({ q })} />
          <Input
            className="w-48 max-w-full"
            type="search"
            aria-label="工单或申请编号、尾号"
            placeholder="工单或申请编号、尾号"
            value={number}
            onChange={(event) => {
              setNumber(event.target.value);
              setChecked([]);
              setDecision(undefined);
            }}
          />
          <ProjectFilter
            current={currentProject}
            rows={data.tasks}
            value={filters.project}
            change={(project) => change({ project })}
          />
          <Filter
            label="方案"
            quoteNames
            options={plans}
            value={filters.planId}
            change={(planId) => change({ planId })}
          />
          <Filter
            label="类别"
            quoteNames
            options={Object.fromEntries([...data.plans, ...data.tasks].map((row) => [row.category, row.category]))}
            value={filters.category}
            change={(category) => change({ category })}
          />
          <Filter
            label="年度"
            options={Object.fromEntries(years.map((year) => [year, `${year} 年`]))}
            value={filters.year}
            change={(year) => change({ year, month: "" })}
          />
          <Filter
            label="月份"
            options={months}
            disabled={!filters.year}
            value={filters.month}
            change={(value) => change({ month: value })}
          />
          {mode !== "review" && (
            <Filter
              label="状态"
              options={maintenance ? statusNames : { assigned: statusNames.assigned, returned: statusNames.returned }}
              value={filters.status}
              change={(status) => change({ status })}
            />
          )}
          {(filtering || number) && (
            <Button
              variant="outline"
              onClick={() => {
                change(clear);
                setNumber("");
                setPeriod(allDates);
              }}
            >
              <RotateCcw />
              重置
            </Button>
          )}
        </div>
        {maintenance && !locatedId && <TaskPeriodFilter value={period} change={setPeriod} error={dateError} />}
        {batch && shown && shown.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-muted-foreground mr-auto text-xs" role="status">
              已选 {checked.length} / {reviewable.length} 条可审工单
              {reviewable.length < shown.length && ` · ${shown.length - reviewable.length} 条资料不完整，仅可查看`}
            </span>
            {selectionChanged && (
              <Button
                variant="outline"
                onClick={() => {
                  setChecked([]);
                  setDecision(undefined);
                }}
              >
                所选工单有变，清空重选
              </Button>
            )}
            <Button
              variant="outline"
              disabled={!checked.length || selectionChanged}
              onClick={() => setDecision("return")}
            >
              批量退回
            </Button>
            <Button disabled={!checked.length || selectionChanged} onClick={() => setDecision("archive")}>
              批量通过
            </Button>
          </div>
        )}
      </div>
      {!shown && <Pending {...remote} />}
      {shown && !shown.length && !dateError && (
        <Empty>
          {locatedId && "本页未找到该工单，请刷新后在维护查询中按编号核对。"}
          {!locatedId && (filtering ? "没有符合筛选条件的生产任务" : `暂无${maintenance ? "生产任务" : titles[mode]}`)}
        </Empty>
      )}
      {shown && shown.length > 0 && (
        <div className="overflow-x-auto">
          <table className="data-table @max-lg:**:is-[td,th]:px-2">
            <thead>
              <tr>
                {batch && (
                  <th className="w-8">
                    <input
                      type="checkbox"
                      className="accent-primary size-4 align-middle"
                      aria-label="全选当前筛选的待审工单"
                      ref={(node) => {
                        if (node) node.indeterminate = checked.length > 0 && checked.length < reviewable.length;
                      }}
                      disabled={!reviewable.length}
                      checked={reviewable.length > 0 && checked.length === reviewable.length}
                      onChange={(event) => {
                        setDecision(undefined);
                        setChecked(event.target.checked ? reviewable : []);
                      }}
                    />
                  </th>
                )}
                <th>工作任务</th>
                <th className="hidden @3xl:table-cell">工作计划</th>
                <th className="hidden @lg:table-cell">计划起止日期</th>
                <th>状态</th>
                <th className="hidden @5xl:table-cell">最近操作</th>
                <th className="text-right">操作</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((task) => {
                const issue = taskIssues(task) || (listMismatch(task) && "工单核对依据已变化，请刷新");
                const complete = !issue;
                const actions = maintenance || !complete ? [] : allowedActions(role, task.status);
                const requestId = task.approvalRequestId;
                const latest = hasTaskFlow(task) ? task.history.at(-1) : undefined;
                let action = "详情";
                if (actions.includes("submit")) action = task.status === "returned" ? "重新填报" : "执行填报";
                if (actions.includes("archive")) action = "审核结果";
                return (
                  <tr key={task.id}>
                    {batch && (
                      <td>
                        <input
                          type="checkbox"
                          className="accent-primary size-4 align-middle"
                          aria-label={`选择${taskLabel(task)}`}
                          disabled={!complete}
                          checked={checkedIds.has(task.id)}
                          onChange={(event) => {
                            setDecision(undefined);
                            setChecked(
                              event.target.checked ? [...checked, task] : checked.filter((item) => item.id !== task.id),
                            );
                          }}
                        />
                      </td>
                    )}
                    <td>
                      <p className="font-medium [overflow-wrap:anywhere] whitespace-normal">{task.title}</p>
                      {!complete && (
                        <p className="text-destructive mt-1 text-xs whitespace-normal">{issue}，仅可查看</p>
                      )}
                      <p
                        title={task.id}
                        className="text-muted-foreground mt-1 text-xs [overflow-wrap:anywhere] whitespace-normal"
                      >
                        <span className="whitespace-nowrap">工单 #{task.id.slice(-10)}</span> · {task.category}
                      </p>
                      <p className="text-muted-foreground mt-1 text-xs [overflow-wrap:anywhere] whitespace-normal">
                        项目部　{projectName(task)}
                      </p>
                      {requestId && !locateRequest && (
                        <p className="text-muted-foreground mt-1 text-xs" title={requestId}>
                          申请 #{requestId.slice(-10)}
                        </p>
                      )}
                      {requestId && locateRequest && (
                        <Button
                          variant="link"
                          size="sm"
                          className="mt-1 h-auto p-0 text-xs text-(--series-primary)"
                          title={requestId}
                          aria-label={`定位原申请 #${requestId.slice(-10)} · ${taskLabel(task)}`}
                          onClick={() => locateRequest(requestId)}
                        >
                          申请 #{requestId.slice(-10)}
                        </Button>
                      )}
                      <p className="text-muted-foreground mt-1 text-xs @lg:hidden">
                        {task.startDate} 至 {task.endDate}
                      </p>
                    </td>
                    <td className="hidden max-w-60 [overflow-wrap:anywhere] whitespace-normal @3xl:table-cell">
                      {task.planName}
                      <p className="text-muted-foreground mt-1 text-xs">{task.cycle}</p>
                    </td>
                    <td className="hidden @lg:table-cell">
                      {task.startDate}
                      <span className="text-muted-foreground mx-1.5">至</span>
                      {task.endDate}
                    </td>
                    <td>
                      <span className={cn("rounded-md px-1.5 py-0.5 text-xs font-medium", tones[task.status])}>
                        {statusNames[task.status]}
                      </span>
                    </td>
                    <td className="text-muted-foreground hidden text-xs @5xl:table-cell">
                      {latest ? <time dateTime={latest.at}>{timestamp(latest.at)}</time> : "未记录"}
                    </td>
                    <td className="text-right">
                      {canAdjust && complete && task.status === "assigned" && (
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={`调整计划 ${taskLabel(task)}`}
                          onClick={() => setAdjusting(task)}
                        >
                          调期
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-(--series-primary)"
                        onClick={() => setSelected(task)}
                        aria-label={`${action} ${task.title} ${taskLabel(task)}`}
                      >
                        {action}
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {batch && decision && selection.length > 0 && (
        <ReviewDialog
          action={decision}
          tasks={selection}
          stale={selectionChanged}
          close={() => setDecision(undefined)}
          refresh={refresh}
        />
      )}
      {canAdjust && adjusting && (
        <RescheduleDialog
          task={adjusting}
          stale={stale(adjusting)}
          close={() => setAdjusting(undefined)}
          refresh={refresh}
          saved={(task) => {
            setAdjusting(undefined);
            if (maintenance && query) remote.reload();
            saved(task);
          }}
        />
      )}
      {selected && (
        <TaskDialog
          task={selected}
          stale={!maintenance && hasTaskHistory(selected) && stale(selected)}
          readOnly={maintenance}
          refresh={refresh}
          close={() => setSelected(undefined)}
          saved={(task) => {
            setSelected(undefined);
            setChecked([]);
            saved(task);
          }}
        />
      )}
    </section>
  );
}
