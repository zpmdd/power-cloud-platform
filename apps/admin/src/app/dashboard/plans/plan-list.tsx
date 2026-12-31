"use client";

import { type MouseEventHandler, type ReactNode, useEffect, useMemo, useState } from "react";

import { cn } from "cn";
import { ArrowRight, ChevronDown, ClipboardList, RotateCw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/api";
import type { Station } from "@/lib/power";
import { stationOptions } from "@/lib/station-options";

import { PageHeading } from "../_components/controls";
import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { useBusinessView } from "../_components/workspace/business-view";
import { WorkspaceLink } from "../_components/workspace/workspace";
import { ListTools, useTableRows } from "../organization/list-tools";
import { useStationBatch } from "../reports/owner-report";
import { PlanAction, PlanActionScope, planStates } from "../standards/plan-editor";
import { Items, Picker } from "../standards/shared";
import { TaskBoard } from "../tasks/_components/task-board";
import { StandardTable, WorkDialog } from "../tasks/_components/work-fields";
import { useWorkSelection } from "../tasks/_components/work-selection";
import { Assign } from "./assign";
import { DispatchValue, ExecutionScope } from "./dispatch-value";
import { FilterRow } from "./filter-grid";
import { ImportTasks } from "./import-tasks";
import {
  canAssign,
  configurationProblem,
  type Details,
  detailPath,
  loadPlans,
  type PlanRow,
  readPlanSite,
} from "./plan-data";
import { RemovePlan, selectedRemoval } from "./plan-removal";
import { PlanSwitch } from "./plan-switch";
import { RemovedPlans } from "./removed-plans";

type PlanProps = { plan: PlanRow; reload: () => void };

function plannedCount(plan: PlanRow) {
  return "legacy" in plan ? "—" : (plan.plannedExecutionCount ?? "—");
}

const reservedPlanNames = new Map([
  ["全部工作计划", "全部工作计划（计划名称）"],
  ["未记录", "未记录（计划名称）"],
]);
const reservedLabels = new Set(reservedPlanNames.values());

function workPlanLabel(value?: string) {
  const name = value?.trim();
  if (!name) return "未记录";
  // 与提示文字相同的原名用引号标明。原名自带左引号时也包一层，避免再次撞名。
  if (reservedLabels.has(name) || name.startsWith("「")) return `「${name}」`;
  return reservedPlanNames.get(name) ?? name;
}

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
  const workspace = useBusinessView() === "inspection-plans";
  const { role } = useStation();
  const { data, error } = useResource<Details>(role, "legacy" in plan ? null : detailPath(plan.stationId, plan.id));
  if ("legacy" in plan) {
    return (
      <div className="space-y-4 p-5">
        <p className="text-muted-foreground text-sm">旧版服务仅提供方案目录，暂无周期和标准版本信息。</p>
        <p className="text-sm tabular-nums">
          有效清单中已归档 {plan.archivedCount} 条 · 未归档 {plan.effectiveCount - plan.archivedCount} 条
        </p>
        {!workspace && <Assign plan={plan} reload={reload} />}
      </div>
    );
  }
  if (!data) return <Pending error={error} reload={reload} />;
  const problem = configurationProblem(plan, data);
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
        {!workspace && (
          <div className="flex flex-wrap items-center gap-2">
            <PlanAction id={plan.id} saved={reload} reload={reload} />
            {count > 0 && <Assign plan={plan} reload={reload} />}
          </div>
        )}
      </div>
      {!count && <Empty>方案暂无可执行的巡视项目</Empty>}
      {workspace ? (
        <StandardTable standards={data.standards} />
      ) : (
        data.standards.map((standard, index) => (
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
        ))
      )}
      {!workspace && role === "operator" && (
        <p className="text-muted-foreground border-t p-4 text-xs leading-relaxed @xl:px-5">
          <WorkspaceLink className="text-(--series-primary) hover:underline" href="/dashboard/standards">
            巡检标准与方案引用
          </WorkspaceLink>
        </p>
      )}
    </>
  );
}

function PlanPanel({ plan, reload, stationName }: PlanProps & { stationName?: string }) {
  return (
    <section className="panel min-w-0 overflow-hidden" aria-label="方案详情">
      <div className="space-y-4 border-b p-4 @xl:p-5">
        <div className="flex flex-wrap items-center gap-2">
          {stationName ? (
            <strong className="min-w-0 wrap-anywhere">电站名称 · {stationName}</strong>
          ) : (
            <>
              <ClipboardList className="size-5 text-(--series-primary)" />
              <h2 className="panel-title min-w-0 wrap-anywhere">{plan.name}</h2>
            </>
          )}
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
            <div>
              <dt className="text-muted-foreground text-xs">执行周期</dt>
              <dd className="mt-1">{plan.cycle}</dd>
            </div>
          )}
          <div>
            <dt className="text-muted-foreground text-xs">计划执行数</dt>
            <dd className="mt-1">{plannedCount(plan)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground text-xs">{"legacy" in plan ? "有效清单已执行" : "累计执行数"}</dt>
            <dd className="mt-1">{plan.executedCount ?? "待核"}</dd>
          </div>
          <div className="min-w-0">
            <dt className="text-muted-foreground text-xs">累计派发 {stationName && <ExecutionScope />}</dt>
            <dd className="mt-1">
              <DispatchValue plan={plan} detailed />
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-muted-foreground text-xs">描述</dt>
            <dd className="mt-1 wrap-anywhere">{"legacy" in plan ? "—" : (plan.description ?? "—")}</dd>
          </div>
          <div className="min-w-0">
            <dt className="text-muted-foreground text-xs">生产工作计划</dt>
            <dd className="mt-1 [overflow-wrap:anywhere] whitespace-pre-wrap">{workPlanLabel(plan.workPlan)}</dd>
          </div>
        </dl>
      </div>
      <Preview plan={plan} reload={reload} />
    </section>
  );
}

type Filters = { name: string; workPlan: string; enabled: string };
const initialFilters: Filters = { name: "", workPlan: "all", enabled: "all" };

function planValue(value?: string) {
  return value?.trim() ? `value:${value.trim()}` : "missing";
}

function filterRows<T extends PlanRow>(rows: T[], filters: Filters) {
  const keyword = filters.name.trim().toLowerCase();
  return rows.filter(
    (row) =>
      (filters.enabled === "all" ||
        (row.enabled === undefined ? "missing" : String(row.enabled)) === filters.enabled) &&
      (filters.workPlan === "all" || planValue(row.workPlan) === filters.workPlan) &&
      row.name.toLowerCase().includes(keyword),
  );
}

function PlanFields({
  rows,
  filters,
  change,
  children,
}: {
  rows: PlanRow[];
  filters: Filters;
  change: (next: Filters) => void;
  children?: ReactNode;
}) {
  const workspace = useBusinessView() === "inspection-plans";
  const plans = new Set(rows.map((row) => row.workPlan?.trim() || ""));
  const options: Record<string, string> = { all: "全部工作计划" };
  if (plans.has("") || filters.workPlan === "missing") options.missing = "未记录";
  for (const name of [...plans].filter(Boolean).sort((a, b) => a.localeCompare(b, "zh-CN"))) {
    options[planValue(name)] = workPlanLabel(name);
  }
  if (!Object.hasOwn(options, filters.workPlan))
    options[filters.workPlan] = workPlanLabel(filters.workPlan.slice("value:".length));
  return (
    <FilterRow layout={workspace ? "four" : "three"}>
      <div className="grid min-w-0 gap-1" title={options[filters.workPlan]}>
        <span className="text-muted-foreground text-xs">生产工作计划</span>
        <Picker
          label="生产工作计划"
          value={filters.workPlan}
          options={options}
          change={(workPlan) => change({ ...filters, workPlan })}
        />
      </div>
      {children}
      <div className="grid min-w-0 gap-1">
        <span className="text-muted-foreground text-xs">{workspace ? "状态" : "派单状态"}</span>
        <Picker
          label="筛选方案状态"
          value={filters.enabled}
          options={{
            all: "全部状态",
            ...planStates,
            ...((filters.enabled === "missing" || rows.some((row) => row.enabled === undefined)) && {
              missing: "未记录",
            }),
          }}
          change={(enabled) => change({ ...filters, enabled })}
        />
      </div>
      <div className="grid min-w-0 gap-1">
        <Label className="text-muted-foreground text-xs font-normal" htmlFor="plan-search">
          {workspace ? "名称" : "方案名称"}
        </Label>
        <Input
          id="plan-search"
          type="search"
          placeholder="输入名称关键词"
          maxLength={80}
          value={filters.name}
          onChange={(event) => change({ ...filters, name: event.target.value })}
        />
      </div>
    </FilterRow>
  );
}

// 保存后可能选中列表末尾的方案，只滚动目录，保留页面位置。
function revealSelection(node: HTMLButtonElement | null) {
  const list = node?.parentElement;
  if (!node || !list) return;
  const bottom = node.offsetTop + node.offsetHeight;
  if (node.offsetTop < list.scrollTop) list.scrollTop = node.offsetTop;
  else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
}

function Directory({
  rows,
  selectedId,
  select,
}: {
  rows: PlanRow[];
  selectedId: string;
  select: (id: string) => void;
}) {
  return (
    <section className="panel min-w-0 overflow-hidden">
      <h2 className="panel-title p-4">
        方案列表 <ExecutionScope />
        <span className="text-muted-foreground ml-1 text-xs" aria-live="polite">
          {rows.length}
        </span>
      </h2>
      <div className="relative max-h-64 divide-y overflow-y-auto border-y @3xl:max-h-[55dvh]">
        {rows.map((plan) => (
          <button
            type="button"
            key={plan.id}
            ref={selectedId === plan.id ? revealSelection : undefined}
            onClick={() => select(plan.id)}
            aria-pressed={selectedId === plan.id}
            className="hover:bg-muted/50 block w-full space-y-2.5 p-4 text-left focus-visible:-outline-offset-2 aria-pressed:bg-blue-500/7 aria-pressed:inset-shadow-[3px_0_var(--series-primary)]"
          >
            <span className="flex items-center justify-between gap-2">
              <span className="text-sm font-medium [overflow-wrap:anywhere]">{plan.name}</span>
              <Status plan={plan} />
            </span>
            <span className="text-muted-foreground flex flex-wrap justify-between gap-x-2 text-xs wrap-anywhere whitespace-pre-wrap">
              <span>工作计划　{workPlanLabel(plan.workPlan)}</span>
              {!("legacy" in plan) && <span>{plan.cycle}</span>}
            </span>
            <span className="text-muted-foreground [&_strong]:text-foreground grid grid-cols-3 gap-x-2 text-xs wrap-anywhere tabular-nums [&_strong]:font-semibold [&>span]:row-span-2 [&>span]:grid [&>span]:grid-rows-subgrid">
              <span>
                计划执行<strong>{plannedCount(plan)}</strong>
              </span>
              <span>
                累计派发
                <strong>
                  <DispatchValue plan={plan} />
                </strong>
              </span>
              <span>
                已执行<strong>{plan.executedCount ?? "待核"}</strong>
              </span>
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}

export function PlanViewButton({
  plan,
  onClick,
}: {
  plan: Pick<PlanRow, "name" | "id">;
  onClick: MouseEventHandler<HTMLButtonElement>;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="text-primary px-2"
          aria-label={`查看 ${plan.name} · ${plan.id}`}
          onClick={onClick}
        >
          查看
        </Button>
      </TooltipTrigger>
      <TooltipContent side="top">查看</TooltipContent>
    </Tooltip>
  );
}

export function DirectoryStationField({
  sites,
  value,
  change,
}: {
  sites: Station[];
  value: string;
  change: (id: string) => void;
}) {
  return (
    <label className="text-muted-foreground grid min-w-0 flex-1 basis-44 gap-1 text-xs">
      电站名称
      <select
        aria-label="电站名称"
        title="只筛选巡检方案，不切换工作台电站"
        className="bg-background text-foreground h-9 max-w-full min-w-0 rounded-md border px-2 text-sm"
        value={value}
        onChange={(event) => change(event.currentTarget.value)}
      >
        <option value="">请选择</option>
        {value && !sites.some((site) => site.id === value) && (
          <option value={value} disabled>
            原选择已失效
          </option>
        )}
        {sites.map((site) => (
          <option key={site.id} value={site.id}>
            {site.name}
          </option>
        ))}
      </select>
    </label>
  );
}

export function PlanIdentityCells({ plan }: { plan: PlanRow & { stationName: string } }) {
  return (
    <>
      <td className="min-w-[6em] wrap-anywhere whitespace-pre-wrap">{workPlanLabel(plan.workPlan)}</td>
      <td className="min-w-[6em] wrap-anywhere whitespace-normal" title={plan.stationName}>
        {plan.stationName}
      </td>
      <td className="min-w-[7em] wrap-anywhere whitespace-normal">
        {plan.name}
        <div className="text-muted-foreground text-xs">{plan.id}</div>
      </td>
    </>
  );
}

function useDirectoryScope() {
  const { station, stations } = useStation();
  const options = useMemo(() => stationOptions(stations), [stations]);
  const available = useMemo(
    () =>
      options.sites
        .filter((site) => options.selectable(site.id))
        .map((site) => ({ ...site, name: options.label(site) })),
    [options],
  );
  const [stationId, setStationId] = useState("");
  const [filters, setFilters] = useState(initialFilters);
  const [position, move] = useState({ page: 1, size: 10 });
  const [request, setRequest] = useState({ revision: 0, focus: "" });
  const sites = useMemo(() => {
    if (!stationId || (available.length === 1 && available[0].id === stationId)) return available;
    return available.filter((site) => site.id === stationId);
  }, [available, stationId]);
  function choose(id: string) {
    setStationId(id);
    if (request.focus) setRequest({ ...request, focus: "" });
  }
  function refresh(focus = "") {
    // 新建始终归工作台电站。筛选了别站时，保存后只定位本站回执。
    if (focus && stationId && stationId !== station.id) {
      setStationId(station.id);
      move({ ...position, page: 1 });
    }
    setRequest((previous) => ({ revision: previous.revision + 1, focus }));
  }
  return { options, available, stationId, choose, sites, filters, setFilters, position, move, request, refresh };
}

function InspectionPlans() {
  const scope = useDirectoryScope();
  // 与分站读取的生命周期对齐。名称、计划、状态过滤及翻页均复用本次已取得的行。
  const key = JSON.stringify([scope.available, scope.sites, scope.request.revision]);
  return <InspectionDirectory key={key} scope={scope} />;
}

function InspectionDirectory({ scope }: { scope: ReturnType<typeof useDirectoryScope> }) {
  const { station, role } = useStation();
  const { available, options, sites, filters, setFilters, stationId, choose, request } = scope;
  const { rows: reports, error } = useStationBatch(sites, readPlanSite);
  const local = (plan: PlanRow) => plan.stationId === station.id;
  const combined = reports?.flat();
  const focused = request.focus && combined?.find((plan) => local(plan) && plan.id === request.focus);
  const issue =
    error?.replace(/未生成本次合计，请重试。$/, "方案目录未载入，请重试。") ??
    (request.focus && combined && !focused ? "本站目录暂未找到刚保存的方案，请刷新核对。" : undefined);
  const rows = sites.length && !issue ? combined : undefined;
  const visible = filterRows(rows ?? [], filters);
  const table = useTableRows(visible, {}, scope);
  const {
    selected: checked,
    marked,
    setChecked,
    header,
    checkbox,
  } = useWorkSelection(visible.filter(local), table.visible.filter(local));
  const [opened, open] = useState<{ stationId: string; id: string; trigger: HTMLElement }>();
  const active = opened && table.visible.find((plan) => plan.stationId === opened.stationId && plan.id === opened.id);
  useEffect(() => {
    if (!focused) return;
    setChecked([focused]);
    setFilters((current) => (filterRows([focused], current).length ? current : initialFilters));
  }, [focused, setChecked, setFilters]);

  const picked = checked.length === 1 ? checked[0] : undefined;
  const change = (next: Filters, id = stationId) => {
    choose(id);
    setFilters(next);
    setChecked([]);
    open(undefined);
    table.first();
  };
  const refresh = () => scope.refresh();
  const saved = ({ id }: { id: string }) => scope.refresh(id);
  const canMaintain = role === "operator" && options.selectable(station.id);
  return (
    <div className="space-y-4">
      <PageHeading title="巡检方案" detail={canMaintain ? sites.length > 1 && "仅可维护工作台当前站" : "只读"}>
        <RemovedPlans sites={sites} />
      </PageHeading>
      <section className="panel min-w-0 overflow-hidden">
        <ListTools
          label="巡检方案"
          summary={
            <>
              方案目录 <ExecutionScope />
            </>
          }
          filtering={stationId !== "" || filters.name !== "" || filters.workPlan !== "all" || filters.enabled !== "all"}
          reset={() => change(initialFilters, "")}
          refresh={refresh}
          actions={
            <>
              {canMaintain && (
                <PlanAction secondary={!!picked && canAssign(role, picked)} reload={refresh} saved={saved} />
              )}
              {role === "operator" && checked.length > 0 && (
                <Button size="sm" variant="ghost" onClick={() => setChecked([])}>
                  清除已选（{checked.length}）
                </Button>
              )}
              {checked.length > 1 && <span className="text-muted-foreground text-sm">配置、移出和下达仅限单选</span>}
              {picked && role === "operator" && (
                <>
                  <span className="text-muted-foreground min-w-0 text-xs wrap-anywhere">
                    已选 {picked.name} · {picked.id}
                  </span>
                  {!("legacy" in picked) && (
                    <PlanAction key={picked.id} id={picked.id} saved={saved} reload={refresh} />
                  )}
                </>
              )}
              <RemovePlan plan={canMaintain ? selectedRemoval(checked, table.visible) : undefined} reload={refresh} />
              {picked && canAssign(role, picked) && (
                <Assign key={`${picked.id}:assign`} plan={picked} reload={refresh} />
              )}
            </>
          }
        >
          <PlanFields rows={rows ?? []} filters={filters} change={change}>
            <DirectoryStationField sites={available} value={stationId} change={(id) => change(filters, id)} />
          </PlanFields>
        </ListTools>
        {available.length < options.sites.length && (
          <p role="status" className="text-muted-foreground px-4 pb-3 text-sm">
            部分电站资料待核，目录只包含当前可选电站。
          </p>
        )}
        {!sites.length && <Empty>{stationId ? "所选电站已不可用，请重新选择。" : "当前没有可查阅方案的电站。"}</Empty>}
        {sites.length > 0 && !rows && <Pending error={issue} reload={refresh} />}
        {rows && !visible.length && <Empty>{rows.length ? "没有符合条件的方案" : "所选范围暂无巡检方案"}</Empty>}
        {visible.length > 0 && (
          <div className="overflow-x-auto">
            <table className="data-table [&_td]:px-2 [&_th]:px-2" aria-label="巡检方案目录">
              <thead>
                <tr>
                  {role === "operator" && <th>{header("全选本页方案")}</th>}
                  <th>生产工作计划</th>
                  <th>电站名称</th>
                  <th>名称</th>
                  <th className="text-right">计划执行数</th>
                  <th>执行周期</th>
                  <th className="text-right">累计派发</th>
                  <th className="text-right">累计执行数</th>
                  <th>状态</th>
                  <th className="text-right">操作</th>
                </tr>
              </thead>
              <tbody>
                {table.visible.map((plan) => (
                  <tr
                    key={JSON.stringify([plan.stationId, plan.id])}
                    className={marked.has(plan) ? "bg-muted/50" : undefined}
                  >
                    {role === "operator" && (
                      <td>{local(plan) ? checkbox(plan, `选择方案 ${plan.name} · ${plan.id}`) : "只读"}</td>
                    )}
                    <PlanIdentityCells plan={plan} />
                    <td className="max-w-28 text-right wrap-anywhere whitespace-normal">{plannedCount(plan)}</td>
                    <td className="max-w-28 wrap-anywhere whitespace-normal">
                      {"legacy" in plan ? "未记录" : plan.cycle}
                    </td>
                    <td className="max-w-32 text-right">
                      <DispatchValue plan={plan} />
                    </td>
                    <td className="text-right">{plan.executedCount ?? "待核"}</td>
                    <td>
                      {role === "operator" && local(plan) && !("legacy" in plan) ? (
                        <PlanSwitch plan={plan} saved={saved} reload={refresh} />
                      ) : (
                        <Status plan={plan} />
                      )}
                    </td>
                    <td>
                      <div className="flex justify-end">
                        <PlanViewButton
                          plan={plan}
                          onClick={(event) =>
                            open({ stationId: plan.stationId, id: plan.id, trigger: event.currentTarget })
                          }
                        />
                        {local(plan) && !("legacy" in plan) && (
                          <PlanAction id={plan.id} saved={saved} reload={refresh} />
                        )}
                        {canMaintain && local(plan) && !("legacy" in plan) && (
                          <RemovePlan row plan={plan} reload={refresh} />
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {rows && table.pager}
      </section>
      {opened && active && (
        <WorkDialog
          title="查看巡检方案详情"
          description={active.name}
          trigger={opened.trigger}
          close={() => open(undefined)}
        >
          <PlanPanel plan={active} stationName={active.stationName} reload={refresh} />
        </WorkDialog>
      )}
    </div>
  );
}

function StationPlans() {
  const { station, role } = useStation();
  const [filters, setFilters] = useState(initialFilters);
  const [selectedId, select] = useState("");
  const [request, setRequest] = useState({ focus: "" });
  const [{ rows, error }, setResult] = useState<{ rows?: PlanRow[]; error?: string }>({});
  const visible = filterRows(rows ?? [], filters);
  function reload(focus = "") {
    setResult({});
    setRequest({ focus });
  }
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void loadPlans(role, station.id, signal).then(
      (list) => {
        if (signal.aborted) return;
        if (request.focus) {
          const row = list.find((plan) => plan.id === request.focus);
          if (!row) {
            setResult({ error: "本站目录暂未找到刚保存的方案，请刷新核对。" });
            return;
          }
          select(row.id);
          setFilters((current) => (filterRows([row], current).length ? current : initialFilters));
        }
        setResult({ rows: list });
      },
      (reason) => {
        if (!signal.aborted) setResult({ error: errorMessage(reason) });
      },
    );
    return () => controller.abort();
  }, [role, station.id, request]);
  const selected = visible.find((plan) => plan.id === selectedId) ?? visible.at(0);
  function filter(next: Filters) {
    const matches = filterRows(rows ?? [], next);
    select(matches.find((row) => row.id === selected?.id)?.id ?? matches.at(0)?.id ?? "");
    setFilters(next);
  }

  return (
    <div className="space-y-5">
      <PageHeading title="巡检方案" detail={role === "operator" ? null : "只读"} reload={() => reload()}>
        <RemovedPlans sites={[station]} />
        <PlanAction
          secondary={!!selected && canAssign(role, selected)}
          reload={() => reload()}
          saved={({ id }) => reload(id)}
        />
        {role === "operator" && (
          <ImportTasks visibleIds={new Set(visible.map((row) => row.id))} reload={() => reload()} />
        )}
        <Button variant="outline" asChild>
          <WorkspaceLink href="/dashboard/tasks">
            巡检任务执行 <ArrowRight />
          </WorkspaceLink>
        </Button>
      </PageHeading>
      {!rows && <Pending error={error} reload={() => reload(request.focus)} />}
      {rows?.length === 0 && <Empty>当前站点还没有巡检方案</Empty>}
      {rows && rows.length > 0 && (
        <>
          <section aria-label="巡检方案筛选" className="panel flex flex-wrap items-end gap-3 p-4">
            <PlanFields rows={rows} filters={filters} change={filter} />
            <Button type="button" variant="outline" onClick={() => filter(initialFilters)}>
              重置
            </Button>
          </section>
          {selected ? (
            <div className="grid items-start gap-4 @3xl:grid-cols-[minmax(16rem,29%)_minmax(0,1fr)]">
              <Directory rows={visible} selectedId={selected.id} select={select} />
              <PlanPanel key={selected.id} plan={selected} reload={() => reload(selected.id)} />
            </div>
          ) : (
            <div className="panel">
              <Empty>
                没有符合条件的方案
                <Button variant="outline" size="sm" onClick={() => filter(initialFilters)}>
                  显示全部
                </Button>
              </Empty>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export function PlanList() {
  const { role, station, actorId } = useStation();
  const entry = useBusinessView();
  if (entry === "inspection-create") return <TaskBoard />;
  const directory = entry === "inspection-plans";
  return (
    <PlanActionScope key={directory ? JSON.stringify([role, actorId, station.id]) : `${role}:${station.id}`}>
      {directory ? <InspectionPlans /> : <StationPlans />}
    </PlanActionScope>
  );
}
