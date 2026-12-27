"use client";

import { useEffect, useRef, useState } from "react";

import { ChartNoAxesCombined, X } from "lucide-react";
import { toast } from "sonner";

import { useBusinessView } from "@/app/dashboard/_components/workspace/business-view";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import { number } from "@/lib/power";

import type { ModelSetting } from "../_components/asset-model";
import { PageHeading } from "../_components/controls";
import { useScopeChangeNotice, useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import type { BusinessView } from "../_components/workspace/business";
import { AssetDetails, type Selection } from "./asset-details";
import { AreaTree, AssetFilters, ClassTree } from "./asset-filters";
import { AssetStats } from "./asset-stats";
import { DeviceTable, Models, Parts } from "./asset-tables";
import {
  type Area,
  type Asset,
  type AssetType,
  assetQuery,
  type DeviceSection,
  emptyFilters,
  type Filters,
  flattenAreas,
  type ModelClass,
  matchesStationName,
  type Stats,
} from "./assets";
import { assetsViewFor, isStationView, stationViews } from "./assets-view";
import { validCatalog, versioned } from "./class-catalog";
import { ClassControls } from "./class-controls";
import { initialDisplay, PositionEditor } from "./position-editor";
import { StationBasics } from "./station-basics";
import { StationComparison } from "./station-comparison";
import { StationRecords } from "./station-records";

const views = [
  ["devices", "设备清单"],
  ["map", "业务地图"],
  ["models", "设备型号"],
  ["parts", "部件台账"],
  ["positions", "位置标注"],
  ["stats", "台账统计"],
];

const directoryTitles: Partial<Record<BusinessView, string>> = {
  operations: "电站概览",
  classifications: "厂站模型",
  positions: "厂站模型",
};

function stationList(rows: (Asset | null)[] | null, stationId: string): rows is Asset[] {
  return Array.isArray(rows) && rows.every((row) => row?.stationId === stationId && !!row.id);
}

export default function AssetsPage() {
  const business = useBusinessView();
  return <AssetsWorkspace key={business} business={business} />;
}

function AssetsWorkspace({ business }: { business?: BusinessView }) {
  const { role, station, stations, username } = useStation();
  const operations = business === "operations";
  const directoryTitle = business && directoryTitles[business];
  const base = stationPath(station.id, "assets");
  const [areaId, setAreaId] = useState(station.id);
  const [view, setView] = useState<string>(() => assetsViewFor(business));
  const [comparing, setComparing] = useState(business === "asset-statistics");
  const stationView = operations && isStationView(view);
  const recordSection = stationView && view !== "geography" && view !== "basics" ? view : null;
  const deviceView = business === "classifications" ? "classifications" : "devices";
  const [deviceTabs, setDeviceTabs] = useState<string[]>([]);
  const [filters, setFilters] = useState(emptyFilters);
  const [selected, setSelected] = useState("");
  const [dialog, setDialog] = useState<Selection | undefined>(undefined);
  const standalone = operations && dialog?.kind === "device";
  const opener = useRef<HTMLButtonElement | null>(null);
  const returnFocus = useRef<HTMLButtonElement | null>(null);
  const [modelRevision, setModelRevision] = useState(0);
  const [display, setDisplay] = useState(initialDisplay);
  const [hasCatalog, setHasCatalog] = useState(business === "classifications");
  const [positionNotice, setPositionNotice] = useState<string>();
  const bindingNotice =
    role === "operator" ? "请先完成或撤销分类绑定并关闭弹窗，再切换站点。" : "请先关闭分类绑定详情，再切换站点。";
  const switchNotice = dialog?.kind === "binding" ? bindingNotice : positionNotice;
  useScopeChangeNotice(switchNotice, { navigation: Boolean(positionNotice) });

  // 仅正常关闭请求回焦，详情间跳转和主动定位不打断新目标。
  useEffect(() => {
    const button = returnFocus.current;
    returnFocus.current = null;
    if (!dialog) opener.current = null;
    if (
      !dialog &&
      button?.isConnected &&
      document.activeElement === document.body &&
      !button.closest("[hidden], [inert], [aria-hidden=true], [aria-disabled=true], :disabled")
    ) {
      button.focus({ preventScroll: true });
    }
  }, [dialog]);

  const areas = useResource<Area>(role, comparing ? null : `${base}/areas`);
  const types = useResource<AssetType[]>(role, comparing ? null : `${base}/types`);
  const settings = useResource<ModelSetting[]>(role, view === "models" && !comparing ? `${base}/model-settings` : null);
  const query = assetQuery(areaId, view === "parts" || stationView ? emptyFilters : filters);
  const list = useResource<Asset[]>(
    role,
    comparing || view === "stats" || view === "basics" || recordSection ? null : base + query,
  );
  // Keep the saved area outline stable when a device filter hides some or all of its points.
  const areaQuery = assetQuery(areaId, emptyFilters);
  const showsMap = !comparing && (view === "positions" || view === "map" || view === "geography");
  const unfiltered = useResource<Asset[]>(role, showsMap && query !== areaQuery ? base + areaQuery : null);
  const positions = query === areaQuery ? list : unfiltered;
  const stats = useResource<Stats>(role, !comparing && view === "stats" ? `${base}/stats${query}` : null);
  const devices = list.data && stationList(list.data, station.id) ? list.data : undefined;
  const current = selected ? devices?.find((item) => item.id === selected) : devices?.[0];

  // Older station services have no classification endpoint. Keep the tree available across empty filters.
  const supportsClasses =
    devices?.some((item) => item.binding !== undefined) === true ||
    stats.data?.byModelClass !== undefined ||
    dialog?.kind === "binding";
  useEffect(() => {
    if (supportsClasses) setHasCatalog(true);
  }, [supportsClasses]);
  const directory = useResource<ModelClass[]>(role, !comparing && hasCatalog ? `${base}/model-classes` : null);
  const entries = directory.data;
  const groups = types.data;
  const checked = entries !== undefined && groups !== undefined;
  const classes = checked && validCatalog(entries, station.id, groups) ? entries : [];
  const catalogError =
    Array.isArray(entries) && !entries.length
      ? "本站暂无模型分类"
      : "本站分类目录、类型或版本不一致，暂不可维护分组和绑定";
  const catalog = {
    data: classes.length ? classes : undefined,
    error: directory.error ?? (checked && !classes.length ? catalogError : undefined),
    reload: directory.reload,
  };
  const missingClass = Boolean(
    filters.modelClassId && (checked || catalog.error) && !classes.some((item) => item.id === filters.modelClassId),
  );

  function refreshAssignments() {
    setModelRevision((revision) => revision + 1);
    list.reload();
    stats.reload();
  }

  function canLeavePosition() {
    if (!positionNotice) return true;
    toast.warning(positionNotice);
    return false;
  }

  function refresh() {
    if (!canLeavePosition()) return;
    setDialog(undefined);
    areas.reload();
    types.reload();
    settings.reload();
    catalog.reload();
    list.reload();
    unfiltered.reload();
    stats.reload();
  }

  function filter(next: Filters) {
    if (!canLeavePosition()) return;
    setSelected("");
    setFilters(next);
  }

  function choose(id: string) {
    if (!canLeavePosition()) return;
    setSelected("");
    setAreaId(id);
    if (directoryTitle) {
      if (id === station.id) setFilters(emptyFilters);
      setView(assetsViewFor(business, id === station.id));
    }
  }

  function open(id: string, section?: DeviceSection) {
    if (operations) {
      if (!canLeavePosition()) return;
      setDeviceTabs((tabs) => (tabs.includes(id) ? tabs : [...tabs, id]));
    }
    setDialog({ kind: "device", id, section });
  }

  function close() {
    returnFocus.current = opener.current;
    setDialog(undefined);
  }

  function locate(id: string, target: "map" | "positions" = "positions") {
    if (!canLeavePosition()) return;
    setDialog(undefined);
    setSelected(id);
    setDisplay((previous) => ({ ...previous, markers: true }));
    setView(target);
  }

  const root = areas.data;
  const areaName =
    directoryTitle && root && areaId !== root.id
      ? flattenAreas(root).find((item) => item.id === areaId)?.name
      : undefined;
  const tabs = stationView
    ? stationViews
    : views.map(([key, label]) => {
        if (key === "devices" && business === "classifications") return [deviceView, "设备模型分类"];
        if (key === "positions" && business === "positions") return [key, "设备位置标注"];
        return [key, label];
      });
  if (comparing) {
    return (
      <StationComparison
        key={JSON.stringify([role, username, stations])}
        initial={view === "parts" || stationView ? emptyFilters : filters}
        back={() => setComparing(false)}
      />
    );
  }
  if (
    (root && (root.id !== station.id || !matchesStationName(station.name, root.name))) ||
    (stats.data &&
      (stats.data.stationId !== station.id || !matchesStationName(station.name, stats.data.stationName))) ||
    (list.data !== undefined && !devices)
  ) {
    return <Pending error="台账数据与当前站点不匹配" reload={refresh} />;
  }
  return (
    <div className="@container/assets space-y-5">
      <PageHeading
        title="设备运维中心"
        detail={`${station.name} · 装机 ${number(station.capacityMW)} MW · 设备与点位均为虚构样例${role !== "operator" ? " · 只读" : ""}`}
        reload={standalone ? undefined : refresh}
      >
        {operations && !standalone && (
          <Button
            variant="outline"
            onClick={() => {
              if (!stationView) return choose(station.id);
              setSelected("");
              setView("devices");
            }}
          >
            {stationView ? "设备清单" : "返回站内视图"}
          </Button>
        )}
        {!standalone && (
          <Button variant="outline" onClick={() => canLeavePosition() && setComparing(true)}>
            <ChartNoAxesCombined />
            多站对照
          </Button>
        )}
      </PageHeading>
      {operations && deviceTabs.length > 0 && (
        <fieldset className="flex min-w-0 flex-wrap items-center gap-2">
          <legend className="sr-only">运维中心与设备详情</legend>
          <Button size="sm" variant={standalone ? "outline" : "secondary"} aria-pressed={!standalone} onClick={close}>
            设备运维中心
          </Button>
          {deviceTabs.map((id) => {
            const active = standalone && dialog.id === id;
            return (
              <div key={id} className="flex min-w-0 items-center rounded-md border">
                <Button
                  size="sm"
                  variant={active ? "secondary" : "ghost"}
                  className="min-w-0"
                  aria-pressed={active}
                  onClick={() => !active && open(id)}
                >
                  <span className="truncate">设备台账详情 · {id}</span>
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`关闭设备台账详情 ${id}`}
                  onClick={() => {
                    if (active) close();
                    setDeviceTabs((tabs) => tabs.filter((tab) => tab !== id));
                  }}
                >
                  <X />
                </Button>
              </div>
            );
          })}
        </fieldset>
      )}
      {(!root || !groups) && <Pending error={areas.error ?? types.error} reload={refresh} />}
      {catalog.error && <Pending error={`模型分类加载失败，${catalog.error}`} reload={catalog.reload} />}
      {missingClass && !stationView && view !== "parts" && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          当前筛选的模型分类无法核实。
          <Button size="sm" variant="outline" onClick={() => filter({ ...filters, modelClassId: "" })}>
            清除分类筛选
          </Button>
        </div>
      )}
      {root && groups && (
        <div className="grid items-start gap-4 @5xl:grid-cols-[13rem_minmax(0,1fr)]">
          <div className="min-w-0 space-y-4" hidden={standalone}>
            <AreaTree
              root={root}
              selected={areaId}
              choose={choose}
              blocked={switchNotice}
              directoryTitle={directoryTitle}
            />
            {!stationView && view !== "parts" && classes.length > 0 && (
              <div className="hidden @5xl:block">
                <ClassTree
                  classes={classes}
                  selected={filters.modelClassId}
                  choose={(modelClassId) => filter({ ...filters, modelClassId })}
                />
              </div>
            )}
          </div>
          <Tabs
            value={view}
            onClickCapture={(event) => {
              // 只记外层入口。同一台设备的不同部件会显示相同编号。
              if (!dialog && event.target instanceof Element && event.currentTarget.contains(event.target)) {
                opener.current = event.target.closest("button");
              }
            }}
            onValueChange={(next) => canLeavePosition() && setView(next)}
            className={standalone ? "hidden" : "panel @container gap-0 overflow-hidden"}
          >
            <div className="overflow-x-auto border-b px-3 pt-2 pb-1">
              <TabsList
                variant="line"
                aria-label={stationView ? "站内视图" : "设备台账视图"}
                className="@max-xl:w-full @max-xl:flex-wrap @max-xl:gap-y-3 @max-xl:group-data-horizontal/tabs:h-auto"
              >
                {tabs.map(([key, label]) => (
                  <TabsTrigger key={key} value={key} className="@xl:px-3">
                    {label}
                  </TabsTrigger>
                ))}
              </TabsList>
            </div>
            {areaName && view === deviceView && (
              <h2 className="panel-title px-4 pt-3 [overflow-wrap:anywhere]">{areaName}</h2>
            )}
            {view === "basics" && (
              <TabsContent value="basics">
                <StationBasics />
              </TabsContent>
            )}
            {recordSection && (
              <TabsContent value={recordSection}>
                <StationRecords key={recordSection} section={recordSection} />
              </TabsContent>
            )}
            {!stationView && view !== "parts" && (
              <AssetFilters filters={filters} change={filter} types={groups} classes={classes} />
            )}
            {(view === deviceView || view === "stats") && !missingClass && versioned(classes) && (
              <ClassControls
                rows={classes}
                selected={filters.modelClassId}
                choose={(modelClassId) => filter({ ...filters, modelClassId })}
                reload={() => {
                  catalog.reload();
                  refreshAssignments();
                }}
                saved={(rows, modelClassId) => {
                  directory.replace(rows);
                  filter({ ...filters, modelClassId });
                  refreshAssignments();
                }}
              />
            )}
            <TabsContent value={deviceView}>
              {devices ? (
                <>
                  <DeviceTable
                    devices={devices}
                    open={open}
                    locate={locate}
                    onMap={(id) => locate(id, "map")}
                    classes={classes}
                    binding={(id) => setDialog({ kind: "binding", id })}
                  />
                  <div className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 border-t px-4 py-2.5 text-xs tabular-nums">
                    <span>共 {devices.length} 台设备</span>
                    <span>告警 {devices.filter((item) => item.status === "warning").length} 台</span>
                    <span>未标注 {devices.filter((item) => !item.marked).length} 台</span>
                  </div>
                </>
              ) : (
                <Pending {...list} />
              )}
            </TabsContent>
            <TabsContent value="models">
              <Models
                key={`${modelRevision}:${query}`}
                path={`${base}/models${query}`}
                devices={list}
                settings={settings}
                open={(row) => setDialog({ kind: "model", id: row.model, row })}
                showDevices={(model) => {
                  filter({ ...filters, model });
                  setView(deviceView);
                }}
              />
            </TabsContent>
            <TabsContent value="parts">
              {devices ? <Parts key={areaId} devices={devices} areaId={areaId} open={open} /> : <Pending {...list} />}
            </TabsContent>
            {(["map", "positions"] as const).map((mode) => (
              <TabsContent key={mode} value={mode === "map" && view === "geography" ? "geography" : mode}>
                {!devices && <Pending {...list} />}
                {devices && !current && !selected && <Empty>该区域没有符合筛选条件的设备</Empty>}
                {devices && !current && selected && (
                  <Empty>
                    {selected} 已不在当前筛选结果中。
                    <div className="flex flex-wrap justify-center gap-2">
                      {devices[0] && (
                        <Button size="sm" variant="outline" onClick={() => setSelected(devices[0].id)}>
                          继续处理 {devices[0].name}
                        </Button>
                      )}
                      <Button size="sm" variant="outline" onClick={() => setFilters(emptyFilters)}>
                        清除筛选
                      </Button>
                    </div>
                  </Empty>
                )}
                {devices && (
                  <PositionEditor
                    key={JSON.stringify([station.id, areaId, current?.id, current?.version])}
                    mode={mode}
                    asset={current}
                    devices={devices}
                    root={root}
                    areaId={areaId}
                    positions={{ data: positions.data, error: positions.error, reload: refresh }}
                    display={display}
                    update={(patch) => setDisplay((previous) => ({ ...previous, ...patch }))}
                    select={setSelected}
                    switchMap={(id) => locate(id, mode === "map" ? "positions" : "map")}
                    reportEdit={setPositionNotice}
                    open={open}
                    refresh={() => {
                      setSelected(current?.id ?? "");
                      list.reload();
                      unfiltered.reload();
                      stats.reload();
                    }}
                  />
                )}
              </TabsContent>
            ))}
            <TabsContent value="stats">
              {stats.data ? <AssetStats stats={stats.data} root={root} classes={classes} /> : <Pending {...stats} />}
            </TabsContent>
          </Tabs>
          {dialog && (
            <AssetDetails
              key={JSON.stringify([station.id, dialog.kind, dialog.id, dialog.kind === "device" && dialog.section])}
              selection={dialog}
              standalone={standalone}
              settings={settings}
              root={root}
              catalog={catalog}
              binding={(id) => setDialog({ kind: "binding", id })}
              refresh={refreshAssignments}
              open={open}
              close={close}
              locate={(device) => {
                if (!device.areaPath.includes(areaId)) choose(device.areaId);
                if (view === "parts" || !devices?.some((d) => d.id === device.id)) filter(emptyFilters);
                locate(device.id);
              }}
            />
          )}
        </div>
      )}
    </div>
  );
}
