import { type ReactNode, useState } from "react";

import { Info, PencilLine, Plus } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { stationOptions } from "@/lib/station-options";

import { useStation } from "../_components/scope";
import { ListTools, RowInfo, useTableRows } from "../organization/list-tools";
import { FilterRow } from "../plans/filter-grid";
import { RemovePlan } from "../plans/plan-removal";
import { RemovedPlans } from "../plans/removed-plans";
import { PlanAction } from "../standards/plan-editor";
import type { Configuration } from "../standards/shared";
import { Filter, SearchField } from "./filters";
import { dispatchStatus, planTypes, selectedInspectionRemoval } from "./plan-directory";
import { InspectionDetails } from "./plan-directory-actions";
import { retireTarget, stopTarget } from "./plan-stop";
import { RetireTrigger, StopDialog, type StopTarget, StopTrigger } from "./plan-stop-dialog";
import { currentWorkTasks, instruction, type Plan, type WorkTask } from "./production";
import type { WorkRow } from "./work-tasks";

export function ExecutionItems({ plan, actions }: { plan?: Pick<Plan, "items">; actions?: ReactNode }) {
  return (
    <section className="min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2 p-4">
        <h3 className="panel-title">工作任务执行项</h3>
        {actions}
      </div>
      <div className="overflow-x-auto">
        <table className="data-table [&_td]:px-2 [&_th]:px-2" aria-label="工作任务执行项">
          <thead>
            <tr>
              <th>执行项描述</th>
              <th>填报类型</th>
              <th className="text-right">操作</th>
            </tr>
          </thead>
          <tbody>
            {plan?.items.map((item) => (
              <tr key={item.id}>
                <td className="wrap-anywhere whitespace-pre-wrap">{item.label}</td>
                <td>{{ text: "文本", integer: "整数", choice: "单选" }[item.type]}</td>
                <td className="text-right">
                  <Popover>
                    <PopoverTrigger asChild>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="text-primary"
                        aria-label={`填报要求 · ${item.label}`}
                      >
                        填报要求
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent
                      align="end"
                      aria-label={`填报要求 · ${item.label}`}
                      className="max-h-[65dvh] w-[min(22rem,88vw)] overflow-y-auto text-sm wrap-anywhere"
                    >
                      <h3 className="font-medium">填报要求 · {item.label}</h3>
                      {instruction(item)}
                    </PopoverContent>
                  </Popover>
                </td>
              </tr>
            ))}
            {!plan?.items.length && (
              <tr>
                <td colSpan={3} className="text-muted-foreground text-center">
                  暂无数据
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

type Props = {
  items: boolean;
  plans: Plan[];
  available: ReadonlySet<Plan>;
  stopSupported: boolean;
  onRetired?: (plan: Plan, task: WorkTask) => void;
  rows: WorkRow[];
  planType: string;
  filterType: (value: string) => void;
  allowInspection: boolean;
  canCreateInspection: boolean;
  notice: string;
  active?: Plan;
  activeTask?: WorkTask;
  select: (id: string, task?: WorkTask) => void;
  query: string;
  search: (value: string) => void;
  planId: string;
  filterPlan: (id: string) => void;
  reset: () => void;
  addTask?: () => void;
  edit?: (plan?: Plan, task?: WorkTask) => void;
  refresh: () => void;
  actions?: ReactNode;
};

export function WorkPlans({
  items,
  plans,
  available,
  stopSupported,
  onRetired,
  rows,
  planType,
  filterType,
  allowInspection,
  canCreateInspection,
  notice,
  active,
  activeTask,
  addTask,
  select,
  query,
  search,
  planId,
  filterPlan,
  reset,
  edit,
  refresh,
  actions,
}: Props) {
  const { station, stations } = useStation();
  const [preview, setPreview] = useState<Configuration>();
  const [stopping, setStopping] = useState<StopTarget>();
  const [checked, setChecked] = useState<string[]>([]);
  const { visible, first, pager } = useTableRows(rows, {});
  const shown = items ? rows : visible;
  const all = !!shown.length && shown.every((row) => checked.includes(row.key));
  const single = checked.length === 1 ? rows.find((row) => row.key === checked[0]) : undefined;
  const selected = stopSupported || onRetired ? stopTarget(checked, shown, station.id, available) : undefined;
  const retiring = onRetired ? retireTarget(checked, shown, station.id, available) : undefined;
  function stale(target: StopTarget) {
    const { plan, task, row } = target;
    if (!available.has(plan)) return true;
    if (task && !onRetired) return true;
    if (!task && !stopSupported && (!onRetired || currentWorkTasks(plan).length)) return true;
    if (row) return !shown.some((entry) => entry.type === "production" && entry.plan === plan && entry.task === task);
    return task ? retiring?.plan !== plan || retiring.task !== task : selected !== plan;
  }
  const label = items ? "方案任务清单" : "生产计划方案";
  const chosen = planId ? plans.find((p) => p.id === planId) : undefined;
  const planOptions = items
    ? plans.map((p): [string, string] => [p.id, available.has(p) ? p.name : `${p.name}（${dispatchStatus(p, false)}）`])
    : [];
  const planLabel = planId ? (chosen?.name ?? "原方案已不在当前清单") : "全部方案";
  if (planId && !chosen) planOptions.push([planId, planLabel]);
  const canAddTask = !!addTask && !!chosen && available.has(chosen);
  const createInspection = canCreateInspection && planType !== "production";
  const inspectionActions =
    !items && allowInspection && planType !== "production" && stationOptions(stations).selectable(station.id);
  function view(row: WorkRow) {
    select(row.type === "production" ? row.plan.id : "", row.task);
    if (row.type === "inspection") setPreview(row.plan);
  }
  function restart() {
    first();
    setChecked([]);
  }
  return (
    <div
      className={
        items ? "grid min-w-0 divide-y @4xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] @4xl:divide-x @4xl:divide-y-0" : ""
      }
    >
      <section className="min-w-0">
        <ListTools
          label={label}
          summary={
            items ? (
              <>
                {planLabel} · {rows.length} 项{" "}
                <RowInfo label="主任务与追加任务" icon={<Info aria-hidden />}>
                  执行月份限定开始月，任务随方案保存版本。主任务无独立编号，可修订，不能单独退出。默认下达、批量、导入及预审使用主任务。
                </RowInfo>
              </>
            ) : (
              <>
                共 {rows.length} 条
                <RowInfo label="方案目录与导出" icon={<Info aria-hidden />}>
                  导出包含全部匹配方案。{allowInspection && "巡检仅列已保存版本，生产和巡检分别配置与下达。"}
                </RowInfo>
              </>
            )
          }
          filtering={Boolean(query || planId || planType)}
          refresh={refresh}
          onSearch={first}
          reset={() => {
            restart();
            reset();
          }}
          actions={
            <>
              {addTask && (
                <Button size="sm" variant={canAddTask ? "default" : "outline"} disabled={!canAddTask} onClick={addTask}>
                  <Plus />
                  新增任务
                </Button>
              )}
              {edit && planType !== "inspection" && (
                <Button size="sm" variant={canAddTask ? "outline" : "default"} onClick={() => edit()}>
                  <Plus />
                  {items ? "新增方案及任务" : "新增生产方案"}
                </Button>
              )}
              {createInspection && (
                <PlanAction secondary={!!edit && planType !== "inspection"} saved={refresh} reload={refresh} />
              )}
              {single?.type === "inspection" && (
                <PlanAction key={single.key} id={single.plan.id} saved={refresh} reload={refresh} />
              )}
              {edit && planType !== "inspection" && single?.type !== "inspection" && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!single || !shown.includes(single) || !available.has(single.plan)}
                  onClick={() => {
                    if (single) edit(single.plan, single.task);
                  }}
                >
                  <PencilLine />
                  修改
                </Button>
              )}
              {stopSupported && single?.type !== "inspection" && <StopTrigger plan={selected} open={setStopping} />}
              {onRetired && <RetireTrigger target={retiring} open={setStopping} />}
              {onRetired && selected && !currentWorkTasks(selected).length && (
                <StopTrigger wholePlan plan={selected} open={setStopping} />
              )}
              {inspectionActions && (
                <div className="flex min-w-0 flex-wrap items-center gap-1.5 border-l pl-2">
                  <span className="text-muted-foreground text-xs">巡检方案</span>
                  <RemovePlan plan={selectedInspectionRemoval(checked, shown)} reload={refresh} />
                  <RemovedPlans sites={[station]} />
                </div>
              )}
              {actions}
              {!!checked.length && (
                <Button size="sm" variant="ghost" onClick={() => setChecked([])}>
                  清空已选 {checked.length} 项
                </Button>
              )}
            </>
          }
        >
          <FilterRow layout="pair">
            {items && (
              <Filter
                showLabel
                label="生产计划方案"
                quoteNames
                options={planOptions}
                value={planId}
                change={(id) => {
                  restart();
                  filterPlan(id);
                }}
              />
            )}
            <div className="grid min-w-0 gap-1">
              <span className="text-muted-foreground text-xs font-medium">{items ? "任务内容" : "计划名称"}</span>
              <SearchField
                value={query}
                placeholder={items ? "输入任务内容" : "请输入计划名称"}
                change={(value) => {
                  restart();
                  search(value);
                }}
              />
            </div>
            {!items && (
              <Filter
                showLabel
                label="计划类型"
                value={planType}
                options={allowInspection ? planTypes : { production: planTypes.production }}
                change={(value) => {
                  restart();
                  filterType(value);
                }}
              />
            )}
          </FilterRow>
        </ListTools>
        {notice && (
          <p role="status" className="px-4 py-2 text-sm">
            {notice}
          </p>
        )}
        <div className="max-h-[55dvh] overflow-auto">
          <table className="data-table [&_td]:px-2 [&_th]:px-2" aria-label={label}>
            <thead className="bg-card sticky top-0 z-10">
              <tr>
                <th className="w-9">
                  <input
                    type="checkbox"
                    aria-label="全选本页"
                    disabled={!shown.length}
                    checked={all}
                    ref={(node) => {
                      if (node) node.indeterminate = !all && shown.some((row) => checked.includes(row.key));
                    }}
                    onChange={(e) => {
                      const rest = checked.filter((id) => !shown.some((row) => row.key === id));
                      setChecked(e.target.checked ? [...rest, ...shown.map((row) => row.key)] : rest);
                    }}
                  />
                </th>
                {items ? (
                  <>
                    <th>任务类别</th>
                    <th>任务描述</th>
                    <th>执行周期</th>
                    <th>执行月份</th>
                  </>
                ) : (
                  <>
                    <th>计划名称</th>
                    <th>计划类型</th>
                    <th>计划描述</th>
                  </>
                )}
                <th className="text-right">操作</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((row) => (
                <tr
                  key={row.key}
                  className={row.plan === active && row.task === activeTask ? "bg-(--series-primary)/5" : ""}
                >
                  <td>
                    <input
                      type="checkbox"
                      checked={checked.includes(row.key)}
                      aria-label={`选择 ${planTypes[row.type]} · ${row.plan.name} · ${row.task?.id ?? row.plan.id}`}
                      onChange={(e) => {
                        setChecked(e.target.checked ? [...checked, row.key] : checked.filter((id) => id !== row.key));
                        if (e.target.checked) select(row.type === "production" ? row.plan.id : "", row.task);
                      }}
                    />
                  </td>
                  {items && row.type === "production" && row.span && (
                    <td rowSpan={row.span} className="min-w-20 wrap-anywhere whitespace-pre-wrap">
                      {(row.task ?? row.plan).category}
                    </td>
                  )}
                  <td className="wrap-anywhere whitespace-pre-wrap">
                    <button
                      type="button"
                      className="text-left font-medium text-(--series-primary) hover:underline"
                      aria-pressed={
                        row.type === "production" ? active === row.plan && row.task === activeTask : undefined
                      }
                      onClick={() => view(row)}
                    >
                      {items && row.type === "production" ? (row.task ?? row.plan).title : row.plan.name}
                    </button>
                    {items && row.type === "production" && (
                      <RowInfo label={row.plan.name} icon={<Info />}>
                        {row.plan.description || "暂无说明"}
                      </RowInfo>
                    )}
                    {row.type === "production" && !available.has(row.plan) && (
                      <p className="text-muted-foreground text-xs">{dispatchStatus(row.plan, false)} · 只读</p>
                    )}
                    {items && (
                      <p className="text-muted-foreground text-xs">
                        {!planId && `${row.plan.name} · `}
                        {row.task ? `任务 ${row.task.id}` : "主任务"}
                      </p>
                    )}
                    {!items && (
                      <p className="text-muted-foreground text-xs">
                        {row.plan.id} · {row.plan.version ? `V${row.plan.version}` : "旧版未标版本"}
                      </p>
                    )}
                  </td>
                  {items && row.type === "production" ? (
                    <>
                      <td className="max-w-32 wrap-anywhere whitespace-normal">{(row.task ?? row.plan).cycle}</td>
                      <td className="max-w-40 min-w-20 whitespace-normal">
                        {(row.task ?? row.plan).months.join("、")}
                      </td>
                    </>
                  ) : (
                    <>
                      <td>
                        {planTypes[row.type]}
                        {row.type === "inspection" && (
                          <p className="text-muted-foreground text-xs">{row.plan.enabled ? "启用" : "停用"}</p>
                        )}
                      </td>
                      <td className="wrap-anywhere whitespace-pre-wrap">{row.plan.description || "—"}</td>
                    </>
                  )}
                  <td className="text-primary text-right [&_button]:px-2">
                    {row.type === "production" && edit && available.has(row.plan) ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={`修改 ${row.plan.name} ${row.task?.id ?? ""}`}
                        onClick={() => edit(row.plan, row.task)}
                      >
                        修改
                      </Button>
                    ) : (
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`查看 ${row.plan.name} · ${row.task?.id ?? row.plan.id}`}
                        onClick={() => view(row)}
                      >
                        查看
                      </Button>
                    )}
                    {row.type === "inspection" && <PlanAction id={row.plan.id} saved={refresh} reload={refresh} />}
                    {stopSupported && row.type === "production" && available.has(row.plan) && (
                      <StopTrigger row plan={stopTarget(row, shown, station.id, available)} open={setStopping} />
                    )}
                    {onRetired && row.type === "production" && available.has(row.plan) && row.task && (
                      <RetireTrigger row target={retireTarget(row, shown, station.id, available)} open={setStopping} />
                    )}
                    {onRetired &&
                      row.type === "production" &&
                      available.has(row.plan) &&
                      !row.task &&
                      !currentWorkTasks(row.plan).length && (
                        <StopTrigger
                          row
                          wholePlan
                          plan={stopTarget(row, shown, station.id, available)}
                          open={setStopping}
                        />
                      )}
                    {inspectionActions && row.type === "inspection" && (
                      <RemovePlan row plan={row.plan} reload={refresh} />
                    )}
                  </td>
                </tr>
              ))}
              {!shown.length && (
                <tr>
                  <td colSpan={items ? 6 : 5} className="text-muted-foreground text-center">
                    {notice ? "当前暂无可显示的记录，请核对目录提示。" : "暂无数据"}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {!items && pager}
      </section>
      {allowInspection && preview && <InspectionDetails plan={preview} close={() => setPreview(undefined)} />}
      {stopping && (
        <StopDialog
          target={stopping}
          stale={stale(stopping)}
          close={() => setStopping(undefined)}
          refresh={(verified) => {
            setStopping(undefined);
            if (verified && stopping.action === "retireWorkTask") {
              setChecked([]);
              onRetired?.(stopping.plan, stopping.task);
            }
            refresh();
          }}
        />
      )}
      {items && (
        <div className="border-t @4xl:border-t-0 @4xl:border-l">
          <ExecutionItems plan={activeTask ?? active} />
        </div>
      )}
    </div>
  );
}
