"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { ChartColumn, ClipboardCheck, ClipboardList, ListTree, Plus, RefreshCw, Search, X } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useResource } from "@/hooks/use-resource";
import { localIdentity, stationPath } from "@/lib/api";
import type { Device, Station } from "@/lib/power";

import { PageHeading } from "../_components/controls";
import { ReportStation } from "../_components/report-station";
import { restoreButtonFocus } from "../_components/return-focus";
import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { useBusinessView } from "../_components/workspace/business-view";
import { WorkspaceDetail } from "../_components/workspace/workspace-tabs";
import { useDraftFocus } from "../organization/directory-actions";
import { CategoryDialog } from "./category-dialog";
import { CategoryWork } from "./category-work";
import { DefectDetail, DefectSummary, useEditGuard } from "./defect-detail";
import styles from "./defect-layout.module.css";
import { DefectList, OrderLocator, type OrderTarget, pageSize } from "./defect-list";
import { DefectWork, defectTab } from "./defect-work";
import { categoryLabel, type DrillField, elapsedRanges, levels, queryFor, shutdownStates, statuses } from "./defects";
import { Choice, optionsFor, withHistory } from "./fields";
import { DiscoveryDates, type Period, ReportDates, rangeError, StatisticsExport } from "./query-controls";
import { ReportDialog } from "./report-dialog";
import { selectOrder } from "./selection";
import { Statistics } from "./statistics";
import { StatisticsWork } from "./statistics-work";
import { managedCatalog, recordCategories, useDefectReport } from "./use-defect-report";
import { WithdrawnOrders } from "./withdrawn-orders";
import type { WorkTarget } from "./work-table";

const defaults = {
  deviceType: "",
  deviceId: "",
  categoryId: "",
  level: "",
  status: "",
  shutdown: "",
  elapsed: "",
  recovery: "",
  discoveredFrom: "",
  discoveredTo: "",
  keyword: "",
  description: "",
};

const searchPrompt = "描述、设备、类别或位置";

// 演示仅记住本站手选单号。站内记录的临时定位随工作台切站、换角色而清除。
function useSelection(stationId: string | null) {
  const key = stationId && !localIdentity ? `power-cloud.defects.${stationId}` : null;
  const [id, select] = useState(() => {
    if (!key) return "";
    try {
      return sessionStorage.getItem(key) ?? "";
    } catch {
      return "";
    }
  });
  useEffect(() => {
    if (!key) return;
    try {
      if (id) sessionStorage.setItem(key, id);
      else sessionStorage.removeItem(key);
    } catch {
      // Selection still works in memory when storage is unavailable.
    }
  }, [id, key]);
  return [id, select] as const;
}

function useViewState(initial = defaults) {
  const [filters, setFilters] = useState(initial);
  const [period, setPeriod] = useState<Period>({ mode: "all" });
  const guard = useEditGuard();
  const pending = useRef(guard.pending);
  useLayoutEffect(() => {
    pending.current = guard.pending;
  }, [guard.pending]);

  function requestSelection(select: () => void, restore: () => void) {
    function apply() {
      select();
      // 只接续经“放弃并继续”确认的这次选择，普通切换保留原焦点。
      if (pending.current === apply) restore();
    }
    guard.request(apply);
  }
  return { filters, setFilters, period, setPeriod, guard, requestSelection };
}

export default function DefectsPage() {
  const { station, role } = useStation();
  const entry = useBusinessView();
  const work = entry === "defects" || entry === "resolution-review";
  const categories = entry === "defect-categories";
  const statistics = entry === "defect-statistics";
  const [{ tab, detail }, setTab] = useState(() => {
    if (work) return defectTab(entry, "work");
    if (categories) return defectTab(entry, "categories");
    if (statistics) return defectTab(entry, "period");
    return defectTab(entry, "orders");
  });
  const view = tab === "detail" ? "work" : tab;
  const tabs = useDraftFocus('[role="tab"][aria-selected="true"]');
  const workTrigger = useRef<HTMLButtonElement>(null);
  const viewer = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (detail || !viewer.current) return;
    if (tab === "work") restoreButtonFocus(viewer.current.isConnected ? viewer.current : workTrigger.current);
    viewer.current = null;
  }, [detail, tab]);
  const orders = useViewState(entry === "resolution-review" ? { ...defaults, status: "submitted" } : defaults);
  const report = useViewState();
  const readOnly =
    role === "manager" ||
    (view === "categories" && role !== "operator") ||
    (view === "work" && entry === "resolution-review" && role !== "reviewer");
  function open(target: WorkTarget | null, trigger?: HTMLButtonElement) {
    if (target) viewer.current = trigger ?? null;
    setTab(defectTab(entry, target ? "detail" : "work", target));
  }
  function leave(next: string) {
    if (next === tab || (next === "detail" && !detail)) return;
    orders.requestSelection(() => setTab(defectTab(entry, next, detail)), tabs.restore);
  }
  return (
    <Tabs value={tab} onValueChange={leave} className={`${styles.page} min-w-0 gap-4`}>
      {detail && (
        <WorkspaceDetail
          title="查看详情"
          active={tab === "detail"}
          disabled={orders.guard.saving}
          list={() => leave("work")}
          close={() => orders.guard.request(() => open(null))}
        />
      )}
      <PageHeading
        title="缺陷登记与消缺"
        detail={readOnly && view !== "statistics" && view !== "period" ? "只读" : null}
      >
        <TabsList
          ref={tabs.region}
          aria-label="缺陷视图"
          className="h-auto max-w-full flex-wrap gap-1 @md:[&_button]:px-3"
        >
          {categories && (
            <TabsTrigger value="categories" disabled={orders.guard.saving}>
              <ListTree />
              缺陷故障类别
            </TabsTrigger>
          )}
          {statistics && (
            <TabsTrigger value="period" disabled={orders.guard.saving}>
              <ChartColumn />
              缺陷统计
            </TabsTrigger>
          )}
          {work && (
            <TabsTrigger ref={workTrigger} value="work">
              {entry === "resolution-review" ? "消缺审核" : "缺陷登记与消缺"}
            </TabsTrigger>
          )}
          <TabsTrigger value="orders">
            <ClipboardList />
            本站工单
          </TabsTrigger>
          <TabsTrigger value="statistics" disabled={orders.guard.saving}>
            <ChartColumn />
            {statistics ? "分组与工单" : "缺陷统计"}
          </TabsTrigger>
        </TabsList>
      </PageHeading>
      {work && view === "work" && (
        <DefectWork
          review={entry === "resolution-review"}
          detail={tab === "detail" ? detail : null}
          open={open}
          guard={orders.guard}
        />
      )}
      {categories && (
        <TabsContent value="categories" className="min-w-0">
          <CategoryWork
            select={(category) => {
              orders.setFilters({ ...defaults, deviceType: category.deviceType, categoryId: category.id });
              orders.setPeriod({ mode: "all" });
              leave("orders");
            }}
          />
        </TabsContent>
      )}
      {statistics && (
        <TabsContent value="period" className="min-w-0">
          <StatisticsWork />
        </TabsContent>
      )}
      <TabsContent value="orders" className="min-w-0">
        <StationDefects station={station} criteria={orders} readOnly={false} />
      </TabsContent>
      <TabsContent value="statistics" className="min-w-0 space-y-4">
        <ReportStation>
          {({ station: target }) => <StationDefects station={target} criteria={report} readOnly />}
        </ReportStation>
      </TabsContent>
    </Tabs>
  );
}

function StationDefects({
  station,
  criteria,
  readOnly,
}: {
  station: Station;
  criteria: ReturnType<typeof useViewState>;
  readOnly: boolean;
}) {
  const { role, month, recordDefectId, update } = useStation();
  const { period, setPeriod, guard } = criteria;
  const { saving, request } = guard;
  const [reportDevice, setReportDevice] = useState("");
  const filters = readOnly ? { ...criteria.filters, deviceId: reportDevice } : criteria.filters;
  const [expanded, setExpanded] = useState(readOnly);
  const sourceId = readOnly ? undefined : recordDefectId;
  const [selectedId, select] = useSelection(readOnly ? null : station.id);
  function setSelected(id: string) {
    if (sourceId !== undefined) update({ recordDefectId: undefined });
    select(id);
  }
  const [target, setTarget] = useState<OrderTarget | null>(null);
  const orders = useDraftFocus(':scope > :first-child button[aria-pressed="true"]');
  const [dialog, setDialog] = useState<"report" | "categories">();
  const devices = useResource<(Device & { stationId?: string })[]>(role, stationPath(station.id, "devices"));
  const base = stationPath(station.id, "defects");
  const byDiscovery = Boolean(filters.discoveredFrom || filters.discoveredTo);
  const discoveryError = rangeError("发现", filters.discoveredFrom, filters.discoveredTo);
  const reportError = period.mode === "range" ? rangeError("报缺", period.startDate, period.endDate) : "";
  const dateError = discoveryError || reportError;
  const query = queryFor({
    ...filters,
    month: period.mode === "month" ? month : "",
    startDate: period.mode === "range" ? period.startDate : "",
    endDate: period.mode === "range" ? period.endDate : "",
  });
  const report = useDefectReport(role, station.id, dateError ? null : query);
  const data = report.data;
  const records = data?.items;
  const stats = data?.stats;
  const categories = data?.categories;
  const lookup = data ? recordCategories(data) : [];
  const legacy = data?.snapshot === null;
  const managed = categories && managedCatalog(categories) ? categories : undefined;
  const workOrders = !readOnly && !legacy;
  const deviceMismatch = devices.data?.some(
    (device) => device.stationId !== undefined && device.stationId !== station.id,
  );
  let resultError = report.error;
  if (resultError === "筛选项无效" && byDiscovery) {
    resultError = "当前服务尚不支持发现日期筛选，请清除发现日期后重试。";
  } else if (resultError === "筛选项无效" && period.mode === "range") {
    resultError = "当前服务不支持此筛选组合，请改按月查询或重置条件。";
  }
  if (deviceMismatch) resultError = "设备清单与所选电站不符，请重新加载。";
  const allDevices = deviceMismatch ? [] : (devices.data ?? []);
  const types = [...new Set(allDevices.map((device) => device.type))].map((name) => ({ id: name, name }));
  const deviceOptions = allDevices.filter((device) => !filters.deviceType || device.type === filters.deviceType);
  const type = deviceOptions.find((device) => device.id === filters.deviceId)?.type ?? filters.deviceType;
  const categoryOptions = lookup
    .filter((category) => !type || category.deviceType === type)
    .map((category) => ({ id: category.id, name: categoryLabel(category, !type), textValue: category.name }));
  const { setFilters: saveFilters } = criteria;
  const invalidCategory = Boolean(
    readOnly &&
      categories &&
      filters.categoryId &&
      !categoryOptions.some((option) => option.id === filters.categoryId) &&
      !records?.some((record) => record.categoryId === filters.categoryId),
  );
  useEffect(() => {
    if (!invalidCategory) return;
    saveFilters((previous) => ({ ...previous, categoryId: "" }));
    toast.info("所选电站没有匹配的缺陷类别，已清除类别条件。");
  }, [invalidCategory, saveFilters]);
  const showResults = !dateError && !resultError && !invalidCategory && devices.data && data;
  const exportPath =
    showResults && data.snapshot ? `${base}/stats/export${query}${query ? "&" : "?"}snapshot=${data.snapshot}` : null;
  const pendingReview = filters.status === "submitted";
  const review = pendingReview && !readOnly;
  function selection(next: OrderTarget | null) {
    const row = selectOrder(records ?? [], station.id, selectedId, next?.id ?? sourceId);
    return next && review && row?.status !== "submitted" ? undefined : row;
  }
  const selected = selection(target);
  const categoryRecord =
    selected &&
    (managed?.find((item) => item.id === selected.categoryId) ??
      data?.removedCategories?.find((item) => item.id === selected.categoryId));
  const missingId = workOrders && !selected && !review ? (target?.id ?? sourceId) : undefined;
  // Keep supported fields usable while the next query is loading.
  const [supportsRecovery, setSupportsRecovery] = useState(false);
  const [supportsDescription, setSupportsDescription] = useState(false);
  useEffect(() => {
    if (data?.stationId !== station.id) return;
    setSupportsRecovery(Boolean(data.stats.byRecovery));
    setSupportsDescription(data.supportsDescriptionFilter === true);
  }, [data, station.id]);
  const hasRecovery = selected ? "recoveredAt" in selected : supportsRecovery;
  const emptyText = query ? `没有符合条件的${pendingReview ? "待审核" : ""}缺陷记录。` : "本站暂无有效缺陷记录。";
  const emptyMessage = byDiscovery ? `${emptyText}已排除未记录发现时间的工单。` : emptyText;

  function setFilters(next: typeof defaults, clearSelection = false) {
    request(() => {
      if (next.status !== filters.status) setTarget(null);
      if (readOnly) setReportDevice(next.deviceId);
      criteria.setFilters(readOnly ? { ...next, deviceId: "" } : next);
      if (clearSelection && sourceId === undefined) select("");
    });
  }

  function drill(field: DrillField, value: string) {
    setFilters({ ...filters, [field]: filters[field] === value ? "" : value }, true);
  }

  function reloadRecords() {
    devices.reload();
    report.reload();
  }

  function reset() {
    setTarget(null);
    setReportDevice("");
    criteria.setFilters(defaults);
    setPeriod({ mode: "all" });
    if (sourceId === undefined) select("");
  }

  return (
    <div className="space-y-5">
      <section aria-label="查询缺陷" inert={saving} className="panel space-y-3 p-4" data-order-filters="">
        <div className="grid gap-3 @[920px]:grid-cols-5 @md:grid-cols-2 @2xl:grid-cols-3">
          <Choice
            label="设备类型"
            options={withHistory(types, filters.deviceType)}
            value={filters.deviceType}
            disabled={!types.length && !filters.deviceType}
            onChange={(deviceType) => setFilters({ ...filters, deviceType, deviceId: "", categoryId: "" })}
          />
          <Choice
            label="设备"
            options={withHistory(deviceOptions, filters.deviceId)}
            value={filters.deviceId}
            disabled={!deviceOptions.length && !filters.deviceId}
            onChange={(deviceId) => setFilters({ ...filters, deviceId, categoryId: "" })}
          />
          <div className="min-w-0">
            <Choice
              label="缺陷类别"
              options={withHistory(categoryOptions, filters.categoryId)}
              value={filters.categoryId}
              disabled={!categoryOptions.length && !filters.categoryId}
              onChange={(categoryId) => setFilters({ ...filters, categoryId })}
            />
          </div>
          <Choice
            label="等级"
            options={optionsFor(levels)}
            value={filters.level}
            onChange={(level) => setFilters({ ...filters, level })}
          />
          <Choice
            label="状态"
            options={optionsFor(statuses)}
            value={filters.status}
            onChange={(status) => setFilters({ ...filters, status })}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-0 flex-[1_1_15rem]">
            <Search className="text-muted-foreground pointer-events-none absolute top-2 left-2.5 size-4" />
            <Input
              type="search"
              aria-label="搜索缺陷描述、设备名称、类别或位置"
              className="pl-8"
              value={filters.keyword}
              maxLength={1000}
              onChange={(event) => setFilters({ ...filters, keyword: event.target.value })}
              placeholder={searchPrompt}
            />
          </div>
          <div className="flex min-w-0 flex-[1_1_15rem] items-center gap-2">
            <label htmlFor="defect-description-filter" className="shrink-0 text-sm">
              缺陷描述
            </label>
            <div className="relative min-w-0 flex-1">
              <Input
                id="defect-description-filter"
                className="pr-8"
                value={filters.description}
                maxLength={1000}
                disabled={!supportsDescription && !filters.description}
                placeholder={data && !supportsDescription ? "当前服务不支持" : undefined}
                onChange={(event) => setFilters({ ...filters, description: event.target.value })}
              />
              {filters.description && (
                <Button
                  variant="ghost"
                  size="icon-xs"
                  className="absolute top-1 right-1"
                  aria-label="清除缺陷描述筛选"
                  title="清除缺陷描述筛选"
                  onClick={() => setFilters({ ...filters, description: "" })}
                >
                  <X />
                </Button>
              )}
            </div>
          </div>
          {(!legacy || Boolean(stats?.byElapsed) || filters.shutdown || filters.elapsed) && (
            <>
              <div className="w-32">
                <Choice
                  label="停机情况"
                  value={filters.shutdown}
                  options={optionsFor(shutdownStates)}
                  onChange={(shutdown) => setFilters({ ...filters, shutdown })}
                />
              </div>
              <div className="w-40">
                <Choice
                  label="流程耗时"
                  value={filters.elapsed}
                  options={optionsFor(elapsedRanges)}
                  onChange={(elapsed) => setFilters({ ...filters, elapsed })}
                />
              </div>
            </>
          )}
          {(hasRecovery || filters.recovery || (!stats && !report.error)) && (
            <div className="w-48">
              <Choice
                label="发现至恢复历时"
                value={filters.recovery}
                disabled={!hasRecovery && !filters.recovery}
                options={optionsFor(elapsedRanges).map(({ id, name }) => ({ id, name: `恢复历时 · ${name}` }))}
                onChange={(recovery) => setFilters({ ...filters, recovery })}
              />
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <ReportDates value={period} change={(next) => request(() => setPeriod(next))} error={reportError} />
          {!readOnly && (
            <div className="ml-auto flex flex-wrap items-center gap-2">
              <Button variant="outline" disabled={!categories} onClick={() => request(() => setDialog("categories"))}>
                <ListTree />
                {workOrders && role === "operator" && managed ? "缺陷类别管理" : "缺陷类别"}
              </Button>
              {role === "reviewer" && (
                <Button
                  variant={pendingReview ? "default" : "outline"}
                  aria-pressed={pendingReview}
                  onClick={() => drill("status", "submitted")}
                >
                  <ClipboardCheck />
                  只看待审核
                </Button>
              )}
              {workOrders && role === "operator" && (
                <Button disabled={!managed || !allDevices.length} onClick={() => request(() => setDialog("report"))}>
                  <Plus />
                  设备报缺
                </Button>
              )}
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <DiscoveryDates
            start={filters.discoveredFrom}
            end={filters.discoveredTo}
            change={(discoveredFrom, discoveredTo) => setFilters({ ...filters, discoveredFrom, discoveredTo })}
            error={discoveryError}
          />
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <Button
              size="icon"
              variant="outline"
              aria-label="刷新缺陷数据"
              title="刷新缺陷数据"
              onClick={() => request(reloadRecords)}
            >
              <RefreshCw />
            </Button>
            <Button variant="outline" onClick={() => request(reset)}>
              重置
            </Button>
            <StatisticsExport
              key={exportPath}
              path={exportPath}
              stationId={station.id}
              reload={() => request(reloadRecords)}
              empty={Boolean(exportPath && stats?.total === 0)}
            />
          </div>
        </div>
        {devices.error && <Pending {...devices} />}
        {legacy && (
          <p role="status" className="text-muted-foreground text-xs">
            旧服务无法核对同一版本，仅供查阅，不能导出或办理。
          </p>
        )}
      </section>

      {resultError && <Pending error={resultError} reload={reloadRecords} />}
      {showResults && (
        <div inert={saving}>
          <Statistics
            stats={data.stats}
            categories={lookup}
            records={data.items}
            filters={filters}
            drill={drill}
            emptyMessage={emptyMessage}
            expanded={expanded}
            onExpand={setExpanded}
          />
        </div>
      )}

      {!dateError && !resultError && !devices.error && !showResults && <Pending reload={reloadRecords} />}
      {showResults && sourceId !== undefined && (
        <div role="status" className="bg-muted flex flex-wrap items-center gap-2 rounded-lg px-4 py-3 text-sm">
          <span className="min-w-0 flex-1 basis-56 [overflow-wrap:anywhere]">
            {selected ? "已定位站内记录" : "当前筛选下未找到唯一匹配的有效工单。来源单号"}
            <span className="ml-1 select-all">#{sourceId}</span>
          </span>
          <Button
            size="sm"
            variant="outline"
            disabled={saving}
            onClick={() => request(() => setSelected(selected?.id ?? ""))}
          >
            解除定位
          </Button>
        </div>
      )}
      {showResults && (review || target !== null || data.items.length > pageSize) && (
        <OrderLocator
          key={target?.id ?? null}
          review={review}
          target={target}
          selected={selected}
          saving={saving}
          locate={(next) => {
            const result = selection(next);
            const locate = () => {
              if (next && sourceId !== undefined) update({ recordDefectId: undefined });
              setTarget(next);
            };
            if (result === selected) locate();
            else request(locate);
          }}
        />
      )}
      {showResults && missingId && <WithdrawnOrders key={missingId} sourceId={missingId} />}
      {showResults && records && records.length === 0 && (
        <div className="panel">
          <Empty>
            {emptyMessage}
            {query && (
              <Button variant="outline" size="sm" onClick={reset}>
                清除筛选
              </Button>
            )}
          </Empty>
        </div>
      )}
      {showResults && records && records.length > 0 && (
        <div ref={orders.region} className="grid items-start gap-4 @3xl:grid-cols-[minmax(17rem,33%)_minmax(0,1fr)]">
          <DefectList
            records={records}
            stationId={station.id}
            selected={selected}
            saving={saving}
            review={review}
            linked={sourceId !== undefined}
            target={target}
            pick={(id) => {
              if (selected?.id === id) return;
              criteria.requestSelection(() => {
                setTarget(null);
                setSelected(id);
              }, orders.restore);
            }}
          />
          {!selected && (
            <section className="panel">
              <Empty>未选中有效工单</Empty>
            </section>
          )}
          {selected && workOrders && (
            <DefectDetail
              key={selected.id}
              id={selected.id}
              guard={guard}
              reviewVersion={review && target ? selected.version : undefined}
              currentCategory={categoryRecord}
              refresh={() => {
                if (!target && sourceId === undefined) select(selected.id);
                report.reload();
              }}
            />
          )}
          {selected && !workOrders && (
            <section className="panel">
              <DefectSummary item={selected} currentCategory={categoryRecord} />
              <div className="space-y-2 p-4 text-sm @xl:px-5">
                <h3 className="panel-title">最新处理结果</h3>
                <p className="[overflow-wrap:anywhere] whitespace-pre-wrap">{selected.result || "尚未提交处理结果"}</p>
              </div>
            </section>
          )}
        </div>
      )}

      {!readOnly && dialog === "categories" && (
        <CategoryDialog
          types={types}
          categories={categories}
          removedCategories={data?.removedCategories}
          managed={managed}
          readOnly={legacy}
          error={report.error}
          reload={report.reload}
          close={() => setDialog(undefined)}
          select={(category) => {
            setFilters({
              ...filters,
              deviceType: category.deviceType,
              deviceId: type === category.deviceType ? filters.deviceId : "",
              categoryId: category.id,
            });
            if (sourceId === undefined) select("");
            setDialog(undefined);
          }}
        />
      )}
      {workOrders && dialog === "report" && role === "operator" && (
        <ReportDialog
          devices={allDevices}
          initialDevice={filters.deviceId}
          allowDiscovery={hasRecovery}
          refreshCatalog={report.reload}
          close={() => setDialog(undefined)}
          saved={(item) => {
            setDialog(undefined);
            reset();
            setSelected(item.id);
            reloadRecords();
            toast.success("报缺成功，等待消缺", { description: `${item.deviceName} · ${item.categoryName}` });
          }}
        />
      )}
    </div>
  );
}
