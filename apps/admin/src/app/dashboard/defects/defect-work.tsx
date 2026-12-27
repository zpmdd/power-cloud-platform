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
import { businessHref } from "../_components/workspace/business";
import { ListTools } from "../organization/list-tools";
import { DefectDetail, type useEditGuard } from "./defect-detail";
import { type Defect, queryFor, statuses } from "./defects";
import { Choice, optionsFor, withHistory } from "./fields";
import { DiscoveryDates, rangeError } from "./query-controls";
import { ReportDialog } from "./report-dialog";
import { useDefectReport } from "./use-defect-report";
import { WorkSummary } from "./work-summary";
import { UnavailableAction, WorkTable, type WorkTarget } from "./work-table";

const initial = { deviceType: "", status: "", keyword: "", discoveredFrom: "", discoveredTo: "" };

export function defectWorkQuery(review: boolean, filters: typeof initial, byName = false) {
  if (!review) return queryFor(filters);
  return queryFor({ status: "submitted", [byName ? "keyword" : "description"]: filters.keyword });
}

// 服务的关键字还会命中描述、位置和类别。只保留报缺时的设备名命中项，再交给表格分页。
export function reviewDeviceRows(records: Defect[], keyword: string) {
  const name = keyword.trim().toLowerCase();
  return name ? records.filter((item) => (item.deviceName || "").toLowerCase().includes(name)) : records;
}

export function DefectWork({
  review,
  detail,
  open,
  guard,
}: {
  review: boolean;
  detail: WorkTarget | null;
  open: (item: WorkTarget | null) => void;
  guard: ReturnType<typeof useEditGuard>;
}) {
  const { station, stations, role, actorId } = useStation();
  const stationName = stationOptions(stations).label(station);
  const [filters, setFilters] = useState(initial);
  const [byName, setByName] = useState(false);
  const reviewLabel = byName ? "设备名称" : "缺陷描述";
  const [creating, create] = useState<{ allowDiscovery: boolean } | null>(null);
  const detailPanel = useRef<HTMLDivElement>(null);
  const query = defectWorkQuery(review, filters, byName);
  const dateError = rangeError("发现", filters.discoveredFrom, filters.discoveredTo);
  const report = useDefectReport(role, station.id, dateError ? null : query);
  const { data } = report;
  const legacy = data?.snapshot === null;
  const devices = useResource<(Device & { stationId?: string })[]>(
    role,
    review ? null : stationPath(station.id, "devices"),
    actorId,
  );
  const mismatch = devices.data?.some((device) => device.stationId !== undefined && device.stationId !== station.id);
  const available = mismatch ? [] : (devices.data ?? []);
  const types = [...new Set(available.map((device) => device.type))].map((name) => ({ id: name, name }));
  const wrongStatus = review && data?.items.some((item) => item.status !== "submitted");
  const unsupported = report.error === "筛选项无效" && (filters.discoveredFrom || filters.discoveredTo);
  let error = report.error;
  if (unsupported) error = "当前服务不支持发现日期筛选，请清除发现日期。";
  if (wrongStatus) error = "待审核工单状态不符，请刷新后再核对。";
  if (mismatch) error = "设备清单与所选电站不符，请重新加载。";
  const canReport = !review && role === "operator" && !legacy;

  function reload() {
    devices.reload();
    report.reload();
  }
  function refreshList() {
    open(null);
    report.reload();
  }

  // 工作台重选同一地址不会重新挂载页面。仅在当前详情处理本页链接，沿用关闭时的草稿保护。
  useEffect(() => {
    if (!detail) return;
    detailPanel.current?.focus();
  }, [detail]);
  useEffect(() => {
    if (!detail) return;
    const path = businessHref(review ? "resolution-review" : "defects");
    function reselect(event: MouseEvent) {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      )
        return;
      const link = event.target instanceof Element ? event.target.closest("a[aria-current=page]") : null;
      if (
        !(link instanceof HTMLAnchorElement) ||
        link.target ||
        link.hasAttribute("download") ||
        link.origin !== location.origin ||
        link.pathname !== path ||
        link.search ||
        link.hash
      )
        return;
      event.preventDefault();
      guard.request(() => open(null));
    }
    document.addEventListener("click", reselect, true);
    return () => document.removeEventListener("click", reselect, true);
  }, [detail, review, guard, open]);

  return (
    <>
      <TabsContent
        value="work"
        forceMount
        hidden={Boolean(detail)}
        className="panel min-w-0 [&_button[data-size=icon-sm][aria-label]]:rounded-full"
      >
        <ListTools
          label={review ? "消缺审核" : "缺陷故障"}
          filtering={review ? Boolean(filters.keyword.trim()) : Boolean(query)}
          summary={review ? "待审核工单" : "缺陷列表"}
          reset={() => {
            setFilters(initial);
            setByName(false);
            report.reload();
          }}
          onSearch={report.reload}
          refresh={reload}
          actions={
            canReport && (
              <>
                <Button
                  size="sm"
                  disabled={!data || !available.length}
                  onClick={() => create({ allowDiscovery: Boolean(data?.stats.byRecovery) })}
                >
                  <Plus />
                  新增
                </Button>
                <UnavailableAction action="修改" />
                <UnavailableAction action="删除" />
              </>
            )
          }
        >
          <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
            电站名称
            <div className="flex max-w-56 min-w-0 rounded-md border [&>span]:hidden">
              <StationSelect />
            </div>
          </div>
          {!review && (
            <>
              <div className="flex min-w-0 items-center gap-2 text-sm">
                <span className="shrink-0">设备类型</span>
                <Choice
                  label="设备类型"
                  value={filters.deviceType}
                  options={withHistory(types, filters.deviceType)}
                  onChange={(deviceType) => setFilters({ ...filters, deviceType })}
                />
              </div>
              <div className="flex min-w-0 items-center gap-2 text-sm">
                <span className="shrink-0">状态</span>
                <Choice
                  label="状态"
                  value={filters.status}
                  options={optionsFor(statuses)}
                  onChange={(status) => setFilters({ ...filters, status })}
                />
              </div>
            </>
          )}
          <div className="flex min-w-0 flex-1 basis-60 items-center gap-2 text-sm">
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
            <label className="flex items-center gap-2 text-sm">
              审核类型
              <select aria-label="审核类型" disabled className="text-muted-foreground h-8 rounded-md border px-2">
                <option>暂未提供</option>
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
        {legacy && <p className="text-muted-foreground px-4 pb-3 text-xs">当前服务不支持同版核对，仅供查阅。</p>}
        {review && !byName && data && !data.supportsDescriptionFilter && (
          <p className="text-muted-foreground px-4 pb-3 text-xs">当前服务不支持按缺陷描述筛选。</p>
        )}
        {dateError && (
          <p role="status" className="px-4 pb-3 text-sm">
            请核对发现日期后重新查询。
          </p>
        )}
        {!dateError && (!data || error) && <Pending error={error} reload={reload} />}
        {!dateError && !error && data && (
          <WorkTable
            records={review && byName ? reviewDeviceRows(data.items, filters.keyword) : data.items}
            review={review}
            stationName={stationName}
            role={role}
            readOnly={legacy}
            open={open}
          />
        )}
        {!review && (
          <p className="text-muted-foreground border-t px-4 py-2 text-xs">
            故障时长按发现至记录恢复计算。待消缺或退回后未恢复的“约”为本机估算，未记录显示“—”。
          </p>
        )}
      </TabsContent>
      {detail && (
        <TabsContent ref={detailPanel} value="detail" className="min-w-0">
          {legacy ? (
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
