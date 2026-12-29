import { useEffect, useRef, useState } from "react";

import { Plus } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { TabsContent } from "@/components/ui/tabs";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import type { Device } from "@/lib/power";
import { stationOptions } from "@/lib/station-options";

import { StationSelect } from "../_components/header/station-select";
import { useStation } from "../_components/scope";
import { Pending } from "../_components/state";
import type { BusinessView } from "../_components/workspace/business";
import { ListTools } from "../organization/list-tools";
import { CorrectionDialog } from "./correction-dialog";
import { FaultHoursNote } from "./current-duration";
import { DefectDetail, type useEditGuard } from "./defect-detail";
import { type Defect, queryFor, statuses } from "./defects";
import { Choice, optionsFor, withHistory } from "./fields";
import { DiscoveryDates, rangeError } from "./query-controls";
import { ReportDialog } from "./report-dialog";
import { useDefectReport } from "./use-defect-report";
import { WithdrawalDialog } from "./withdrawal-dialog";
import { WithdrawnDialog } from "./withdrawn-orders";
import { WorkSummary } from "./work-summary";
import { CorrectionAction, WithdrawalAction, WorkTable, type WorkTarget } from "./work-table";

const initial = { deviceType: "", status: "", keyword: "", discoveredFrom: "", discoveredTo: "" };

// 只有缺陷管理的普通查看可在回到清单时保留，办理和审核仍随离开清退。
export function defectTab(entry: BusinessView | undefined, tab: string, detail: WorkTarget | null = null) {
  const keep = tab === "work" && entry === "defects" && !detail?.process;
  return { tab, detail: tab === "detail" || keep ? detail : null };
}

export function defectWorkQuery(review: boolean, filters: typeof initial, byName = false) {
  if (!review) return queryFor(filters);
  return queryFor({ status: "submitted", [byName ? "keyword" : "description"]: filters.keyword });
}

export function reviewTypeOptions(records: Defect[]) {
  const types = new Set<string>();
  for (const item of records) {
    if (item.status === "submitted" && item.reportReviewType?.trim()) types.add(item.reportReviewType);
  }
  return [...types];
}

// 服务的关键字还会命中描述、位置和类别。按报缺时的设备和原单摘录收窄后再分页。
export function reviewDeviceRows(records: Defect[], keyword: string, deviceType = "", reviewType = "") {
  const name = keyword.trim().toLowerCase();
  if (!name && !deviceType && !reviewType) return records;
  return records.filter(
    (item) =>
      (!deviceType || item.deviceType === deviceType) &&
      (!reviewType || item.reportReviewType === reviewType) &&
      (!name || (item.deviceName || "").toLowerCase().includes(name)),
  );
}

export function DefectWork({
  review,
  detail,
  open,
  guard,
}: {
  review: boolean;
  detail: WorkTarget | null;
  open: (item: WorkTarget | null, trigger?: HTMLButtonElement) => void;
  guard: ReturnType<typeof useEditGuard>;
}) {
  const { station, stations, role, actorId } = useStation();
  const stationName = stationOptions(stations).label(station);
  const [filters, setFilters] = useState(initial);
  const [byName, setByName] = useState(false);
  const [reviewType, setReviewType] = useState("");
  const reviewLabel = byName ? "设备名称" : "缺陷描述";
  const [creating, create] = useState<{ allowDiscovery: boolean } | null>(null);
  const [selected, selectOne] = useState<Defect>();
  const [editing, edit] = useState<Defect>();
  const [withdrawing, withdraw] = useState<Defect>();
  const detailPanel = useRef<HTMLDivElement>(null);
  const query = defectWorkQuery(review, filters, byName);
  const dateError = rangeError("发现", filters.discoveredFrom, filters.discoveredTo);
  const report = useDefectReport(role, station.id, dateError ? null : query, !review && role === "operator");
  const { data } = report;
  const legacy = data?.snapshot === null;
  const devices = useResource<(Device & { stationId?: string })[]>(
    role,
    review ? null : stationPath(station.id, "devices"),
    actorId,
  );
  const mismatch = devices.data?.some((device) => device.stationId !== undefined && device.stationId !== station.id);
  const available = mismatch ? [] : (devices.data ?? []);
  const wrongStatus = review && data?.items.some((item) => item.status !== "submitted");
  const pending = review && !wrongStatus ? (data?.items ?? []) : [];
  const reviewTypes = reviewTypeOptions(pending);
  const deviceTypes = review
    ? pending.flatMap((item) => (item.deviceType?.trim() ? [item.deviceType] : []))
    : available.map((device) => device.type);
  const types = [...new Set(deviceTypes)].map((name) => ({ id: name, name }));
  const unsupported = report.error === "筛选项无效" && (filters.discoveredFrom || filters.discoveredTo);
  let error = report.error;
  if (unsupported) error = "当前服务不支持发现日期筛选，请清除发现日期。";
  if (wrongStatus) error = "待审核工单状态不符，请刷新后再核对。";
  if (mismatch) error = "设备清单与所选电站不符，请重新加载。";
  const canReport = !review && role === "operator" && !legacy;

  const corrections =
    canReport && !error && Array.isArray(data?.correctableIds)
      ? { ids: new Set(data.correctableIds), edit }
      : undefined;
  const withdrawals =
    canReport && !error && Array.isArray(data?.withdrawableIds)
      ? { ids: new Set(data.withdrawableIds), open: withdraw }
      : undefined;
  const target = selected && data?.items.includes(selected) ? selected : undefined;

  function reload() {
    devices.reload();
    report.reload();
  }
  function refreshList() {
    open(null);
    report.reload();
  }

  useEffect(() => {
    if (!detail) return;
    detailPanel.current?.focus();
  }, [detail]);

  return (
    <>
      <TabsContent
        value="work"
        forceMount
        hidden={Boolean(detail)}
        className="panel min-w-0"
        data-search={review ? "review" : "orders"}
      >
        <ListTools
          label={review ? "消缺审核" : "缺陷登记与消缺"}
          filtering={review ? Boolean(filters.keyword.trim() || filters.deviceType || reviewType) : Boolean(query)}
          summary={review ? "待审核工单" : "有效缺陷列表"}
          reset={() => {
            setFilters(initial);
            setByName(false);
            setReviewType("");
            report.reload();
          }}
          onSearch={report.reload}
          refresh={reload}
          actions={
            <>
              {canReport && (
                <>
                  <Button
                    size="sm"
                    title={data && !available.length ? "本站暂无可用于报缺的设备" : undefined}
                    disabled={!data || !available.length}
                    onClick={() => create({ allowDiscovery: Boolean(data?.stats.byRecovery) })}
                  >
                    <Plus />
                    新增报缺
                  </Button>
                  <CorrectionAction item={target} controls={corrections} />
                  <WithdrawalAction item={target} controls={withdrawals} />
                </>
              )}
              {!review && !legacy && <WithdrawnDialog stationName={stationName} />}
            </>
          }
        >
          <div data-field="">
            <span>电站名称</span>
            <div className="min-w-0 rounded-md border [&_.workbench-site-label]:hidden">
              <StationSelect />
            </div>
          </div>
          <div data-field="">
            <span className="shrink-0">设备类型</span>
            <Choice
              label="设备类型"
              value={filters.deviceType}
              options={withHistory(types, filters.deviceType)}
              onChange={(deviceType) => setFilters({ ...filters, deviceType })}
            />
          </div>
          {!review && (
            <div data-field="">
              <span className="shrink-0">状态</span>
              <Choice
                label="状态"
                value={filters.status}
                options={optionsFor(statuses)}
                onChange={(status) => setFilters({ ...filters, status })}
              />
            </div>
          )}
          <div data-field={review ? "query" : ""}>
            {review ? (
              <select
                aria-label="审核检索字段"
                className="bg-background h-8 rounded-md border px-2"
                value={byName ? "deviceName" : "description"}
                onChange={(event) => setByName(event.target.value === "deviceName")}
              >
                <option value="description">缺陷描述</option>
                <option value="deviceName">设备名称</option>
              </select>
            ) : (
              <label className="shrink-0" htmlFor="defect-work-keyword">
                关键字
              </label>
            )}
            <Input
              id="defect-work-keyword"
              aria-label={review ? reviewLabel : "关键字"}
              type="search"
              maxLength={1000}
              value={filters.keyword}
              placeholder={review ? `请输入${reviewLabel}` : "描述、设备名称、故障类别或位置"}
              disabled={review && !byName && Boolean(data && !data.supportsDescriptionFilter && !filters.keyword)}
              onChange={(event) => setFilters({ ...filters, keyword: event.target.value })}
            />
          </div>
          {review ? (
            <label data-field="">
              <span className="shrink-0">审核类型</span>
              <select
                aria-label="审核类型"
                className="bg-background min-w-0 rounded-md border px-2 whitespace-pre"
                value={reviewType}
                title={reviewType || "按本站待审核工单的原单摘录筛选"}
                onChange={(event) => setReviewType(event.target.value)}
              >
                <option value="">全部审核类型</option>
                {reviewType && !reviewTypes.includes(reviewType) && (
                  <option hidden disabled value={reviewType}>
                    {reviewType}（{data ? "暂无匹配" : "待核对"}）
                  </option>
                )}
                {reviewTypes.map((type) => (
                  <option key={type} value={type}>
                    {type}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <DiscoveryDates
              start={filters.discoveredFrom}
              end={filters.discoveredTo}
              change={(discoveredFrom, discoveredTo) => setFilters({ ...filters, discoveredFrom, discoveredTo })}
              error={dateError}
            />
          )}
        </ListTools>
        {devices.error && <Pending {...devices} />}
        {legacy && (
          <p className="text-muted-foreground px-4 pb-3 text-[length:var(--work-note)]">
            当前服务不支持同版核对，仅供查阅。
          </p>
        )}
        {review && !byName && data && !data.supportsDescriptionFilter && (
          <p className="text-muted-foreground px-4 pb-3 text-[length:var(--work-note)]">
            当前服务不支持按缺陷描述筛选。
          </p>
        )}
        {dateError && (
          <p data-date-error="" role="status" className="text-destructive px-4 pb-3 text-sm">
            {dateError}
          </p>
        )}
        {!dateError && (!data || error) && <Pending error={error} reload={reload} />}
        {!dateError && !error && data && (
          <WorkTable
            key={review ? JSON.stringify([filters.deviceType, reviewType]) : ""}
            filtering={Boolean(query || filters.deviceType || reviewType)}
            records={
              review
                ? reviewDeviceRows(data.items, byName ? filters.keyword : "", filters.deviceType, reviewType)
                : data.items
            }
            review={review}
            stationName={stationName}
            role={role}
            readOnly={legacy}
            corrections={corrections}
            withdrawals={withdrawals}
            selectOne={corrections || withdrawals ? selectOne : undefined}
            open={(target, trigger) => open(legacy && !review ? { ...target, summaryOnly: true } : target, trigger)}
          />
        )}
        {!review && data && !error && !dateError && data.items.length > 0 && <FaultHoursNote />}
      </TabsContent>
      {detail && (
        <TabsContent ref={detailPanel} value="detail" className="min-w-0">
          {legacy || detail.summaryOnly ? (
            <section className="panel">
              <WorkSummary item={detail.item} stationName={stationName} />
              <p className="p-4 wrap-anywhere">最新处理结果 · {detail.item.result || "尚未提交处理结果"}</p>
            </section>
          ) : (
            <DefectDetail
              key={detail.item.id}
              id={detail.item.id}
              guard={guard}
              work={{ stationName, process: detail.process }}
              reviewVersion={detail.item.status === "submitted" ? detail.item.version : undefined}
              refresh={refreshList}
            />
          )}
        </TabsContent>
      )}
      {withdrawing && withdrawals?.ids.has(withdrawing.id) && data?.items.includes(withdrawing) && (
        <WithdrawalDialog
          target={withdrawing}
          stationName={stationName}
          close={() => withdraw(undefined)}
          refresh={() => {
            withdraw(undefined);
            selectOne(undefined);
            refreshList();
          }}
        />
      )}
      {editing && (
        <CorrectionDialog
          target={editing}
          close={() => edit(undefined)}
          refresh={() => {
            edit(undefined);
            refreshList();
          }}
        />
      )}
      {creating && (
        <ReportDialog
          devices={available}
          initialDevice=""
          allowDiscovery={creating.allowDiscovery}
          refreshCatalog={report.reload}
          close={() => create(null)}
          saved={(item) => {
            create(null);
            setFilters(initial);
            report.reload();
            toast.success("报缺成功，等待消缺", { description: `${item.deviceName} · #${item.id}` });
          }}
        />
      )}
    </>
  );
}
