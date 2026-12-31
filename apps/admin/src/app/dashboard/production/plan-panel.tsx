import { useState } from "react";

import { ChevronRight, ClipboardCheck, FileUp, History, Layers, PencilLine, Plus, Send } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { useResource } from "@/hooks/use-resource";
import { isSnapshot } from "@/lib/api";
import { roles, timestamp } from "@/lib/power";

import { FileButton } from "../_components/controls";
import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { useBusinessView } from "../_components/workspace/business-view";
import { FilterRow } from "../plans/filter-grid";
import { focusDialogTitle } from "./dialog-focus";
import { DispatchDialog } from "./dispatch-dialog";
import { Filter, SearchField } from "./filters";
import { ImportDialog } from "./import-dialog";
import { readablePlan } from "./new-plan-approval";
import { type DirectoryFilters, directoryRows, dispatchStatus, inspectionSnapshot, workPlanId } from "./plan-directory";
import { DirectoryExport, useInspectionDirectory } from "./plan-directory-actions";
import { PlanEditor, PlanRecordNumber } from "./plan-editor";
import { PlanWorkItems } from "./plan-work-items";
import type { ApprovalRequest } from "./preapproval";
import {
  availablePlans,
  emptyPlanFilters,
  instruction,
  type Plan,
  type PlanRevision,
  type Production,
  type ProductionTask,
  planPath,
  supportsDescriptions,
  versionedPlans,
  type WorkTask,
} from "./production";
import { planExportPath } from "./production-csv";
import { RequestDialog } from "./request-dialog";
import { WorkPlans } from "./work-plans";
import { selectedWork, taskRows } from "./work-tasks";

type Props = Pick<Production, "plans" | "plansSnapshot" | "tasks" | "availablePlanIds"> & {
  requests?: ApprovalRequest[];
  filters: DirectoryFilters;
  changeFilters: (filters: DirectoryFilters) => void;
  currentProject?: string;
  initialId: string;
  initialTaskId?: string;
  workTaskSupport: boolean;
  refresh: () => void;
  issued: (tasks: ProductionTask[]) => void;
  imported: (tasks: ProductionTask[]) => void;
  planSaved: (plan: Plan, taskId?: string) => void;
  requestSaved?: (request: ApprovalRequest) => void;
};

function monthsOf(plan: Pick<Plan, "months">) {
  return plan.months.length === 12 ? "每月" : `${plan.months.join("、")} 月`;
}

function planDownload(stationId: string, { plans, plansSnapshot, filters, availablePlanIds }: Props) {
  if (plansSnapshot === undefined) {
    return { path: "", notice: "当前服务未提供方案清单快照，无法核对版本，暂不能导出 CSV。" };
  }
  if (
    !isSnapshot(plansSnapshot) ||
    plans.some(
      (row) => row.stationId !== stationId || !row.id || !Number.isSafeInteger(row.version) || (row.version ?? 0) < 1,
    ) ||
    new Set(plans.map((row) => row.id)).size !== plans.length
  ) {
    return { path: "", notice: "本站方案清单或快照异常，暂不能导出 CSV，请刷新后重试。" };
  }
  const { query, category } = filters;
  if (category !== category.trim()) {
    return { path: "", notice: "类别首尾含空白，无法按当前条件导出，请重新选择类别。" };
  }
  const path = planExportPath(stationId, query, category, availablePlanIds === undefined ? undefined : "all");
  return { path: `${path}${path.includes("?") ? "&" : "?"}snapshot=${plansSnapshot}`, notice: "" };
}

export function PlanPanel(props: Props) {
  const { plans, tasks, currentProject, initialId, issued, imported, planSaved, requestSaved, refresh } = props;
  const { role, station } = useStation();
  const { filters, changeFilters } = props;
  const { query, category } = filters;
  const download = planDownload(station.id, props);
  // 重读后原类别可能已无方案，仍保留选项和筛空结果。
  const categories = new Set(plans.map((row) => row.category));
  if (category) categories.add(category);
  const entry = useBusinessView();
  const itemsFirst = entry === "production-items";
  const catalog = entry === "production-plans";
  const directory = catalog || itemsFirst;
  const inspection = useInspectionDirectory(catalog);
  const planType = filters.planType ?? "";
  const showProduction = planType !== "inspection";
  const showInspection = inspection.visible && planType !== "production";
  const workPlan = itemsFirst ? workPlanId(plans, initialId, filters) : "";
  const target = plans.find((row) => row.id === workPlan);
  const [taskId, setTaskId] = useState(itemsFirst && filters.planId === undefined ? props.initialTaskId : undefined);
  const [selected, setSelected] = useState(itemsFirst && filters.planId !== undefined ? "" : initialId);
  const [dialog, setDialog] = useState<"task" | "new" | "edit" | "assign" | "batch" | "request" | "import" | null>(
    null,
  );
  const close = () => setDialog(null);
  const versioned = versionedPlans(plans);
  const descriptions = supportsDescriptions(plans);
  const editable = role === "operator" && versioned;
  const candidates = availablePlans({ stationId: station.id, plans, availablePlanIds: props.availablePlanIds });
  const available = new Set(candidates);
  const hasImportPlan = candidates.some((item) => item.items.length && item.months.length);
  const rows =
    catalog && !(showInspection && inspection.pending) ? directoryRows(plans, inspection.plans ?? [], filters) : [];
  let matches: Plan[];
  if (catalog) matches = rows.flatMap((row) => (row.type === "production" ? [row.plan] : []));
  else if (itemsFirst) matches = plans.filter((row) => !workPlan || row.id === workPlan);
  else
    matches = plans.filter(
      (plan) =>
        (!category || plan.category === category) &&
        [plan.name, plan.title, plan.description ?? ""].some((value) => value.includes(query.trim())),
    );
  const plan = matches.find((row) => row.id === selected) ?? (directory ? undefined : matches[0]);
  const { activeTask, work } = selectedWork(plan, taskId);
  const canUse = !!plan && !!work && available.has(plan);
  function select(id: string, task?: WorkTask) {
    setSelected(id);
    setTaskId(task?.id);
  }
  const taskNotice = props.workTaskSupport ? "" : "当前服务仅支持方案主任务。";
  const inspectionVersion = showInspection && inspection.plans ? inspectionSnapshot(inspection.plans) : undefined;
  const productionVersion = showProduction ? (props.plansSnapshot ?? undefined) : undefined;
  const canRevise = editable && Array.isArray(props.availablePlanIds) && isSnapshot(productionVersion);
  const prior = itemsFirst && !plan ? filters.lastRetired : undefined;
  const revised =
    prior && matches.find((row) => row.id === prior.planId && row.retiredWorkTaskIds?.includes(prior.taskId));
  const productionNotice = showProduction ? download.notice : "";
  let inspectionNotice = showInspection ? inspection.notice : "";
  if (planType === "inspection" && !inspection.visible) inspectionNotice = "当前菜单未提供巡检方案，请重置条件。";
  const exportButton = (
    <FileButton
      key={download.path}
      path={download.path}
      disabled={!download.path}
      filename={`生产方案清单-${station.id}（虚构）.csv`}
    />
  );
  return (
    <div
      className={
        directory
          ? "panel min-w-0 overflow-hidden"
          : "panel grid min-w-0 grid-cols-1 overflow-hidden @4xl:grid-cols-[minmax(19rem,2fr)_minmax(0,3fr)]"
      }
    >
      {directory ? (
        <WorkPlans
          items={itemsFirst}
          plans={plans}
          available={available}
          stopSupported={catalog && canRevise}
          onRetired={
            itemsFirst && canRevise && props.workTaskSupport
              ? (parent, task) => {
                  close();
                  select("");
                  // 固定原查询（含“全部”），避免重载时又选中上次保存的任务或主任务。
                  changeFilters({
                    ...filters,
                    planId: workPlan,
                    lastRetired: parent.version
                      ? { planId: parent.id, taskId: task.id, version: parent.version }
                      : undefined,
                  });
                }
              : undefined
          }
          rows={itemsFirst ? taskRows(plans, workPlan, query) : rows}
          planType={planType}
          allowInspection={inspection.visible}
          canCreateInspection={!!inspection.plans}
          filterType={(planType) => {
            select("");
            changeFilters({ ...filters, planType });
          }}
          active={work ? plan : undefined}
          activeTask={activeTask}
          select={select}
          addTask={itemsFirst && editable && props.workTaskSupport ? () => setDialog("task") : undefined}
          query={query}
          search={(query) => {
            select("");
            changeFilters(
              itemsFirst ? { ...filters, query, planId: workPlan, lastRetired: undefined } : { ...filters, query },
            );
          }}
          planId={workPlan}
          filterPlan={(id) => {
            select("");
            changeFilters({ ...filters, planId: id, lastRetired: undefined });
          }}
          refresh={refresh}
          reset={() => {
            select("");
            changeFilters(itemsFirst ? { ...emptyPlanFilters, planId: "" } : emptyPlanFilters);
          }}
          edit={
            editable
              ? (row, task) => {
                  if (row) select(row.id, task);
                  setDialog(row ? "edit" : "new");
                }
              : undefined
          }
          actions={
            !itemsFirst && (
              <DirectoryExport
                key={JSON.stringify([station.id, planType, query, productionVersion, inspectionVersion])}
                rows={rows}
                production={productionVersion}
                inspection={inspectionVersion}
                disabled={!!productionNotice || !!inspectionNotice}
                refresh={refresh}
              />
            )
          }
          notice={itemsFirst ? taskNotice : [productionNotice, inspectionNotice].filter(Boolean).join(" ")}
        />
      ) : (
        <section className="min-w-0 border-b @4xl:border-r @4xl:border-b-0">
          <div className="space-y-3 p-4 @xl:p-5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="panel-title">生产计划方案</h2>
              {editable && (
                <Button size="sm" variant="outline" onClick={() => setDialog("new")}>
                  <Plus />
                  新增方案
                </Button>
              )}
            </div>
            {currentProject && (
              <p className="text-muted-foreground text-xs [overflow-wrap:anywhere]">本站档案项目部　{currentProject}</p>
            )}
            <FilterRow layout="pair">
              <div className="grid gap-1">
                <span className="text-muted-foreground text-xs font-medium">方案或任务</span>
                <SearchField
                  value={query}
                  change={(query) => changeFilters({ ...filters, query })}
                  placeholder={descriptions ? "搜索方案名称、任务或说明" : undefined}
                />
              </div>
              <Filter
                showLabel
                label="类别"
                quoteNames
                value={category}
                change={(category) => changeFilters({ ...filters, category })}
                options={Array.from(categories, (name): [string, string] => [name, name])}
              />
            </FilterRow>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-muted-foreground text-xs">
                当前筛选 {matches.length} 个方案
                {download.path && (matches.length ? descriptions && " · 导出含方案说明" : " · 仅导出表头")}
              </span>
              {exportButton}
            </div>
            {download.notice && (
              <p role="status" className="text-muted-foreground text-xs">
                {download.notice}
              </p>
            )}
            {editable && (
              <div className="space-y-1.5 border-t pt-3">
                <Button variant="outline" disabled={!hasImportPlan} onClick={() => setDialog("import")}>
                  <FileUp />
                  导入生产任务 CSV
                </Button>
                {!hasImportPlan && <p className="text-muted-foreground text-sm">暂无含执行项的可新派生产方案。</p>}
              </div>
            )}
          </div>
          <div className="max-h-56 divide-y overflow-y-auto border-t @4xl:max-h-[calc(100dvh-24rem)] @4xl:min-h-48">
            {matches.map((row) => (
              <button
                key={row.id}
                type="button"
                aria-pressed={row.id === plan?.id}
                onClick={() => setSelected(row.id)}
                className="hover:bg-muted/50 flex w-full items-center justify-between gap-3 border-l-2 border-transparent px-4 py-3.5 text-left transition-colors focus-visible:-outline-offset-2 aria-pressed:border-(--series-primary) aria-pressed:bg-(--series-primary)/5 @xl:px-5"
              >
                <span className="min-w-0 space-y-1 [overflow-wrap:anywhere]">
                  <span className="block font-medium">{row.name}</span>
                  {row.description && (
                    <span className="text-muted-foreground line-clamp-2 text-xs leading-5">{row.description}</span>
                  )}
                  <span className="text-muted-foreground block text-xs">
                    {row.category} · {row.cycle} · {row.items.length} 个执行项
                    {!available.has(row) && ` · ${dispatchStatus(row, false)}`}
                  </span>
                </span>
                <ChevronRight aria-hidden className="text-muted-foreground size-4 shrink-0" />
              </button>
            ))}
          </div>
          {!plans.length && <Empty>本站暂无生产方案{editable && "，可先新增方案。"}</Empty>}
          {plans.length > 0 && !plan && (
            <Empty>
              没有匹配的生产方案
              <Button variant="outline" size="sm" onClick={() => changeFilters(emptyPlanFilters)}>
                重置筛选
              </Button>
            </Empty>
          )}
        </section>
      )}
      {prior && revised && (
        <div className="flex flex-wrap items-center gap-2 p-4 text-sm wrap-anywhere">
          <p role="status">
            {revised.name} · {prior.planId} · 追加任务 {prior.taskId} 已退出编排。请重新选择当前任务。
          </p>
          <PlanHistory plan={revised} initialVersion={prior.version} />
        </div>
      )}
      {plan && taskId && !work && (
        <div className="p-4 text-sm wrap-anywhere">
          <p role="status">原追加任务 {taskId} 已不在当前编排，请重新选择。</p>
          {plan.version !== undefined && <PlanHistory plan={plan} />}
        </div>
      )}
      {plan && work && (
        <section className="min-w-0 space-y-5 p-4 @xl:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 space-y-1 [overflow-wrap:anywhere]">
              <h2 className="panel-title whitespace-pre-wrap">{work.title}</h2>
              <p className="text-muted-foreground text-xs leading-5">
                {plan.name}
                {plan.version && ` · V${plan.version}`} · {work.cycle} · {monthsOf(work)}执行
              </p>
              {versioned && <p className="text-muted-foreground text-xs">方案编号　{plan.id}</p>}
            </div>
            {plan.version !== undefined && <PlanHistory key={plan.id} plan={plan} />}
          </div>
          <PlanScope plan={plan} requests={props.requests} available={canUse} />
          {descriptions && (
            <div className="space-y-1 text-sm">
              <h3 className="font-medium">方案说明</h3>
              <p className="text-muted-foreground [overflow-wrap:anywhere] whitespace-pre-wrap">
                {plan.description || "未填写"}
              </p>
            </div>
          )}
          {activeTask && (
            <p className="text-muted-foreground text-sm wrap-anywhere">
              追加任务 {activeTask.id} · 批量、导入和预审仅限主任务。
            </p>
          )}
          {canUse && !activeTask && role === "operator" && (
            <div className="flex flex-wrap gap-2">
              <Button disabled={!plan.items.length} onClick={() => setDialog("assign")}>
                <Send />
                下达生产任务
              </Button>
              {editable && (
                <>
                  <Button variant="outline" onClick={() => setDialog("batch")}>
                    <Layers />
                    批量下达
                  </Button>
                  {requestSaved && (
                    <Button variant="outline" disabled={!plan.items.length} onClick={() => setDialog("request")}>
                      <ClipboardCheck />
                      提请审核
                    </Button>
                  )}
                  <Button variant="outline" onClick={() => setDialog("edit")}>
                    <PencilLine />
                    编辑方案
                  </Button>
                </>
              )}
            </div>
          )}
          <PlanWorkItems plan={plan} tasks={tasks} taskId={itemsFirst ? (activeTask?.id ?? null) : undefined} />
          {canUse && editable && requestSaved && dialog === "request" && (
            <RequestDialog
              source={plan}
              plans={candidates}
              currentProject={currentProject}
              close={close}
              refresh={refresh}
              saved={requestSaved}
            />
          )}
          {canUse && (dialog === "assign" || dialog === "batch") && role === "operator" && (
            <DispatchDialog
              plan={plan}
              plans={candidates}
              currentProject={currentProject}
              batch={dialog === "batch"}
              issued={issued}
              close={close}
              refresh={refresh}
            />
          )}
        </section>
      )}
      {editable && dialog === "import" && (
        <ImportDialog currentProject={currentProject} close={close} refresh={refresh} imported={imported} />
      )}
      {editable && target && available.has(target) && props.workTaskSupport && dialog === "task" && (
        <PlanEditor plan={target} task="new" plans={plans} close={close} refresh={refresh} saved={planSaved} />
      )}
      {editable && (dialog === "new" || (dialog === "edit" && canUse)) && (
        <PlanEditor
          plan={dialog === "edit" ? plan : undefined}
          task={itemsFirst && dialog === "edit" ? (activeTask ?? "main") : undefined}
          plans={plans}
          close={close}
          refresh={refresh}
          saved={planSaved}
        />
      )}
    </div>
  );
}

export function PlanScope({
  plan,
  requests,
  available,
}: {
  plan: Plan;
  requests?: ApprovalRequest[];
  available: boolean;
}) {
  const pending = requests?.filter(
    (row) => row.stationId === plan.stationId && row.planId === plan.id && row.status === "pending",
  );
  return (
    <div className="text-muted-foreground space-y-1 text-sm wrap-anywhere">
      {!available && <p>{dispatchStatus(plan, available)} · 整份方案只读，已下达工单仍按原件办理。</p>}
      {!!plan.retiredWorkTaskIds?.length && (
        <p>已退出编排的追加任务编号　{plan.retiredWorkTaskIds.join("、")}。原内容见退出前的方案版本。</p>
      )}
      {pending?.length ? (
        <details>
          <summary className="cursor-pointer">全方案待预审 {pending.length} 条 · 未下达</summary>
          {pending.map((row) => (
            <p key={row.id}>
              申请 #{row.id} · 申请 V{row.version} · 引用方案 V{row.planVersion}
              {(!available || row.planVersion !== plan.version) && " · 原申请保留，仅可退回"}
            </p>
          ))}
        </details>
      ) : (
        <p>全方案待预审　{pending ? "0 条" : "未取得"}</p>
      )}
    </div>
  );
}

export function RevisionTask({ item, main }: { item: WorkTask; main: boolean }) {
  return (
    <div className="space-y-1 border-t pt-2">
      <p className="text-muted-foreground text-xs">
        {main ? "主任务" : <PlanRecordNumber label="任务编号" id={item.id} />}
      </p>
      <p className="flex flex-wrap items-baseline gap-x-3 whitespace-pre-wrap">
        <span>
          {item.title} · {item.category}
        </span>
        <span className="text-balance">
          {item.cycle} · <span className="inline-block max-w-full text-balance">{monthsOf(item)}</span>
        </span>
      </p>
      <ul className="text-muted-foreground space-y-1 text-xs">
        {item.items.map((field) => (
          <li key={field.id}>
            {field.label} · {instruction(field)}
          </li>
        ))}
      </ul>
    </div>
  );
}

function PlanHistory({ plan, initialVersion }: { plan: Plan; initialVersion?: number }) {
  const { role, station } = useStation();
  const [open, setOpen] = useState(false);
  const stopped = plan.enabled === false;
  const resource = useResource<(PlanRevision | null)[]>(
    role,
    open || stopped ? `${planPath(station.id, plan.id)}/history` : null,
    String(plan.version),
  );
  const history = resource.data;
  const valid =
    Array.isArray(history) &&
    history.every(
      (entry): entry is PlanRevision =>
        entry !== null &&
        readablePlan(entry.plan) &&
        entry.plan.stationId === station.id &&
        entry.plan.id === plan.id &&
        entry.version === entry.plan.version &&
        Number.isSafeInteger(entry.version) &&
        entry.version > 0,
    );
  const current = valid
    ? history.find((entry) => entry.version === plan.version && entry.plan.enabled === false)
    : undefined;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="ghost">
          <History />
          {initialVersion ? `查看退出前版本 V${initialVersion}` : "版本记录"}
        </Button>
      </DialogTrigger>
      {stopped && (
        <p className="basis-full text-sm wrap-anywhere whitespace-pre-wrap">
          停用原因　
          {history === undefined && !resource.error ? "读取中…" : current?.reason || "未取得，请核对版本记录"}
        </p>
      )}
      <DialogContent
        onOpenAutoFocus={focusDialogTitle}
        className="max-h-[90dvh] grid-cols-1 overflow-y-auto wrap-anywhere sm:max-w-lg"
      >
        <DialogHeader>
          <DialogTitle tabIndex={-1}>方案版本记录</DialogTitle>
          <DialogDescription className="flex flex-wrap items-baseline gap-x-3">
            <span className="text-balance">{station.name}</span>
            <span className="text-balance">{plan.name}</span>
            <PlanRecordNumber id={plan.id} />
          </DialogDescription>
        </DialogHeader>
        {history === undefined && <Pending {...resource} />}
        {history !== undefined && !valid && (
          <Pending error="方案记录与本站原编号或版本不符，请重读。" reload={resource.reload} />
        )}
        {valid && history.length === 0 && <Empty>暂无方案版本记录</Empty>}
        {valid &&
          history
            .slice()
            .reverse()
            .map((entry) => (
              <details
                key={entry.version}
                open={entry.version === (initialVersion ?? plan.version)}
                className="min-w-0 space-y-2 wrap-anywhere not-first-of-type:border-t not-first-of-type:pt-3"
              >
                <summary className="cursor-pointer font-medium">
                  V{entry.version} · {entry.plan.name}
                  {entry.plan.enabled === false && " · 已停止新派"}
                </summary>
                <p className="text-muted-foreground flex flex-wrap items-baseline gap-x-3 text-xs">
                  <span>{entry.role ? roles[entry.role].name : "初始版本"}</span>
                  {entry.at && (
                    <time className="whitespace-nowrap tabular-nums" dateTime={entry.at}>
                      {timestamp(entry.at)}
                    </time>
                  )}
                </p>
                {entry.reason && <p className="whitespace-pre-wrap">{entry.reason}</p>}
                {!!entry.plan.retiredWorkTaskIds?.length && (
                  <p className="flex flex-wrap items-baseline gap-x-3">
                    {entry.plan.retiredWorkTaskIds.map((id, index) => (
                      <PlanRecordNumber key={id} id={id} label={index === 0 ? "已退出编排" : undefined} />
                    ))}
                  </p>
                )}
                <p className="whitespace-pre-wrap">
                  方案说明　{entry.plan.description ? entry.plan.description : "未记录"}
                </p>
                {[entry.plan, ...(entry.plan.workTasks ?? [])].map((item) => (
                  <RevisionTask
                    key={item === entry.plan ? "main" : `task:${item.id}`}
                    item={item}
                    main={item === entry.plan}
                  />
                ))}
              </details>
            ))}
      </DialogContent>
    </Dialog>
  );
}
