"use client";

import { useEffect, useState } from "react";

import { ClipboardCheck, ListTree, Plus, RotateCcw, Search } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useResource } from "@/hooks/use-resource";
import { localIdentity, stationPath } from "@/lib/api";
import { type Device, timestamp } from "@/lib/power";

import { MonthSelect, PageHeading } from "../_components/controls";
import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { CategoryDialog } from "./category-dialog";
import { DefectDetail } from "./defect-detail";
import {
  type Category,
  categoryLabel,
  type Defect,
  type DrillField,
  elapsedRanges,
  elapsedText,
  levels,
  type ManagedCategory,
  queryFor,
  type Stats,
  shutdownStates,
  statuses,
  timeText,
} from "./defects";
import { Choice, optionsFor, StatusLabel } from "./fields";
import { ReportDialog } from "./report-dialog";
import { Statistics } from "./statistics";

const defaults = {
  deviceType: "",
  deviceId: "",
  categoryId: "",
  level: "",
  status: "",
  shutdown: "",
  elapsed: "",
  recovery: "",
  keyword: "",
};

const roleHints = {
  operator: "维护类别、报缺、记录进展及提交处理结果",
  reviewer: "查阅历次提交，可退回补充或归档",
  manager: "授权站点只读",
};

// Only remember the ID. The active role must still receive the record in its own station list.
function useSelection(stationId: string) {
  const key = `power-cloud.defects.${stationId}`;
  const [id, select] = useState(() => {
    if (localIdentity) return "";
    try {
      return sessionStorage.getItem(key) ?? "";
    } catch {
      return "";
    }
  });
  useEffect(() => {
    if (localIdentity) return;
    try {
      if (id) sessionStorage.setItem(key, id);
      else sessionStorage.removeItem(key);
    } catch {
      // Selection still works in memory when storage is unavailable.
    }
  }, [id, key]);
  return [id, select] as const;
}

export default function DefectsPage() {
  const { role, station, month } = useStation();
  const [filters, setFilters] = useState(defaults);
  const [monthly, setMonthly] = useState(false);
  const [selectedId, setSelected] = useSelection(station.id);
  const [dialog, setDialog] = useState<"report" | "categories">();
  const devices = useResource<Device[]>(role, stationPath(station.id, "devices"));
  const base = stationPath(station.id, "defects");
  const catalog = useResource<ManagedCategory[]>(role, `${base}/categories/manage`);
  // Older services only expose the read-only category list.
  const legacy = useResource<Category[]>(role, catalog.error ? `${base}/categories` : null);
  const categories = catalog.data ?? legacy.data;
  const query = queryFor({ ...filters, month: monthly ? month : "" });
  const records = useResource<Defect[]>(role, base + query);
  const stats = useResource<Stats>(role, `${base}/stats${query}`);

  const allDevices = devices.data ?? [];
  const types = [...new Set(allDevices.map((device) => device.type))].map((name) => ({ id: name, name }));
  const deviceOptions = allDevices.filter((device) => !filters.deviceType || device.type === filters.deviceType);
  const type = deviceOptions.find((device) => device.id === filters.deviceId)?.type ?? filters.deviceType;
  const categoryOptions = (categories ?? [])
    .filter((category) => !type || category.deviceType === type)
    .map((category) => ({ id: category.id, name: categoryLabel(category, !type) }));
  const selected = records.data?.find((record) => record.id === selectedId) ?? records.data?.[0];
  const hasRecovery = Boolean(stats.data?.byRecovery ?? (selected && "recoveredAt" in selected));
  const pendingReview = filters.status === "submitted";
  const emptyText = query ? "没有符合条件的缺陷记录。" : "本站暂无缺陷记录。";

  function drill(field: DrillField, value: string) {
    setFilters((current) => ({ ...current, [field]: current[field] === value ? "" : value }));
    setSelected("");
  }

  function reloadRecords() {
    records.reload();
    stats.reload();
  }

  function reset() {
    setFilters(defaults);
    setMonthly(false);
    setSelected("");
  }

  return (
    <div className="space-y-5">
      <PageHeading
        title="缺陷消缺"
        detail={`${station.name} · 本机虚构演示 · ${roleHints[role]}`}
        reload={() => {
          devices.reload();
          catalog.reload();
          reloadRecords();
        }}
      >
        <Button variant="outline" disabled={!categories} onClick={() => setDialog("categories")}>
          <ListTree />
          {role === "operator" && catalog.data ? "缺陷类别管理" : "缺陷类别"}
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
        {role === "operator" && (
          <Button disabled={!allDevices.length} onClick={() => setDialog("report")}>
            <Plus />
            设备报缺
          </Button>
        )}
      </PageHeading>

      <section aria-label="查询缺陷" className="panel space-y-2.5 p-4 @xl:px-5">
        <div className="grid grid-cols-2 gap-2 @2xl:grid-cols-3 @5xl:grid-cols-[1fr_1fr_1.5fr_1fr_1fr]">
          <Choice
            label="设备类型"
            options={types}
            value={filters.deviceType}
            disabled={!types.length}
            onChange={(deviceType) => setFilters({ ...filters, deviceType, deviceId: "", categoryId: "" })}
          />
          <Choice
            label="设备"
            options={deviceOptions}
            value={filters.deviceId}
            disabled={!deviceOptions.length}
            onChange={(deviceId) => setFilters({ ...filters, deviceId, categoryId: "" })}
          />
          <div className="col-span-2 min-w-0 @2xl:col-span-1">
            <Choice
              label="缺陷类别"
              options={categoryOptions}
              value={filters.categoryId}
              disabled={!categoryOptions.length}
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
              aria-label="搜索缺陷"
              className="pl-8"
              value={filters.keyword}
              maxLength={1000}
              onChange={(event) => setFilters({ ...filters, keyword: event.target.value })}
              placeholder="设备名称、缺陷描述、类别或位置"
            />
          </div>
          {(Boolean(catalog.data ?? stats.data?.byElapsed) || filters.shutdown || filters.elapsed) && (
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
          {(hasRecovery || filters.recovery || (!stats.data && !stats.error)) && (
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
          <label className="flex h-8 items-center gap-1.5 px-1 text-[0.8125rem]">
            <input
              type="checkbox"
              className="accent-primary size-4"
              checked={monthly}
              onChange={(event) => setMonthly(event.target.checked)}
            />
            按报缺月份
          </label>
          {monthly && <MonthSelect />}
          <Button variant="outline" onClick={reset}>
            <RotateCcw />
            重置
          </Button>
        </div>
        {devices.error && <Pending {...devices} />}
        {catalog.error && <Pending error={`类别管理暂不可用，${catalog.error}`} reload={catalog.reload} />}
        {legacy.error && <Pending {...legacy} />}
      </section>

      {stats.data ? (
        <Statistics
          stats={stats.data}
          categories={categories ?? []}
          devices={allDevices}
          filters={filters}
          drill={drill}
        />
      ) : (
        <Pending {...stats} />
      )}

      {!records.data && <Pending {...records} />}
      {records.data && !selected && (
        <div className="panel">
          <Empty>
            {pendingReview ? "当前筛选范围内没有待审核的缺陷。" : emptyText}
            {query && (
              <Button variant="outline" size="sm" onClick={reset}>
                清除筛选
              </Button>
            )}
          </Empty>
        </div>
      )}
      {records.data && selected && (
        <div className="grid items-start gap-4 @3xl:grid-cols-[minmax(17rem,33%)_minmax(0,1fr)]">
          <section className="panel overflow-hidden">
            <h2 className="panel-title border-b px-4 py-3">
              缺陷记录 <span className="text-muted-foreground ml-1 text-xs font-normal">{records.data.length} 条</span>
            </h2>
            <div className="max-h-60 divide-y overflow-y-auto @3xl:max-h-[max(22rem,calc(100dvh-25rem))]">
              {records.data.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={selected.id === item.id}
                  onClick={() => setSelected(item.id)}
                  className="hover:bg-muted/50 block w-full space-y-1.5 px-4 py-3.5 text-left focus-visible:-outline-offset-2 aria-pressed:bg-blue-500/7 aria-pressed:inset-shadow-[3px_0_var(--series-primary)]"
                >
                  <span className="flex items-center justify-between gap-2 text-sm font-medium">
                    <span className="truncate">
                      {item.deviceName} · {item.categoryName}
                    </span>
                    <StatusLabel status={item.status} />
                  </span>
                  <span className="line-clamp-2 text-[0.8125rem] [overflow-wrap:anywhere] text-(--axis-ink)">
                    {item.description}
                  </span>
                  <span className="text-muted-foreground block text-xs">
                    报缺时{item.shutdown ? "已停机" : "未停机"} ·{" "}
                    {item.status === "submitted" && "recoveredAt" in item
                      ? `本次恢复时刻 ${timeText(item.recoveredAt)}`
                      : `流程耗时 ${elapsedText(item.elapsedSeconds)}`}
                  </span>
                  <span className="text-muted-foreground flex flex-wrap justify-between gap-x-2 text-xs tabular-nums">
                    <span>
                      {levels[item.level]} · #{item.id.slice(0, 8)}
                    </span>
                    <time dateTime={item.reportedAt}>报缺 {timestamp(item.reportedAt).slice(0, 16)}</time>
                  </span>
                </button>
              ))}
            </div>
          </section>
          <DefectDetail
            key={selected.id}
            id={selected.id}
            currentCategory={catalog.data?.find((item) => item.id === selected.categoryId)}
            refresh={() => {
              setSelected(selected.id);
              reloadRecords();
            }}
          />
        </div>
      )}

      {dialog === "categories" && (
        <CategoryDialog
          types={types}
          categories={categories}
          managed={catalog.data}
          error={legacy.error}
          reload={catalog.reload}
          close={() => setDialog(undefined)}
          select={(category) => {
            setMonthly(false);
            setFilters({ ...defaults, deviceType: category.deviceType, categoryId: category.id });
            setSelected("");
            setDialog(undefined);
          }}
        />
      )}
      {dialog === "report" && role === "operator" && (
        <ReportDialog
          devices={allDevices}
          initialDevice={filters.deviceId}
          allowDiscovery={hasRecovery}
          refreshCatalog={catalog.reload}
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
