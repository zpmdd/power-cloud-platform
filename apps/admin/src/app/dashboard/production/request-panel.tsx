import { useState } from "react";

import { cn } from "cn";

import { Button } from "@/components/ui/button";
import { timestamp } from "@/lib/power";

import { useStation } from "../_components/scope";
import { Empty } from "../_components/state";
import { FilterRow } from "../plans/filter-grid";
import { type ApprovalBatch, type BatchAction, batchEnabled, canIssue, pendingApproval } from "./approval-batch";
import { ApprovalBatchDialog } from "./approval-batch-dialog";
import { Filter, LocatedNumber, ProjectFilter, SearchField } from "./filters";
import { ListExport } from "./list-export";
import {
  type ApprovalRequest,
  availableActions,
  displayApprovalNote,
  requestDates,
  requestPlanLabel,
  requestPlanNumber,
  requestPlanTitle,
  requestStates,
} from "./preapproval";
import { availablePlans, type Production, type ProductionTask, projectName, taskLabel, taskTab } from "./production";
import { RequestDialog } from "./request-dialog";
import { TaskDialog } from "./task-dialog";

const tones = {
  pending: "bg-amber-500/10 text-amber-800 dark:text-amber-300",
  returned: "bg-red-500/10 text-red-700 dark:text-red-300",
  approved: "bg-teal-500/10 text-(--series-secondary)",
};

type RequestFilters = Record<keyof typeof emptyRequestFilters, string>;

type Props = {
  filters: RequestFilters;
  updateFilters: (filters: RequestFilters) => void;
  requests: ApprovalRequest[];
  currentProject?: string;
  production: Production;
  locatedId: string;
  clearLocation: () => void;
  locateTask: (task: ProductionTask) => void;
  saved: (request: ApprovalRequest) => void;
  batchSaved: (receipt: ApprovalBatch) => void;
  refresh: () => void;
  showPlans: () => void;
};

const destinations = { execute: "任务执行", review: "结果审核", history: "维护查询" };
export const emptyRequestFilters = { query: "", project: "", planId: "", year: "", category: "", status: "" };

function startYear(row: ApprovalRequest) {
  return /^(\d{4})-\d{2}-\d{2}$/.exec(row.startDate)?.[1] ?? "未记录";
}

// 申请本身保存最近一次送审的类别。区分缺失值和名称恰好为“未记录”的类别。
function submittedCategory({ category }: ApprovalRequest) {
  return typeof category === "string" && category.trim() ? category : null;
}

function categoryOption(row: ApprovalRequest) {
  const name = submittedCategory(row);
  return name === null ? "未记录" : `「${name}」`;
}

function requestOptions(requests: ApprovalRequest[], filters: RequestFilters) {
  // A plan may have been renamed since submission. Group the submitted names by ID.
  const plans = new Map<string, Set<string>>();
  const years = new Set<string>();
  const categories = new Set<string>();
  for (const row of requests) {
    const id = requestPlanNumber(row);
    const names = plans.get(id) ?? new Set<string>();
    if (row.planName && row.planId) names.add(row.planName);
    plans.set(id, names);
    years.add(startYear(row));
    categories.add(categoryOption(row));
  }
  if (filters.planId && !plans.has(filters.planId)) plans.set(filters.planId, new Set());
  if (filters.category) categories.add(filters.category);
  if (filters.year) years.add(filters.year);
  return {
    plans: Array.from(plans, ([id, names]): [string, string] => [
      id,
      names.size ? `${id} · ${[...names].join(" / ")}` : id,
    ]),
    years: [...years]
      .sort((a, b) => (Number(b) || 0) - (Number(a) || 0))
      .map((year): [string, string] => [year, year === "未记录" ? year : `${year} 年`]),
    categories: Array.from(categories, (name): [string, string] => [name, name]),
  };
}

export function RequestPanel({
  filters,
  updateFilters,
  requests,
  currentProject,
  production,
  locatedId,
  clearLocation,
  locateTask,
  saved,
  batchSaved,
  refresh,
  showPlans,
}: Props) {
  const { station, role } = useStation();
  const [selection, setSelection] = useState<Set<ApprovalRequest>>(() => new Set());
  const [decision, setDecision] = useState<BatchAction | undefined>(undefined);
  function setFilters(value: RequestFilters) {
    if (decision) return;
    updateFilters(value);
    setSelection(new Set());
  }
  const { query, project, status, planId, year, category } = filters;
  const [selected, setSelected] = useState<ApprovalRequest>();
  const [task, setTask] = useState<ProductionTask>();
  const options = requestOptions(requests, filters);
  const needle = query.trim().replace(/^#/, "").toLowerCase();
  const filtering = Boolean(needle || status || project || planId || year || category);
  const rows = locatedId
    ? requests.filter((row) => row.id === locatedId)
    : requests.filter(
        (row) =>
          (!status || row.status === status) &&
          (!project || projectName(row) === project) &&
          (!planId || requestPlanNumber(row) === planId) &&
          (!year || startYear(row) === year) &&
          (!category || categoryOption(row) === category) &&
          [row.title, row.planName, row.planId, row.id, row.taskId].some((text) =>
            text?.toLowerCase().includes(needle),
          ),
      );
  const tasks = new Map(
    production.tasks.filter((item) => item.stationId === station.id).map((item) => [item.id, item]),
  );
  const pending = requests.filter((row) => row.status === "pending").length;
  const returned = requests.filter((row) => row.status === "returned").length;
  const batch = batchEnabled(production, station.id, role);
  const unique =
    new Set(requests.map((row) => row.id)).size === requests.length &&
    new Set(requests.map((row) => row.requestId)).size === requests.length;
  // 使用本次读取的行对象。即使刷新后编号相同，也不能把旧勾选套到新版。
  const eligible = new Set(batch && unique ? rows.filter((row) => pendingApproval(row, station.id)) : []);
  const checked = Array.from(eligible).filter((row) => selection.has(row));
  const candidates = availablePlans(production);
  const stale = checked.some((row) => !canIssue(row, candidates));
  return (
    <section className="panel min-w-0 overflow-hidden">
      <div className="space-y-3 p-4 @xl:px-5">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 className="panel-title">预审申请</h2>
          <span role="status" className="text-muted-foreground text-xs tabular-nums">
            本站共 {requests.length} 条 · 待预审 {pending} · 已退回 {returned} · 已通过{" "}
            {requests.length - pending - returned}
            {(locatedId || filtering) && ` · 当前显示 ${rows.length} 条`}
          </span>
          {!locatedId && filtering && (
            <Button variant="outline" size="sm" onClick={() => setFilters(emptyRequestFilters)}>
              重置
            </Button>
          )}
          <ListExport
            title="执行前预审"
            rows={rows.map((row) => ({
              ...row,
              taskId: row.taskId ?? null,
              planName: requestPlanLabel(row),
              category: submittedCategory(row) ?? "未记录",
            }))}
          />
        </div>
        {locatedId ? (
          <LocatedNumber kind="申请" id={locatedId} clear={clearLocation} />
        ) : (
          (requests.length > 0 || filtering) && (
            <FilterRow layout="three">
              <div className="grid gap-1">
                <span className="text-muted-foreground text-xs font-medium">计划、任务或编号</span>
                <SearchField
                  value={query}
                  change={(query) => setFilters({ ...filters, query })}
                  placeholder="计划名称或编号、任务、申请或工单编号"
                />
              </div>
              <ProjectFilter
                retainValue
                showLabel
                current={currentProject}
                rows={requests}
                value={project}
                change={(project) => setFilters({ ...filters, project })}
              />
              <Filter
                showLabel
                label="工作计划编号"
                value={planId}
                change={(planId) => setFilters({ ...filters, planId })}
                options={options.plans}
              />
              <Filter
                showLabel
                label="计划开始年"
                value={year}
                change={(year) => setFilters({ ...filters, year })}
                options={options.years}
              />
              <Filter
                showLabel
                label="最近送审类别"
                value={category}
                change={(category) => setFilters({ ...filters, category })}
                options={options.categories}
              />
              <Filter
                showLabel
                label="预审状态"
                value={status}
                change={(status) => setFilters({ ...filters, status })}
                options={requestStates}
              />
              {filtering && (
                <Button variant="outline" size="sm" onClick={() => setFilters(emptyRequestFilters)}>
                  重置筛选
                </Button>
              )}
            </FilterRow>
          )
        )}
        {batch && rows.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-muted-foreground mr-auto text-xs" role="status">
              已选 {checked.length} / {eligible.size} 条待预审申请
              {!unique && " · 申请编号或请求号重复，请刷新核对"}
              {unique &&
                rows.some((row) => row.status === "pending" && !eligible.has(row)) &&
                " · 资料不完整的申请不可批量办理"}
              {stale && " · 所选方案有变化，只可退回"}
            </span>
            <Button variant="outline" disabled={!checked.length} onClick={() => setDecision("return")}>
              批量退回
            </Button>
            <Button disabled={!checked.length || stale} onClick={() => setDecision("approve")}>
              批量通过
            </Button>
          </div>
        )}
      </div>
      {!rows.length ? (
        <Empty>
          {locatedId && "本站未找到该申请，请刷新核对。"}
          {!locatedId && (requests.length ? "没有符合筛选条件的预审申请" : "本站暂无预审申请")}
          {!locatedId && !requests.length && role === "operator" && (
            <Button variant="outline" size="sm" onClick={showPlans}>
              选择生产方案
            </Button>
          )}
        </Empty>
      ) : (
        <div className="overflow-x-auto">
          <table className="data-table @max-lg:[&_td]:px-2 @max-lg:[&_th]:px-2" aria-label="执行前预审">
            <thead>
              <tr>
                {batch && (
                  <th className="w-8">
                    <input
                      type="checkbox"
                      aria-label="全选当前筛选的待预审申请"
                      className="accent-primary size-4 align-middle"
                      ref={(node) => {
                        if (node) node.indeterminate = checked.length > 0 && checked.length < eligible.size;
                      }}
                      checked={eligible.size > 0 && checked.length === eligible.size}
                      disabled={!eligible.size || !!decision}
                      onChange={(event) => setSelection(event.target.checked ? eligible : new Set())}
                    />
                  </th>
                )}
                <th>送审计划</th>
                <th className="hidden @2xl:table-cell">任务类别</th>
                <th className="hidden @3xl:table-cell">计划起止日期</th>
                <th>预审状态</th>
                <th className="hidden @4xl:table-cell">最近说明或意见</th>
                <th className="text-right">操作</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const latest = Array.isArray(row.history) ? row.history.at(-1) : undefined;
                const access = availableActions(role, station.id, row, candidates);
                let action = "详情";
                if (access.review) action = "预审";
                if (access.resubmit) action = "修改重送";
                const candidate = row.taskId ? tasks.get(row.taskId) : undefined;
                const linked =
                  candidate?.approvalRequestId && candidate.approvalRequestId !== row.id ? undefined : candidate;
                const dates = requestDates(row);
                const categoryName = submittedCategory(row) ?? "未记录";
                return (
                  <tr key={row.id}>
                    {batch && (
                      <td>
                        <input
                          type="checkbox"
                          aria-label={`选择预审申请 #${row.id} · V${row.version}`}
                          className="accent-primary size-4 align-middle"
                          disabled={!eligible.has(row) || !!decision}
                          checked={eligible.has(row) && selection.has(row)}
                          onChange={(event) => {
                            const next = new Set(checked);
                            if (event.target.checked) next.add(row);
                            else next.delete(row);
                            setSelection(next);
                          }}
                        />
                      </td>
                    )}
                    <td className="max-w-72 [overflow-wrap:anywhere] whitespace-normal">
                      <p className="font-medium">{row.title}</p>
                      <p className="text-muted-foreground mt-1 text-xs">{requestPlanTitle(row)}</p>
                      <p className="text-muted-foreground mt-1 text-xs">项目部　{projectName(row)}</p>
                      <p className="text-muted-foreground mt-1 max-h-24 overflow-y-auto text-xs whitespace-pre-wrap @2xl:hidden">
                        任务类别　{categoryName}
                      </p>
                      <p
                        className="text-muted-foreground mt-1 text-xs [overflow-wrap:anywhere] whitespace-normal"
                        title={row.id}
                      >
                        申请 #{batch && row.status === "pending" ? row.id : row.id.slice(-10)} · V{row.version}
                      </p>
                      <p className="text-muted-foreground mt-1 text-xs @3xl:hidden">{dates}</p>
                    </td>
                    <td className="hidden max-w-44 @2xl:table-cell">
                      <p className="max-h-24 overflow-y-auto [overflow-wrap:anywhere] whitespace-pre-wrap">
                        {categoryName}
                      </p>
                    </td>
                    <td className="hidden @3xl:table-cell">{dates}</td>
                    <td>
                      <span className={cn("rounded-md px-1.5 py-0.5 text-xs font-medium", tones[row.status])}>
                        {requestStates[row.status]}
                      </span>
                      {row.status === "pending" && access.outdated && (
                        <p className="text-destructive mt-2 text-xs">方案已变更或不可新派，仅可退回</p>
                      )}
                      {row.taskId && (
                        <Button
                          className="mt-1 block h-auto p-0 text-xs text-(--series-primary)"
                          variant="link"
                          title={row.taskId}
                          aria-label={linked ? `查看${taskLabel(linked)}` : `刷新工单 ${row.taskId}`}
                          onClick={() => (linked ? setTask(linked) : refresh())}
                        >
                          工单 #{row.taskId.slice(-10)}
                          {!linked && " · 刷新"}
                        </Button>
                      )}
                      {linked && (
                        <Button
                          variant="link"
                          size="sm"
                          className="h-auto p-0 text-xs text-(--series-primary)"
                          aria-label={`在${destinations[taskTab(linked)]}中定位${taskLabel(linked)}`}
                          onClick={() => locateTask(linked)}
                        >
                          定位到{destinations[taskTab(linked)]}
                        </Button>
                      )}
                    </td>
                    <td className="hidden max-w-52 @4xl:table-cell">
                      <p className="max-h-24 overflow-y-auto wrap-anywhere whitespace-pre-wrap">
                        {displayApprovalNote(latest?.note)}
                      </p>
                      {latest && (
                        <time className="text-muted-foreground mt-1 block text-xs" dateTime={latest.at}>
                          {timestamp(latest.at)}
                        </time>
                      )}
                    </td>
                    <td className="text-right">
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-(--series-primary)"
                        onClick={() => setSelected(row)}
                        aria-label={`${action} ${row.title} 申请 #${row.id.slice(-10)} · ${dates}`}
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
      {batch && decision && checked.length > 0 && (
        <ApprovalBatchDialog
          production={production}
          requests={checked}
          action={decision}
          saved={batchSaved}
          close={() => setDecision(undefined)}
          refresh={refresh}
        />
      )}
      {selected && (
        <RequestDialog
          source={selected}
          currentProject={currentProject}
          plans={candidates}
          saved={saved}
          close={() => setSelected(undefined)}
          refresh={refresh}
        />
      )}
      {task && <TaskDialog task={task} readOnly close={() => setTask(undefined)} refresh={refresh} saved={refresh} />}
    </section>
  );
}
