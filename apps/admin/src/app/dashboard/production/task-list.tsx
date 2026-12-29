import { useId, useMemo, useRef, useState } from "react";

import { cn } from "cn";
import { ChevronDown, FileUp, Info } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useResource } from "@/hooks/use-resource";
import { allowedActions, statusNames, timestamp } from "@/lib/power";
import { stationOptions } from "@/lib/station-options";

import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { useBusinessView } from "../_components/workspace/business-view";
import { ListTools, RowInfo, useTableRows } from "../organization/list-tools";
import { FilterRow } from "../plans/filter-grid";
import { CreateByPlanButton } from "./dispatch-dialog";
import { Filter, LocatedNumber, ProjectFilter, SearchField } from "./filters";
import { ImportDialog } from "./import-dialog";
import { ListExport } from "./list-export";
import { type ApprovalRequest, requestPath } from "./preapproval";
import {
  availablePlans,
  type Criteria,
  hasTaskFlow,
  hasTaskHistory,
  type Production,
  type ProductionTask,
  productionStatus,
  productionStatusNames,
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
import { executionOrigins } from "./task-origin";
import { allDates, overlapsPeriod, periodError, TaskPeriodFilter } from "./task-period-filter";
import { type WithdrawalReceipt, withdrawalTarget } from "./withdrawal";
import { WithdrawalDialog } from "./withdrawal-dialog";
import { initialWorkTab, initialWorkYear, selectPage } from "./work-entry";

const titles = { create: "生产任务新建", execute: "待执行任务", review: "待审核的执行结果", history: "生产任务维护" };
const tones = {
  assigned: "bg-blue-500/10 text-(--series-primary)",
  submitted: "bg-amber-500/10 text-amber-800 dark:text-amber-300",
  returned: "bg-red-500/10 text-red-700 dark:text-red-300",
  archived: "bg-teal-500/10 text-(--series-secondary)",
  withdrawn: "bg-muted text-muted-foreground",
  withdrawalUnverified: "bg-amber-500/10 text-amber-800 dark:text-amber-300",
};
const clear: Criteria = { q: "", project: "", category: "", year: "", month: "", planId: "", status: "" };
const months: [string, string][] = Array.from({ length: 12 }, (_, index) => [
  String(index + 1).padStart(2, "0"),
  `${index + 1} 月`,
]);

export type TaskSearch = { filters: Criteria; number: string; period: typeof allDates; planName?: string };

type Props = {
  mode: keyof typeof titles;
  retained?: { search?: TaskSearch; change: (search: TaskSearch) => void };
  fromRecord: boolean;
  locatedId: string;
  clearLocation: () => void;
  locateRequest?: (id: string) => void;
  data: Production;
  currentProject?: string;
  rows: ProductionTask[];
  refresh: () => void;
  saved: (task: ProductionTask) => void;
  replaceTasks: (tasks: ProductionTask[]) => void;
  recheckOriginal: (id: string) => void;
  issued: (tasks: ProductionTask[]) => void;
  imported: (tasks: ProductionTask[]) => void;
};

export function taskListQuery(
  mode: Props["mode"],
  business: boolean,
  tasks: Pick<ProductionTask, "workYear" | "project">[],
  local: TaskSearch,
  retained?: TaskSearch,
) {
  const search = retained ?? local;
  const { filters, period } = search;
  const approvedOnly = mode === "execute" && filters.status === "preapproved";
  // 服务日期筛选按自然年。已填写下达年度时，工作台从同一批工单按年度与计划开始月筛选。
  const byWorkYear = business && tasks.some((task) => task.workYear);
  const query = taskQuery(
    { ...filters, ...(byWorkYear && { year: "", month: "" }), ...(approvedOnly && { status: "" }) },
    tasks.some((task) => !!task.project),
  );
  const needle = search.number.trim().replace(/^#/, "").toLowerCase();
  const extraCount = [
    filters.category,
    filters.status,
    filters.month,
    needle,
    period.from !== "",
    period.to !== "",
  ].filter(Boolean).length;
  return { ...search, approvedOnly, byWorkYear, query, needle, extraCount, remoteQuery: mode === "history" && !!query };
}

export function taskFilterOptions(
  data: Pick<Production, "tasks" | "plans">,
  month: string,
  byWorkYear: boolean,
  retained?: TaskSearch,
) {
  const years = [
    month.slice(0, 4),
    ...data.tasks.flatMap((task) =>
      task.startDate ? [(byWorkYear && task.workYear) || task.startDate.slice(0, 4)] : [],
    ),
  ];
  const plans = new Map(data.tasks.map((task) => [task.planId, task.planName]));
  for (const plan of data.plans) plans.set(plan.id, plan.name);
  const categories = [...data.plans, ...data.tasks].map((row) => row.category);
  // 只为当前查询补齐显示。计划按原号匹配，仍在目录里的名称优先。
  if (retained) {
    const { year, category, planId } = retained.filters;
    if (year) years.push(year);
    if (category) categories.push(category);
    if (planId && retained.planName && !plans.has(planId)) plans.set(planId, retained.planName);
  }
  return {
    years: Object.fromEntries(years.map((year) => [year, `${year} 年`])),
    plans,
    categories: Object.fromEntries(categories.map((category) => [category, category])),
  };
}

export function emptyTaskPeriod({ year, month }: Pick<Criteria, "year" | "month">, total: number, shown?: number) {
  if (!year || !total || shown !== 0) return null;
  // 跟随 ListTools 的筛选表单收展，不另存开关状态。
  return (
    <span className="hidden group-has-[>form[hidden]]/task-list:inline">
      {` · 已选年度 ${year} 年`}
      {month && ` · 计划开始月 ${Number(month)} 月`}
    </span>
  );
}

export function TaskTitle({ title, workYear }: Pick<ProductionTask, "title" | "workYear">) {
  // 只认明确标出的年份，设备编号和年月日期都不能代替下达年度。
  const appendYear =
    workYear && /^[1-9]\d{3}$/.test(workYear) && !title.match(/\d+(?=\s*年(?!\s*\d{1,2}\s*月))/g)?.includes(workYear);
  return (
    <p className="font-medium [overflow-wrap:anywhere] whitespace-normal">
      {title}
      {appendYear && <span className="whitespace-nowrap">【{workYear}年】</span>}
    </p>
  );
}

export function TaskList({
  mode,
  retained,
  data,
  currentProject,
  rows,
  fromRecord,
  locatedId,
  clearLocation,
  locateRequest,
  refresh,
  saved,
  replaceTasks,
  recheckOriginal,
  issued,
  imported,
}: Props) {
  const { role, station, month, stations, changeNotice, update } = useStation();
  const entry = useBusinessView();
  const business = !!entry && !locatedId && !fromRecord;
  const taskPage = business && initialWorkTab(entry) === mode;
  const executionList = taskPage && mode === "execute";
  const creating = mode === "create";
  const [importOpen, setImportOpen] = useState(false);
  const defaults = { ...clear, year: business ? initialWorkYear(entry, mode, month) : "" };
  const [local, setLocal] = useState<TaskSearch>({ filters: defaults, number: "", period: allDates });
  const { filters, number, period, approvedOnly, byWorkYear, query, needle, extraCount, remoteQuery } = taskListQuery(
    mode,
    business,
    data.tasks,
    local,
    retained?.search,
  );
  const setSearch = retained?.change ?? setLocal;
  const sites = stationOptions(stations);
  const result = useRef<HTMLHeadingElement>(null);
  const [selected, setSelected] = useState(() =>
    fromRecord && mode === "history"
      ? rows.find((task) => task.stationId === station.id && task.id === locatedId)
      : undefined,
  );
  const [adjusting, setAdjusting] = useState<ProductionTask>();
  const [withdrawing, setWithdrawing] = useState<ProductionTask>();
  const [withdrawn, setWithdrawn] = useState<Pick<WithdrawalReceipt, "task" | "counts">>();
  const [selection, setChecked] = useState<ProductionTask[]>([]);
  const [choosing, setChoosing] = useState(false);
  const [decision, setDecision] = useState<Review["action"]>();
  const maintenance = mode === "history" || creating;
  const byPeriod = (business || maintenance) && !locatedId && (period.from !== "" || period.to !== "");
  const dateError = byPeriod ? periodError(period) : "";
  const enhanced = versionedPlans(data.plans);
  const candidates = availablePlans(data);
  const checkOrigins =
    mode === "execute" && enhanced && rows.some((task) => task.stationId === station.id && task.approvalRequestId);
  const requests = useResource<ApprovalRequest[]>(role, checkOrigins ? requestPath(station.id) : null);
  const origins = useMemo(() => executionOrigins(station.id, rows, requests.data), [station.id, rows, requests.data]);
  const batch = enhanced && mode === "review" && role === "reviewer";
  const canAdjust = enhanced && !fromRecord && mode !== "review" && role === "operator";
  const remote = useResource<ProductionTask[]>(role, remoteQuery ? `${taskPath(station.id)}?${query}` : null);
  const { years, plans, categories } = taskFilterOptions(data, month, byWorkYear, retained?.search);
  const startPrefix = filters.month ? `${filters.year}-${filters.month}` : filters.year;
  const matching = remoteQuery
    ? remote.data
    : rows.filter(
        (task) =>
          (!filters.category || task.category === filters.category) &&
          (!filters.planId || task.planId === filters.planId) &&
          (!approvedOnly || origins.has(task)) &&
          (byWorkYear || !startPrefix || task.startDate.startsWith(startPrefix)) &&
          (task.title.includes(filters.q.trim()) || task.planName.includes(filters.q.trim())),
      );

  const filtering = approvedOnly || query || filters.project || needle || byPeriod || startPrefix;
  const shown = matching?.filter((task) => {
    if (task.stationId !== station.id || (filters.project && projectName(task) !== filters.project)) return false;
    if (locatedId) return task.id === locatedId;
    if (filters.status && !approvedOnly && productionStatus(task) !== filters.status) return false;
    if (byWorkYear && filters.year && (task.workYear ?? task.startDate.slice(0, 4)) !== filters.year) return false;
    if (byWorkYear && filters.month && task.startDate.slice(5, 7) !== filters.month) return false;
    if (business && !task.title.includes(filters.q.trim())) return false;
    if (dateError || (byPeriod && !overlapsPeriod(task, period))) return false;
    return task.id.toLowerCase().includes(needle) || task.approvalRequestId?.toLowerCase().includes(needle);
  });
  const canAct = (mode === "execute" && role === "operator") || (mode === "review" && role === "reviewer");
  const versions = new Map(selection.map((task) => [task.id, task]));
  const overview = remoteQuery ? new Map(rows.map((task) => [task.id, task])) : undefined;
  const { visible, first, pager } = useTableRows(shown ?? [], {});
  const screen = business ? visible : (shown ?? []);
  const adjustList = business && maintenance && canAdjust;
  const selectable = batch || adjustList;
  const reviewable = selectable
    ? (shown?.filter(
        (task) => task.status === (batch ? "submitted" : "assigned") && !taskIssues(task) && !listMismatch(task),
      ) ?? [])
    : [];
  const pageRows = business ? reviewable.filter((row) => screen.includes(row)) : reviewable;
  const checked = reviewable.filter((task) => {
    const selected = versions.get(task.id);
    return selected && retainsTask(selected, task);
  });
  const checkedIds = new Set(checked.map((task) => task.id));
  const checkedOnPage = pageRows.filter((t) => checkedIds.has(t.id)).length;
  const selectionChanged = selection.length !== checked.length;
  const target = adjustList && !selectionChanged ? withdrawalTarget(selection, pageRows, station.id) : undefined;
  const canReview = checked.length > 0 && !selectionChanged;
  // 维护页按条件另查清单，同版工单不能因切换数据来源丢失或替换已见依据。
  function listMismatch(task: ProductionTask) {
    const known = overview?.get(task.id);
    return known && known.version === task.version && known.taskRevision !== task.taskRevision;
  }
  function stale(task: ProductionTask) {
    const current = shown?.find((row) => row.id === task.id);
    return !current || listMismatch(current) || !!taskIssues(current) || !retainsTask(task, current);
  }

  function change(patch: Partial<Criteria>, range?: Partial<Pick<TaskSearch, "number" | "period">>) {
    first();
    setChoosing(false);
    setChecked([]);
    setDecision(undefined);
    const next = { ...filters, ...patch };
    const planName = retained && next.planId ? plans.get(next.planId) : undefined;
    setSearch({ filters: next, planName, number, period, ...range });
  }

  function reset() {
    change(defaults, { number: "", period: allDates });
  }
  const stageStatuses: Record<string, string> =
    mode === "review"
      ? { submitted: statusNames.submitted }
      : {
          ...((origins.size > 0 || approvedOnly) && { preapproved: "审核通过" }),
          assigned: statusNames.assigned,
          returned: statusNames.returned,
        };
  const moreId = useId();
  const [more, setMore] = useState(false);
  const conditions = (
    <>
      <FilterRow layout={business ? "production" : "four"}>
        <ProjectFilter
          showLabel
          retainValue={!!retained}
          current={currentProject}
          rows={data.tasks}
          value={filters.project}
          change={(project) => change({ project })}
        />
        {business && (
          <label className="text-muted-foreground grid min-w-0 gap-1 text-xs font-medium">
            电站名称
            <select
              className="bg-background text-foreground h-9 w-full rounded-md border px-2 text-sm font-normal"
              value={station.id}
              title={changeNotice ? `${sites.label(station)} · ${changeNotice}` : sites.label(station)}
              disabled={!!changeNotice}
              onChange={(event) => {
                const stationId = event.target.value;
                if (!changeNotice && sites.selectable(stationId)) update({ stationId });
              }}
            >
              {sites.sites.map((site) => (
                <option key={site.id} value={site.id} disabled={!sites.selectable(site.id)}>
                  {sites.label(site)}
                </option>
              ))}
            </select>
          </label>
        )}
        <Filter
          label={byWorkYear ? "下达年度" : "计划开始年"}
          showLabel
          options={years}
          value={filters.year}
          change={(year) => change({ year, month: "" })}
        />
        <Filter
          label={business ? "工作计划" : "方案"}
          showLabel
          quoteNames
          options={Object.fromEntries(plans)}
          value={filters.planId}
          change={(planId) => change({ planId })}
        />
        <div className="grid min-w-0 gap-1">
          <span className="text-muted-foreground text-xs font-medium">{business ? "工作任务" : "方案或任务"}</span>
          {business ? (
            <Input
              type="search"
              aria-label="工作任务"
              placeholder="关键词"
              value={filters.q}
              onChange={(event) => change({ q: event.target.value })}
            />
          ) : (
            <SearchField value={filters.q} change={(q) => change({ q })} />
          )}
        </div>
      </FilterRow>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="aria-expanded:border-primary aria-expanded:bg-primary/10 aria-expanded:text-primary @max-[375px]:basis-full"
        aria-expanded={more}
        aria-controls={moreId}
        onClick={() => setMore(!more)}
      >
        更多筛选{extraCount > 0 && `（${extraCount}）`}
        <ChevronDown aria-hidden className={more ? "rotate-180" : undefined} />
      </Button>
      <fieldset
        id={moreId}
        disabled={!more}
        hidden={!more}
        aria-label="更多筛选"
        className="@container order-last min-w-0 basis-full"
      >
        <div className="grid grid-cols-1 items-end gap-[12px] @min-[430px]:grid-cols-2 @min-[680px]:grid-cols-3 [&_[data-slot=select-trigger]]:w-full [&>div]:min-w-0">
          <Filter
            label={business ? "任务类别" : "类别"}
            showLabel
            quoteNames
            options={categories}
            value={filters.category}
            change={(category) => change({ category })}
          />
          {(business || mode !== "review") && (
            <Filter
              label="状态"
              showLabel
              options={maintenance ? statusNames : stageStatuses}
              value={filters.status}
              change={(status) => change({ status })}
            />
          )}
          <Filter
            label="计划开始月"
            showLabel
            options={months}
            disabled={!filters.year}
            value={filters.month}
            change={(month) => change({ month })}
          />
          <label
            htmlFor="production-task-number"
            className="text-muted-foreground grid min-w-0 gap-1 text-xs font-medium"
          >
            工单或申请编号
            <Input
              id="production-task-number"
              className="text-foreground max-w-full font-normal"
              type="search"
              aria-label="工单或申请编号、尾号"
              placeholder="编号或尾号"
              value={number}
              onChange={(event) => change({}, { number: event.target.value })}
            />
          </label>
          {(maintenance || business) && (
            <TaskPeriodFilter value={period} change={(period) => change({}, { period })} error={dateError} />
          )}
        </div>
      </fieldset>
    </>
  );
  const listTitle = creating ? "已下达工单" : "工单清单";
  const heading = (
    <>
      {maintenance ? listTitle : titles[mode]}
      <span role="status" className="text-muted-foreground ml-2 text-sm font-normal">
        {fromRecord ? "站内记录 · 原号回看" : `本站共 ${rows.length} 条`}
        {!fromRecord && shown && (filtering || locatedId) && ` · 当前显示 ${shown.length} 条`}
        {taskPage && maintenance && !dateError && emptyTaskPeriod(filters, rows.length, shown?.length)}
        {origins.size > 0 && " · “审核通过”仅指执行前预审"}
        {checkOrigins &&
          !Array.isArray(requests.data) &&
          (requests.error || requests.data !== undefined ? " · 未能读取预审记录，请刷新核对" : " · 正在核对预审来源")}
        {!canAct && !canAdjust && " · 本页只读"}
        {!more && dateError && (
          <span role="alert" className="text-destructive ml-2">
            {dateError}
          </span>
        )}
      </span>
      {!locatedId && (maintenance || business) && (
        <RowInfo label="工单筛选范围" icon={<Info aria-hidden />}>
          {byWorkYear && "无下达年度时取计划开始年。"}月份取计划开始月。计划期与查询日期有交集即计入。
          {adjustList && "撤派仅限本页单选一张可核对首派凭据的未执行普通直派工单。"}
        </RowInfo>
      )}
    </>
  );
  const actions = (
    <>
      {batch && business && (
        <Button
          size="sm"
          disabled={!canReview}
          aria-expanded={choosing && canReview}
          onClick={() => setChoosing(!choosing)}
        >
          批量审核
        </Button>
      )}
      {creating && canAdjust && (
        <>
          <Button
            size="sm"
            variant="outline"
            disabled={!candidates.some((plan) => plan.items.length && plan.months.length)}
            onClick={() => setImportOpen(true)}
          >
            <FileUp />
            导入
          </Button>
          <CreateByPlanButton
            primary
            plans={candidates}
            currentProject={currentProject}
            refresh={refresh}
            issued={issued}
          />
        </>
      )}
      {adjustList && (
        <>
          <Button
            size="sm"
            variant="outline"
            disabled={checked.length !== 1 || selectionChanged}
            onClick={() => setAdjusting(checked[0])}
          >
            修改计划日期
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="text-destructive"
            title={changeNotice ?? (target ? undefined : "仅限本页单选一张可核对首派凭据的未执行普通直派工单")}
            disabled={!target || !!changeNotice}
            onClick={() => setWithdrawing(target)}
          >
            撤派
          </Button>
          {selection.length > 0 && (
            <Button size="sm" variant="ghost" onClick={() => setChecked([])}>
              清空已选 {selection.length} 项
            </Button>
          )}
        </>
      )}
      {!fromRecord && <ListExport title={titles[mode]} rows={shown ?? []} />}
    </>
  );
  return (
    <section className="panel group/task-list min-w-0 overflow-hidden">
      {business && mode !== "execute" ? (
        <ListTools
          label={titles[mode]}
          summary={heading}
          actions={actions}
          filtering={!!filtering}
          reset={reset}
          refresh={refresh}
          onSearch={first}
        >
          {conditions}
        </ListTools>
      ) : (
        <div className="space-y-3 p-4 @xl:px-5">
          <div className="flex flex-wrap items-center gap-2">
            <h2 ref={result} tabIndex={-1} className="panel-title">
              {heading}
            </h2>
            {actions}
          </div>
          {locatedId ? (
            <LocatedNumber kind="工单" id={locatedId} clear={clearLocation} />
          ) : (
            <form
              className="flex flex-wrap items-center gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                first();
                result.current?.focus();
              }}
            >
              {conditions}
              {business && (
                <Button type="submit" size="sm" title="条件即时生效，定位到筛选结果">
                  搜索
                </Button>
              )}
              {(business || filtering || number) && (
                <Button type="button" variant="outline" size="sm" onClick={reset}>
                  重置
                </Button>
              )}
            </form>
          )}
        </div>
      )}
      {creating && canAdjust && importOpen && (
        <ImportDialog
          currentProject={currentProject}
          close={() => setImportOpen(false)}
          refresh={refresh}
          imported={imported}
        />
      )}
      {adjustList && selection.length > 0 && !target && (
        <p className="text-muted-foreground border-t px-4 py-2 text-sm" role="status">
          撤派仅限本页单选一张可核对首派凭据的未执行普通直派工单。
        </p>
      )}
      {withdrawn && (
        <div
          role="status"
          className="bg-muted/50 flex flex-wrap items-center gap-2 border-t px-4 py-3 text-sm wrap-anywhere"
        >
          <p>
            原号 {withdrawn.task.id} · V{withdrawn.task.version} 已核实撤派，仅保留历史。
          </p>
          <p>
            核对时方案累计已派 {withdrawn.counts.issued}，有效 {withdrawn.counts.effective}，已撤派{" "}
            {withdrawn.counts.withdrawn}，已执行 {withdrawn.counts.executed}。
          </p>
          <Button variant="outline" size="sm" onClick={() => setSelected(withdrawn.task)}>
            查看原号履历
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setWithdrawn(undefined)}>
            关闭提示
          </Button>
        </div>
      )}
      {batch && shown && (business || shown.length > 0) && (
        <div className="flex flex-wrap items-center gap-2 border-t px-4 py-2">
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
          {(!business || (choosing && canReview)) && (
            <>
              <Button variant="outline" disabled={!canReview} onClick={() => setDecision("return")}>
                批量退回
              </Button>
              <Button disabled={!canReview} onClick={() => setDecision("archive")}>
                批量通过
              </Button>
            </>
          )}
        </div>
      )}
      {!shown && <Pending {...remote} />}
      {!business && shown && !shown.length && !dateError && (
        <Empty>
          {locatedId && "本页未找到该工单，请刷新后在维护查询中按编号核对。"}
          {!locatedId && (filtering ? "没有符合筛选条件的生产任务" : `暂无${maintenance ? "生产任务" : titles[mode]}`)}
        </Empty>
      )}
      {shown && (business || shown.length > 0) && (
        <div className="overflow-x-auto">
          <table className="data-table [&_td]:px-2 [&_th]:px-2" aria-label={titles[mode]}>
            <thead>
              <tr>
                {selectable && (
                  <th className="w-8">
                    <input
                      type="checkbox"
                      className="accent-primary size-4 align-middle"
                      aria-label={business ? "全选本页可操作工单" : "全选当前筛选的待审工单"}
                      ref={(node) => {
                        if (node) node.indeterminate = checkedOnPage > 0 && checkedOnPage < pageRows.length;
                      }}
                      disabled={!pageRows.length}
                      checked={pageRows.length > 0 && checkedOnPage === pageRows.length}
                      onChange={(event) => {
                        setChoosing(false);
                        setDecision(undefined);
                        setChecked(selectPage(checked, pageRows, event.target.checked));
                      }}
                    />
                  </th>
                )}
                {business && (
                  <>
                    <th>项目部</th>
                    <th>电站名称</th>
                    <th>工作计划</th>
                  </>
                )}
                <th>工作任务</th>
                {business ? (
                  <>
                    <th>任务类别</th>
                    <th>计划开始日期</th>
                    <th>计划结束日期</th>
                  </>
                ) : (
                  <>
                    <th className="hidden @3xl:table-cell">工作计划</th>
                    <th className="hidden @lg:table-cell">计划起止日期</th>
                  </>
                )}
                <th>状态</th>
                <th className="hidden @5xl:table-cell">最近操作</th>
                <th className="text-right">操作</th>
              </tr>
            </thead>
            <tbody>
              {business && !screen.length && (
                <tr>
                  <td colSpan={selectable ? 11 : 10} className="text-muted-foreground py-8 text-center">
                    {dateError ? "请核对查询日期" : "暂无数据"}
                  </td>
                </tr>
              )}
              {screen.map((task) => {
                const status = productionStatus(task);
                const issue = taskIssues(task) || (listMismatch(task) && "工单核对依据已变化，请刷新");
                const complete = !issue;
                const actions = maintenance || !complete ? [] : allowedActions(role, task.status);
                const requestId = task.approvalRequestId;
                const origin = origins.get(task);
                const firstEvent = task.history?.[0];
                const preapprovalHint =
                  requestId ||
                  (firstEvent?.action === "assign" && (firstEvent.role === "reviewer" || firstEvent.approvalRequestId));
                const latest = status !== "withdrawalUnverified" && hasTaskFlow(task) ? task.history.at(-1) : undefined;
                let action = "详情";
                if (actions.includes("submit")) action = task.status === "returned" ? "重新填报" : "执行填报";
                if (actions.includes("archive")) action = "审核结果";
                return (
                  <tr key={task.id}>
                    {selectable && (
                      <td>
                        <input
                          type="checkbox"
                          className="accent-primary size-4 align-middle"
                          aria-label={`选择${taskLabel(task)}`}
                          disabled={!pageRows.includes(task)}
                          checked={checkedIds.has(task.id)}
                          onChange={(event) => {
                            setChoosing(false);
                            setDecision(undefined);
                            setChecked(
                              event.target.checked ? [...checked, task] : checked.filter((item) => item.id !== task.id),
                            );
                          }}
                        />
                      </td>
                    )}
                    {business && (
                      <>
                        <td className="max-w-40 min-w-20 wrap-anywhere whitespace-normal">{projectName(task)}</td>
                        <td className="max-w-40 min-w-20 wrap-anywhere whitespace-normal">{sites.label(station)}</td>
                        <td className="max-w-60 wrap-anywhere whitespace-pre-wrap">
                          {task.planName}
                          <p className="text-muted-foreground text-xs">
                            {!executionList && task.workYear && `${task.workYear} 年度 · `}
                            {task.cycle}
                          </p>
                        </td>
                      </>
                    )}
                    <td>
                      <TaskTitle title={task.title} workYear={executionList ? task.workYear : undefined} />
                      {!complete && status === task.status && (
                        <p className="text-destructive mt-1 text-xs whitespace-normal">{issue}，仅可查看</p>
                      )}
                      <p
                        title={task.id}
                        className="text-muted-foreground mt-1 text-xs [overflow-wrap:anywhere] whitespace-normal"
                      >
                        <span className="whitespace-nowrap">工单 #{task.id.slice(-10)}</span>
                        {!business && ` · ${task.category}`}
                      </p>
                      {!business && (
                        <p className="text-muted-foreground mt-1 text-xs [overflow-wrap:anywhere] whitespace-normal">
                          项目部　{projectName(task)}
                        </p>
                      )}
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
                      {!business && (
                        <p className="text-muted-foreground mt-1 text-xs @lg:hidden">
                          {task.startDate} 至 {task.endDate}
                        </p>
                      )}
                    </td>
                    {business ? (
                      <>
                        <td className="wrap-anywhere whitespace-pre-wrap">{task.category}</td>
                        <td>{task.startDate}</td>
                        <td>{task.endDate}</td>
                      </>
                    ) : (
                      <>
                        <td className="hidden max-w-60 [overflow-wrap:anywhere] whitespace-normal @3xl:table-cell">
                          {task.planName}
                          <p className="text-muted-foreground mt-1 text-xs">{task.cycle}</p>
                        </td>
                        <td className="hidden @lg:table-cell">
                          {task.startDate}
                          <span className="text-muted-foreground mx-1.5">至</span>
                          {task.endDate}
                        </td>
                      </>
                    )}
                    <td>
                      {origin && (
                        <span className="mb-1 block w-fit rounded-md bg-teal-500/10 px-1.5 py-0.5 text-xs font-medium text-(--series-secondary)">
                          <span className="sr-only">执行前预审</span>审核通过
                        </span>
                      )}
                      {!origin && mode === "execute" && preapprovalHint && (
                        <span className="text-muted-foreground mb-1 block text-xs">预审待核实</span>
                      )}
                      <span className={cn("rounded-md px-1.5 py-0.5 text-xs font-medium", tones[status])}>
                        {productionStatusNames[status]}
                      </span>
                    </td>
                    <td className="text-muted-foreground hidden text-xs @5xl:table-cell">
                      {latest ? <time dateTime={latest.at}>{timestamp(latest.at)}</time> : "未记录"}
                    </td>
                    <td className="text-primary text-right [&_button]:px-2">
                      {canAdjust && complete && task.status === "assigned" && (
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={`调期 · 调整计划 ${taskLabel(task)}`}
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
      {business && !!shown?.length && pager}
      {batch && decision && selection.length > 0 && (
        <ReviewDialog
          action={decision}
          tasks={selection}
          stale={selectionChanged}
          close={() => setDecision(undefined)}
          refresh={refresh}
        />
      )}
      {adjustList && withdrawing && (
        <WithdrawalDialog
          task={withdrawing}
          plan={data.plans.find((plan) => plan.id === withdrawing.planId && plan.stationId === station.id)}
          stale={target !== withdrawing}
          close={() => setWithdrawing(undefined)}
          recheck={() => recheckOriginal(withdrawing.id)}
          verified={({ task, counts, tasks }) => {
            setWithdrawing(undefined);
            setChecked([]);
            setWithdrawn({ task, counts });
            if (remoteQuery) remote.reload();
            replaceTasks(tasks);
          }}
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
            setChecked([]);
            if (remoteQuery) remote.reload();
            saved(task);
          }}
        />
      )}
      {selected && (
        <TaskDialog
          task={selected}
          fromRecord={fromRecord}
          origin={origins.get(selected)}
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
