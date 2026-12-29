"use client";

import { Suspense, useLayoutEffect, useRef, useState } from "react";

import { Plus } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";

import { PageHeading } from "../_components/controls";
import { useStation } from "../_components/scope";
import { Pending } from "../_components/state";
import { BusinessContext, useBusinessView } from "../_components/workspace/business-view";
import { MenuDestination, useMenuApplication } from "../_components/workspace/menu-application";
import { type ApprovalBatch, batchEnabled } from "./approval-batch";
import { ApprovalBatchResult } from "./approval-batch-dialog";
import { CrossDispatchButton } from "./cross-dialog";
import { CreateByPlanButton } from "./dispatch-dialog";
import { DispatchReceipt } from "./dispatch-receipt";
import { ImportReceipt } from "./import-receipt";
import { type ApprovalAnchor, canCreateAndSubmit, matchesLocation, readablePlan } from "./new-plan-approval";
import type { DirectoryFilters } from "./plan-directory";
import { NewPlanApprovalButton } from "./plan-editor";
import { PlanPanel } from "./plan-panel";
import { type ApprovalRequest, requestPath } from "./preapproval";
import {
  availablePlans,
  emptyPlanFilters,
  hasTaskHistory,
  type Production,
  type ProductionTask,
  projectName,
  taskLabel,
  taskPath,
  taskTab,
  versionedPlans,
} from "./production";
import { RecordLink, type RecordTarget } from "./record-link";
import { RequestPanel } from "./request-panel";
import { TaskList, type TaskSearch } from "./task-list";
import { WorkDispatch } from "./work-dispatch";
import { initialWorkTab } from "./work-entry";

const feedback = {
  assigned: "已调整计划日期",
  submitted: "已提交执行结果，等待审核",
  returned: "已退回运行员补充",
  archived: "已审核归档",
};

export default function Page() {
  const { station, role, actorId, username, changeNotice, month } = useStation();
  const menu = useMenuApplication();
  const resource = useResource<Production>(role, stationPath(station.id, "production"));
  const profile = useResource<{ stationId: string; project?: string }>(role, stationPath(station.id, "sites"));
  const currentProject =
    profile.data?.stationId === station.id && typeof profile.data.project === "string"
      ? profile.data.project
      : undefined;
  const entry = useBusinessView();
  const [tab, setTab] = useState<string>(() => initialWorkTab(entry));
  let instruction = "生产任务与巡检分开，执行后审核结果";
  let planLabel = "生产方案";
  if (entry === "production-items") {
    planLabel = "方案任务清单";
    instruction = "选择方案查看主任务、追加任务与执行项";
  } else if (entry === "production-plans") planLabel = "生产计划方案";
  else if (entry === "production-create") instruction = "按方案新建，先核对本站执行项和日期";
  else if (entry === "dispatch") instruction = "按本站方案下达，跨站任务可选按项目部下达";
  const tabList = useRef<HTMLDivElement>(null);
  const [locatedId, setLocatedId] = useState("");
  const [approvalAnchor, setApprovalAnchor] = useState<ApprovalAnchor>();
  const [batchReceipt, setBatchReceipt] = useState<ApprovalBatch>();
  const [record, setRecord] = useState<RecordTarget | undefined>(undefined);
  const [importReceipt, setImportReceipt] = useState<ProductionTask[]>([]);
  const [planReceipt, setPlanReceipt] = useState<ProductionTask[]>([]);
  const [workTaskId, setWorkTaskId] = useState<string>();
  const [planId, setPlanId] = useState("");
  // 刷新时面板会卸载。仅保留当前栏的查询条件，勾选和操作状态随列表销毁。
  const [planFilters, setPlanFilters] = useState<DirectoryFilters>(emptyPlanFilters);
  const [taskSearch, setTaskSearch] = useState<TaskSearch>();
  const overview = resource.data;
  const mismatch =
    (!!overview && overview.stationId !== station.id) || (!!profile.data && profile.data.stationId !== station.id);
  const malformed =
    overview !== undefined &&
    (!overview ||
      !Array.isArray(overview.plans) ||
      !overview.plans.every(readablePlan) ||
      !Array.isArray(overview.tasks) ||
      !overview.tasks.every(Boolean));
  const data =
    overview && !mismatch && !malformed
      ? {
          ...overview,
          plans: overview.plans.filter((plan) => plan.stationId === station.id),
          // 快照覆盖整份目录，剔除异站方案后不能继续用于导出。
          plansSnapshot: overview.plans.some((plan) => plan.stationId !== station.id) ? null : overview.plansSnapshot,
          tasks: overview.tasks.filter((task) => task.stationId === station.id),
        }
      : undefined;
  const versioned = data && versionedPlans(data.plans);
  const candidates = data ? availablePlans(data) : [];
  const approvals = useResource<ApprovalRequest[]>(role, versioned ? requestPath(station.id) : null);
  const requests = Array.isArray(approvals.data)
    ? approvals.data.filter((row) => row?.stationId === station.id)
    : undefined;
  const locationMismatch = requests && approvalAnchor && !matchesLocation(requests, approvalAnchor);
  const requestError = locationMismatch
    ? "预审列表与已核实的申请编号、请求号或版本不符，请重新读取。"
    : "预审列表格式异常，请刷新重试。";
  const focusStatus = role === "operator" ? "returned" : "pending";
  const requestLabel = { operator: "可修改", reviewer: "可预审", manager: "本站待审" };
  const tasks = data?.tasks ?? [];
  const execution = tasks.filter((task) => taskTab(task) === "execute");
  const review = tasks.filter((task) => taskTab(task) === "review");
  const initial = { operator: execution.length ? "execute" : "plans", reviewer: "review", manager: "history" };
  const current = tab && (tab !== "requests" || versioned) ? tab : initial[role];
  const view = record ? "history" : current;
  const dispatchNotice = view === "dispatch" ? changeNotice : undefined;
  const menuEntry = view === "requests" ? "requests" : "tasks";
  // 已撤派原号不在默认清单。站内记录只按本站完整单号读取，不并入任务或方案统计。
  const linked = useResource<ProductionTask>(
    role,
    record?.id ? `${taskPath(station.id)}/${encodeURIComponent(record.id)}` : null,
    JSON.stringify([actorId, username]),
  );
  const original = linked.data;
  const linkError =
    record?.error ??
    linked.error ??
    (original && (original.stationId !== station.id || original.id !== record?.id)
      ? "工单编号或站点与所选记录不符，请重新加载。"
      : "");
  const waiting = !!record?.id && !original;

  useLayoutEffect(() => {
    // 菜单重读可能晚于搜索框关闭。仅当焦点还在本组旧页签时跟随审核目标。
    if (view !== "requests" && view !== "review") return;
    const list = tabList.current;
    if (list?.querySelector('[role="tab"][aria-selected="false"]:focus')) {
      list.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus({ preventScroll: true });
    }
  }, [view]);

  function show(next: string, id = "", anchor?: ApprovalAnchor) {
    // 用户已在页内改选，菜单核对完成后不再执行上一次搜索。
    menu?.prepareSearch();
    setPlanFilters(emptyPlanFilters);
    if (next !== view || id || locatedId || record) setTaskSearch(undefined);
    setRecord(undefined);
    setTab(next);
    setLocatedId(id);
    setApprovalAnchor(anchor);
    setBatchReceipt(undefined);
  }

  function reloadData() {
    resource.reload();
    if (record?.id) linked.reload();
    approvals.reload();
    profile.reload();
  }

  function refresh() {
    setBatchReceipt(undefined);
    if (view === "plans") setTab("plans");
    reloadData();
  }

  function requestSaved(request: ApprovalRequest) {
    const { id, requestId, stationId, version } = request;
    show("requests", id, requestId ? { id, requestId, stationId, version } : undefined);
    setPlanId(request.planId);
    setWorkTaskId(undefined);
    reloadData();
    const message = { pending: "已提请执行前预审", returned: "预审已退回，等待修改", approved: "预审已通过并下达工单" };
    toast.success(message[request.status], {
      description: `申请 #${request.id.slice(-10)}${request.taskId ? ` · 工单 #${request.taskId.slice(-10)}` : ""} · ${request.startDate} 至 ${request.endDate}`,
    });
  }

  function issued(tasks: ProductionTask[]) {
    // A retry can return the original receipt even if the tasks have moved on.
    show("execute");
    resource.reload();
    toast.message(`生产任务下达回执 · ${tasks.length} 条`, {
      description:
        tasks.length === 1 ? `首次计划 · ${taskLabel(tasks[0])}` : `${station.name} · 项目部 ${projectName(tasks[0])}`,
    });
  }

  // 按方案新建已有独立回执弹窗。仅为直接返回执行页的方案和工作任务保留首次结果。
  function planIssued(batch: ProductionTask[]) {
    setPlanReceipt(batch);
    issued(batch);
  }

  function imported(batch: ProductionTask[]) {
    setImportReceipt(batch);
    issued(batch);
  }

  function saved(task: ProductionTask) {
    if (!data) return;
    if (data.tasks.some((row) => row.id === task.id)) {
      resource.replace({ ...data, tasks: data.tasks.map((row) => (row.id === task.id ? task : row)) });
    } else resource.reload();
    show(view);
    toast.success(feedback[task.status], { description: taskLabel(task) });
  }

  return (
    <div className="min-w-0 space-y-4">
      <Suspense fallback={null}>
        <RecordLink stationId={station.id} open={setRecord} />
        <MenuDestination
          section="production"
          current={data ? menuEntry : undefined}
          onSelect={(entry) => show(entry === "requests" || entry === "review" ? entry : "")}
        />
      </Suspense>
      {/* 方案任务清单沿用原业务键，标题用新菜单名，操作仍读取原入口。 */}
      <BusinessContext.Provider value={entry === "production-items" ? undefined : entry}>
        <PageHeading
          title={entry === "production-items" ? planLabel : "生产计划任务"}
          reload={dispatchNotice ? undefined : refresh}
          detail={
            <>
              {station.name} · 虚构演示 · {instruction}
              {role === "manager" && " · 只读"}
            </>
          }
        >
          <BusinessContext.Provider value={entry}>
            <div className="contents" inert={!!dispatchNotice}>
              {!record &&
                data &&
                overview &&
                canCreateAndSubmit(role, station.id, currentProject, overview, approvals.data) && (
                  <NewPlanApprovalButton
                    key={JSON.stringify([station.id, role, actorId, username])}
                    plans={data.plans}
                    project={currentProject}
                    refresh={refresh}
                    saved={requestSaved}
                  />
                )}
              {data && !record && versioned && role === "operator" && view !== "dispatch" && (
                <CrossDispatchButton
                  key={JSON.stringify(["dispatch", station.id, role, actorId, username])}
                  refresh={refresh}
                />
              )}
              {data && !record && versioned && role === "operator" && view !== "create" && (
                <CreateByPlanButton
                  key={station.id}
                  plans={candidates}
                  currentProject={currentProject}
                  refresh={refresh}
                  issued={issued}
                />
              )}
              {data && !record && !versioned && view !== "plans" && role === "operator" && (
                <Button onClick={() => show("plans")}>
                  <Plus />
                  按方案下达
                </Button>
              )}
            </div>
          </BusinessContext.Provider>
        </PageHeading>
      </BusinessContext.Provider>
      {data &&
        !record &&
        profile.error &&
        (view === "plans" || view === "requests" || view === "dispatch" || view === "create") && (
          <div className="flex flex-wrap items-center gap-2 text-sm" role="alert">
            <span>暂时无法读取本站档案，已有记录仍显示各自保存的项目部。</span>
            <Button variant="outline" size="sm" onClick={profile.reload}>
              重试读取档案
            </Button>
          </div>
        )}
      {role === "operator" && planReceipt.length > 0 && (
        <DispatchReceipt tasks={planReceipt} done={() => setPlanReceipt([])} />
      )}
      {linkError && (
        <div className="panel flex flex-wrap items-center gap-3 p-4" role="alert">
          <span className="text-destructive text-sm">{linkError}</span>
          <Button variant="outline" size="sm" onClick={() => show("history")}>
            查看本站维护列表
          </Button>
        </div>
      )}
      {(!data || waiting) && !linkError && (
        <Pending
          error={mismatch || malformed ? "生产数据缺失或站点信息不符，请刷新本站数据。" : resource.error}
          reload={refresh}
        />
      )}
      {data && !waiting && !linkError && (
        <Tabs
          value={view}
          onValueChange={(next) => (dispatchNotice ? toast.warning(dispatchNotice) : show(next))}
          className="min-w-0 gap-4"
        >
          <div className="overflow-x-auto border-b">
            <TabsList
              ref={tabList}
              variant="line"
              aria-label="生产计划任务"
              className="mb-0.5 max-w-full flex-wrap justify-start gap-x-2 gap-y-2 group-data-horizontal/tabs:h-auto @lg:gap-x-3 [&_button]:min-h-8 [&_button]:flex-none"
            >
              {entry === "dispatch" && <TabsTrigger value="dispatch">工作任务下达</TabsTrigger>}
              {entry === "production-create" && <TabsTrigger value="create">生产任务新建</TabsTrigger>}
              <TabsTrigger value="plans">{planLabel}</TabsTrigger>
              {versioned && (
                <TabsTrigger value="requests">
                  执行前预审
                  {requests && (
                    <span className="text-xs tabular-nums">
                      {requestLabel[role]} {requests.filter((row) => row.status === focusStatus).length}
                    </span>
                  )}
                </TabsTrigger>
              )}
              <TabsTrigger value="execute">
                任务执行
                <span className="text-xs tabular-nums">
                  {role === "operator"
                    ? `可填报 ${execution.filter(hasTaskHistory).length}`
                    : `本站待执行 ${execution.length}`}
                </span>
              </TabsTrigger>
              <TabsTrigger value="review">
                结果审核
                <span className="text-xs tabular-nums">
                  {role === "reviewer" ? `可审核 ${review.filter(hasTaskHistory).length}` : `本站待审 ${review.length}`}
                </span>
              </TabsTrigger>
              <TabsTrigger value="history">维护查询</TabsTrigger>
            </TabsList>
          </div>
          {entry === "dispatch" && (
            <TabsContent value="dispatch" className="min-w-0">
              <WorkDispatch
                key={JSON.stringify([station.id, role, actorId, username, month])}
                plans={candidates}
                catalog={data.plans}
                currentProject={currentProject}
                issued={planIssued}
                refresh={refresh}
              />
            </TabsContent>
          )}
          <TabsContent value="plans" className="min-w-0">
            <PlanPanel
              plans={data.plans}
              availablePlanIds={data.availablePlanIds}
              requests={requests}
              plansSnapshot={data.plansSnapshot}
              filters={planFilters}
              changeFilters={setPlanFilters}
              tasks={tasks}
              currentProject={currentProject}
              initialId={planId}
              initialTaskId={workTaskId}
              workTaskSupport={data.workTaskSupport === true}
              issued={planIssued}
              imported={imported}
              requestSaved={requests ? requestSaved : undefined}
              refresh={refresh}
              planSaved={(plan, taskId) => {
                setWorkTaskId(taskId);
                setPlanId(plan.id);
                show("plans");
                resource.reload();
                toast.success("已保存生产方案", { description: `${plan.name} · V${plan.version}` });
              }}
            />
          </TabsContent>
          <TabsContent value="requests" className="min-w-0">
            {batchReceipt && batchReceipt.stationId === station.id && batchEnabled(data, station.id, role) && (
              <ApprovalBatchResult receipt={batchReceipt} />
            )}
            {requests && !locationMismatch ? (
              <RequestPanel
                key={JSON.stringify([station.id, role, actorId, username, locatedId])}
                requests={requests}
                currentProject={currentProject}
                production={data}
                locatedId={locatedId}
                clearLocation={() => show("requests")}
                showPlans={() => show("plans")}
                locateTask={(task) => show(taskTab(task), task.id)}
                saved={requestSaved}
                batchSaved={(receipt) => {
                  setBatchReceipt(receipt);
                  reloadData();
                }}
                refresh={refresh}
              />
            ) : (
              <div className="panel space-y-3 p-4">
                {approvals.error && <p>执行前预审暂不可用。运行员仍可直接下达，审核员可按原流程审核执行结果。</p>}
                <Pending
                  error={approvals.data !== undefined ? requestError : approvals.error}
                  reload={approvals.reload}
                />
              </div>
            )}
          </TabsContent>
          {!record && role === "operator" && importReceipt.length > 0 && view !== "plans" && view !== "requests" && (
            <ImportReceipt
              originals={importReceipt}
              tasks={tasks}
              locate={(task) => {
                if (task.readOnly || !tasks.some((row) => row.id === task.id && row.version === task.version)) {
                  setRecord({ id: task.id });
                } else show(taskTab(task), task.id);
              }}
              dismiss={() => setImportReceipt([])}
              refresh={refresh}
            />
          )}
          {(["create", "execute", "review", "history"] as const)
            .filter((mode) => mode !== "create" || entry === "production-create")
            .map((mode) => (
              <TabsContent key={mode} value={mode} className="min-w-0">
                <TaskList
                  key={record ? `record-${record.id}` : locatedId}
                  fromRecord={!!record && mode === "history"}
                  locatedId={record?.id ?? locatedId}
                  clearLocation={() => show(mode)}
                  locateRequest={!record && requests ? (id) => show("requests", id) : undefined}
                  mode={mode}
                  retained={
                    !record && !locatedId && mode !== "execute" && mode === initialWorkTab(entry)
                      ? { search: taskSearch, change: setTaskSearch }
                      : undefined
                  }
                  currentProject={currentProject}
                  data={data}
                  rows={{ create: tasks, execute: execution, review, history: original ? [original] : tasks }[mode]}
                  issued={issued}
                  imported={imported}
                  saved={saved}
                  replaceTasks={(tasks) => resource.replace({ ...data, tasks })}
                  recheckOriginal={(id) => {
                    setRecord({ id });
                    resource.reload();
                  }}
                  refresh={() => {
                    show(mode);
                    resource.reload();
                  }}
                />
              </TabsContent>
            ))}
        </Tabs>
      )}
    </div>
  );
}
