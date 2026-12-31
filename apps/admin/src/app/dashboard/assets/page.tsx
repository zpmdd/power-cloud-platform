"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { ChartNoAxesCombined, Info, X } from "lucide-react";
import { flushSync } from "react-dom";
import { toast } from "sonner";

import { useBusinessView } from "@/app/dashboard/_components/workspace/business-view";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import { number, type Station } from "@/lib/power";

import type { ModelSetting } from "../_components/asset-model";
import { PageHeading } from "../_components/controls";
import { restoreButtonFocus } from "../_components/return-focus";
import { useScopeChangeNotice, useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import type { BusinessView } from "../_components/workspace/business";
import { WorkspaceDetails } from "../_components/workspace/workspace-tabs";
import { RowInfo } from "../organization/list-tools";
import { areaOutlines, validPositions } from "./area-frames";
import { AssetDetails, bindingTarget, type Selection, withBindingTrigger } from "./asset-details";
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
import {
  type DetailTarget,
  type DeviceTab,
  detailTabId,
  deviceReturnTargets,
  type LineSelection,
  rememberDeviceTab,
} from "./device-tabs";
import { focusLocatedDevice } from "./map-device-picker";
import { overviewOperationsHref, takeOverviewStation } from "./overview-station";
import { PlantDirectory, plantDirectory } from "./plant-directory";
import { LineArchive } from "./plant-line-archive";
import { PlantLineDetails } from "./plant-line-details";
import { PlantLinePanel } from "./plant-line-panel";
import { isLineNode } from "./plant-lines";
import { findPlantNode, memberPath, nodeDevices, type PlantNode } from "./plant-nodes";
import { matchesDestination, originalNodeKey, type ReleaseExpected } from "./plant-release";
import { PlantTable } from "./plant-table";
import { initialDisplay, PositionEditor, StationGrid, useAssetMap } from "./position-editor";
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

const directoryGrid = "grid min-w-0 grid-cols-1 items-start gap-4 @5xl/assets:grid-cols-[auto_minmax(0,1fr)]";

function stationList(rows: (Asset | null)[] | null, stationId: string): rows is Asset[] {
  return Array.isArray(rows) && rows.every((row) => row?.stationId === stationId && !!row.id);
}

// 切换工作台站点会重建 StationContent。只在这份授权清单内传递一次显式选站意图。
const pendingStation = new WeakMap<Station[], { business: BusinessView; id: string }>();

export default function AssetsPage() {
  const business = useBusinessView();
  return <Entry key={business} business={business} />;
}

function Entry({ business }: { business?: BusinessView }) {
  const { station, stations, update, changeNotice } = useStation();
  const title = business && directoryTitles[business];
  const [entered, setEntered] = useState(() => {
    const target = pendingStation.get(stations);
    return target?.id === station.id && target.business === business;
  });
  useLayoutEffect(() => {
    pendingStation.delete(stations);
  }, [stations]);
  useLayoutEffect(() => {
    if (business !== "operations") return;
    const { pathname, search, hash } = window.location;
    const href = pathname + search;
    if (takeOverviewStation(stations, station.id, href) && !changeNotice) setEntered(true);
    if (href === overviewOperationsHref) window.history.replaceState(null, "", pathname + hash);
  }, [business, station.id, stations, changeNotice]);
  function pick(id: string) {
    if (changeNotice || !business || !stations.some((item) => item.id === id)) return;
    if (id === station.id) return setEntered(true);
    pendingStation.set(stations, { business, id });
    update({ stationId: id });
  }
  if (title && !entered)
    return (
      <div className="@container/assets space-y-4">
        <PageHeading title={title} detail={null} />
        <div className={directoryGrid}>
          <PlantDirectory title={title} pick={pick} />
          <div className="panel min-h-48">
            <Empty>请选择电站</Empty>
          </div>
        </div>
      </div>
    );
  return <AssetsWorkspace business={business} pick={pick} />;
}

function AssetsWorkspace({ business, pick }: { business?: BusinessView; pick: (id: string) => void }) {
  const { role, station, stations, username } = useStation();
  const operations = business === "operations";
  const directoryTitle = business && directoryTitles[business];
  const base = stationPath(station.id, "assets");
  const [areaId, setAreaId] = useState(station.id);
  const [nodeKey, setNodeKey] = useState(station.id);
  const [assignmentSlot, setAssignmentSlot] = useState<HTMLDivElement | null>(null);
  const [release, setRelease] = useState<ReleaseExpected>();
  const [view, setView] = useState<string>(() => assetsViewFor(business));
  const [comparing, setComparing] = useState(business === "asset-statistics");
  const stationView = operations && isStationView(view);
  const recordSection = stationView && view !== "geography" && view !== "basics" ? view : null;
  const deviceView = business === "classifications" ? "classifications" : "devices";
  const [deviceTabs, setDeviceTabs] = useState<(DeviceTab & { target: DetailTarget })[]>([]);
  const [filters, setFilters] = useState(emptyFilters);
  const [selected, setSelected] = useState("");
  const [showNeighbors, setShowNeighbors] = useState(false);
  const [dialog, setDialog] = useState<Selection | LineSelection | undefined>(undefined);
  const standalone = operations && (dialog?.kind === "device" || dialog?.kind === "line");
  const activeTab = standalone && detailTabId(dialog);
  const opener = useRef<HTMLButtonElement | null>(null);
  const currentView = useRef<HTMLButtonElement>(null);
  const pendingLocation = useRef<{ id: string; view: "map" | "positions" } | null>(null);
  const memberHeading = useRef<HTMLHeadingElement>(null);
  const returnFocus = useRef<(HTMLButtonElement | null)[]>([]);
  const [modelRevision, setModelRevision] = useState(0);
  const [display, setDisplay] = useState(initialDisplay);
  const [hasCatalog, setHasCatalog] = useState(business === "classifications");
  const [positionNotice, setPositionNotice] = useState<string>();
  const bindingNotice =
    role === "operator" ? "请先完成或撤销分类绑定并关闭弹窗，再切换站点。" : "请先关闭分类绑定详情，再切换站点。";
  const bindingOpen = !!bindingTarget(dialog);
  const switchNotice = bindingOpen ? bindingNotice : positionNotice;
  useScopeChangeNotice(switchNotice, { navigation: Boolean(positionNotice) });

  // 仅正常关闭请求回焦，详情间跳转和主动定位不打断新目标。
  useEffect(() => {
    const targets = returnFocus.current;
    returnFocus.current = [];
    if (!dialog) {
      opener.current = null;
      // 原入口已聚焦或用户已移到别处时，restoreButtonFocus 会跳过后续目标。
      for (const button of targets) restoreButtonFocus(button);
    }
  }, [dialog]);

  // 关窗并切到目标页后只接续一次。清单晚到时不再移动用户的焦点。
  useEffect(() => {
    const target = pendingLocation.current;
    if (!target) return;
    pendingLocation.current = null;
    if (dialog || view !== target.view || selected !== target.id) return;
    const tab = currentView.current;
    const frame = requestAnimationFrame(() => focusLocatedDevice(tab, target.id));
    return () => cancelAnimationFrame(frame);
  }, [dialog, view, selected]);

  const areas = useResource<Area>(role, comparing ? null : `${base}/areas`);
  const wholeQuery = assetQuery(station.id, emptyFilters);
  const inventory = useResource<Asset[]>(role, directoryTitle && !comparing ? base + wholeQuery : null);
  const { nodes, notice, ledger } = plantDirectory(
    directoryTitle ? areas.data : undefined,
    inventory.data,
    inventory.error,
    operations,
  );
  const node = findPlantNode(nodes, nodeKey);
  const showMembers = business === "classifications" && !!ledger;
  const path = showMembers ? memberPath(node) : undefined;
  const lineView = operations && view === "line";
  const lineTabs = operations && (lineView || isLineNode(node));
  const types = useResource<AssetType[]>(role, comparing ? null : `${base}/types`);
  const settings = useResource<ModelSetting[]>(role, view === "models" && !comparing ? `${base}/model-settings` : null);
  const located = showNeighbors && view === "map";
  const query = assetQuery(areaId, view === "parts" || stationView || located ? emptyFilters : filters);
  const showDevices = !comparing && !lineView && view !== "stats" && view !== "basics" && !recordSection;
  const fromInventory = !!directoryTitle && showDevices && query === wholeQuery;
  const filteredList = useResource<Asset[]>(role, showDevices && !fromInventory ? base + query : null);
  const list = fromInventory ? inventory : filteredList;
  // Keep the saved area outline stable when a device filter hides some or all of its points.
  const areaQuery = assetQuery(areaId, emptyFilters);
  const showsMap = !comparing && (view === "positions" || view === "map" || view === "geography");
  const siteLayer = useAssetMap(showsMap && (operations || business === "positions") ? station.id : undefined);
  const unfiltered = useResource<Asset[]>(role, showsMap && query !== areaQuery ? base + areaQuery : null);
  const positions = query === areaQuery ? list : unfiltered;
  const stats = useResource<Stats>(role, !comparing && view === "stats" ? `${base}/stats${query}` : null);
  const devices = list.data && stationList(list.data, station.id) ? list.data : undefined;
  const tableRows = devices && nodeDevices(devices, node);
  const nodeMissing = directoryTitle && nodeKey !== station.id && !node;
  const destination = release?.stationId === station.id && originalNodeKey(release) === nodeKey ? release : undefined;
  const current = selected ? devices?.find((item) => item.id === selected) : devices?.[0];

  // Older station services have no classification endpoint. Keep the tree available across empty filters.
  const supportsClasses =
    devices?.some((item) => item.binding !== undefined) === true ||
    stats.data?.byModelClass !== undefined ||
    bindingOpen;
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
    if (!fromInventory) inventory.reload();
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
    if (!fromInventory) inventory.reload();
    list.reload();
    unfiltered.reload();
    stats.reload();
  }

  function filter(next: Filters) {
    if (!canLeavePosition()) return;
    setRelease(undefined);
    setShowNeighbors(false);
    setSelected("");
    setFilters(next);
  }

  function choose(id: string, key = id, members = false) {
    if (!canLeavePosition()) return;
    setRelease(undefined);
    setShowNeighbors(false);
    setSelected("");
    setAreaId(id);
    setNodeKey(key);
    if (directoryTitle) {
      if (key !== nodeKey || key === station.id) setFilters(emptyFilters);
      const line = operations && !members && isLineNode(findPlantNode(nodes, key));
      setView(line ? "line" : assetsViewFor(business, key === station.id));
    }
  }

  function viewMembers(item: PlantNode) {
    if (switchNotice) return toast.warning(switchNotice);
    // 先切回该原路径的完整清单，再将焦点交给表格上方的成员标题。
    flushSync(() => {
      choose(item.areaId, item.key);
      setFilters(emptyFilters);
    });
    memberHeading.current?.focus();
  }

  function openDetail(target: DetailTarget, section?: DeviceSection) {
    if (operations) {
      if (!canLeavePosition()) return;
      const button = dialog ? null : opener.current;
      setDeviceTabs((tabs) => rememberDeviceTab(tabs, { id: detailTabId(target), target, button }));
    }
    setDialog(target.kind === "device" ? { ...target, section } : target);
  }

  function open(id: string, section?: DeviceSection) {
    openDetail({ kind: "device", id }, section);
  }

  function close() {
    returnFocus.current = activeTab
      ? deviceReturnTargets(deviceTabs, activeTab, currentView.current)
      : [opener.current];
    setDialog(undefined);
  }

  function locate(id: string, target: "map" | "positions" = "positions") {
    if (!canLeavePosition()) return;
    pendingLocation.current = { id, view: target };
    setShowNeighbors(Boolean(directoryTitle && target === "map"));
    setDialog(undefined);
    setSelected(id);
    setDisplay((previous) => ({
      ...previous,
      markers: true,
      zoom: directoryTitle && target === "map" ? Math.max(200, previous.zoom) : previous.zoom,
    }));
    setView(target);
  }

  const root = areas.data;
  const tableArea = root && flattenAreas(root).find((item) => item.id === areaId);
  if (ledger && devices && view === deviceView && !fromInventory) {
    const versions = new Map(ledger.map((item) => [item.id, item.plantAssignment?.version]));
    if (devices.some((item) => !versions.has(item.id) || versions.get(item.id) !== item.plantAssignment?.version))
      return <Pending error="本站设备归属已变化，请刷新后核对。" reload={refresh} />;
  }
  const areaName = node?.name ?? (directoryTitle && root && areaId !== root.id ? tableArea?.name : undefined);
  const tabs = stationView
    ? stationViews
    : views.map(([key, label]) => {
        if (key === "devices" && lineTabs) return [key, "线路成员"];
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
    (list.data !== undefined && !devices) ||
    (directoryTitle &&
      root &&
      devices &&
      view === deviceView &&
      (!tableArea || !validPositions(root, tableArea, devices)))
  ) {
    return <Pending error="台账数据与当前站点不匹配" reload={refresh} />;
  }
  const ready = !!root && !!groups;
  // 只有工作台站根的默认地图可先画独立图层，节点、筛选和设备定位仍走原清单路径。
  const stationPlan =
    ((operations && view === "geography") || (business === "positions" && view === "positions")) &&
    nodeKey === station.id &&
    areaId === station.id &&
    fromInventory &&
    !selected &&
    !dialog &&
    !areas.error &&
    !types.error &&
    !list.error &&
    !catalog.error &&
    (root === undefined || groups === undefined || list.data === undefined);
  const capacity = view === "stats" || view === "basics" ? null : `装机 ${number(station.capacityMW)} MW`;
  const mapModes = stationPlan ? [] : (["map", "positions"] as const);
  return (
    <div className="@container/assets space-y-5">
      <PageHeading
        title="设备运维中心"
        detail={[capacity, role !== "operator" && "只读"].filter(Boolean).join(" · ")}
        reload={standalone ? undefined : refresh}
      >
        {directoryTitle && !standalone && node && showsMap && (
          <Button variant="outline" onClick={() => canLeavePosition() && setView(deviceView)}>
            返回节点清单
          </Button>
        )}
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
        <WorkspaceDetails active={activeTab} list={close}>
          <fieldset className="flex min-w-0 items-center gap-1">
            <legend className="sr-only">设备台账详情</legend>
            {deviceTabs.map(({ id, button, target }) => {
              const active = activeTab === id;
              const label = target.kind === "device" ? target.id : `送出线路 · ${target.line.lineName}`;
              return (
                <div key={id} className="bg-background flex h-8 shrink-0 items-center rounded-lg border pr-1">
                  <Button
                    size="sm"
                    variant={active ? "secondary" : "ghost"}
                    className="h-7 max-w-64"
                    title={`设备台账详情 · ${label}`}
                    aria-pressed={active}
                    onClick={() => {
                      if (active || !canLeavePosition()) return;
                      opener.current = button;
                      setDialog(target);
                    }}
                  >
                    <span className="truncate">设备台账详情 · {label}</span>
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`关闭设备台账详情 ${label}`}
                    onClick={() => {
                      if (active) close();
                      setDeviceTabs((tabs) => tabs.filter((tab) => tab.id !== id));
                    }}
                  >
                    <X />
                  </Button>
                </div>
              );
            })}
          </fieldset>
        </WorkspaceDetails>
      )}
      {!ready && !stationPlan && <Pending error={areas.error ?? types.error} reload={refresh} />}
      {catalog.error && <Pending error={`模型分类加载失败，${catalog.error}`} reload={catalog.reload} />}
      {missingClass && !stationView && view !== "parts" && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          当前筛选的模型分类无法核实。
          <Button size="sm" variant="outline" onClick={() => filter({ ...filters, modelClassId: "" })}>
            清除分类筛选
          </Button>
        </div>
      )}
      {(ready || stationPlan) && (
        <div className={directoryTitle ? directoryGrid : "grid items-start gap-4 @5xl:grid-cols-[13rem_minmax(0,1fr)]"}>
          <div className="min-w-0 space-y-4" hidden={standalone}>
            {directoryTitle ? (
              <PlantDirectory
                title={directoryTitle}
                nodes={ready ? nodes : undefined}
                selected={nodeKey}
                notice={ready ? notice : undefined}
                blocked={switchNotice}
                pick={(id) => (id === station.id ? choose(id) : pick(id))}
                choose={(item, members) => choose(item.areaId, item.key, members)}
                viewMembers={showMembers ? viewMembers : undefined}
                assignmentRef={
                  showMembers && role === "operator" && view === deviceView ? setAssignmentSlot : undefined
                }
              />
            ) : (
              root && <AreaTree root={root} selected={areaId} choose={choose} blocked={switchNotice} />
            )}
            {ready && (operations || business === "classifications") && (
              <LineArchive key={station.id} nodes={nodes} blocked={switchNotice} />
            )}
            {ready && !stationView && !lineView && view !== "parts" && classes.length > 0 && (
              <div
                className={
                  directoryTitle
                    ? "hidden [contain:inline-size] peer-data-[collapsed=true]:hidden @5xl/assets:block"
                    : "hidden @5xl:block"
                }
              >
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
            onValueChange={(next) => {
              if (!canLeavePosition()) return;
              setShowNeighbors(false);
              setView(next);
            }}
            className={standalone ? "hidden" : "panel @container gap-0 overflow-hidden"}
          >
            <div className="overflow-x-auto border-b px-3 pt-2 pb-1">
              <TabsList
                variant="line"
                aria-label={stationView ? "站内视图" : "设备台账视图"}
                className="@max-xl:w-full @max-xl:flex-wrap @max-xl:gap-y-3 @max-xl:group-data-horizontal/tabs:h-auto"
              >
                {lineTabs && (
                  <TabsTrigger ref={lineView ? currentView : undefined} value="line" className="@xl:px-3">
                    线路本体
                  </TabsTrigger>
                )}
                {tabs.map(([key, label]) => (
                  <TabsTrigger
                    key={key}
                    ref={key === view ? currentView : undefined}
                    value={key}
                    disabled={!ready && key !== view}
                    className="@xl:px-3"
                  >
                    {label}
                  </TabsTrigger>
                ))}
              </TabsList>
            </div>
            {areaName && (view === deviceView || lineView) && (
              <div className="flex items-center gap-1 px-4 pt-3">
                <h2 className="panel-title min-w-0 wrap-anywhere">{areaName}</h2>
                {node?.note && view === deviceView && (
                  <RowInfo label="设备归属范围" icon={<Info aria-hidden />}>
                    {node.note}
                  </RowInfo>
                )}
              </div>
            )}
            {lineView && (
              <TabsContent value="line">
                {node && ledger ? (
                  <PlantLinePanel
                    key={node.key}
                    node={node}
                    reportEdit={setPositionNotice}
                    refresh={inventory.reload}
                    choose={(key, members) => choose(station.id, key, members)}
                    viewOutgoing={(line) => openDetail({ kind: "line", line })}
                  />
                ) : (
                  <Pending
                    error={inventory.data ? "未能核对当前线路归属，请刷新或重选节点。" : inventory.error}
                    reload={refresh}
                  />
                )}
              </TabsContent>
            )}
            {node?.members && !lineView && view !== deviceView && (
              <p className="text-muted-foreground px-4 py-2 text-(length:--work-note)">
                按站内区域显示，不限当前分组。
              </p>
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
            {located && (
              <p className="text-muted-foreground px-4 py-2 text-(length:--work-note)">
                {operations && fromInventory ? "定位范围 · 全站已标注设备" : "定位范围 · 同区域已标注设备"}
              </p>
            )}
            {business === "classifications" && view === deviceView && ledger && node?.preset?.kind === "outgoing" && (
              <>
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-2">
                  <h3 className="panel-title">线路本体</h3>
                  <span className="text-muted-foreground text-sm">只读</span>
                </div>
                <PlantLinePanel key={node.key} node={node} refresh={inventory.reload} readOnly />
                <h3 className="panel-title border-t px-4 pt-3">线路成员</h3>
              </>
            )}
            {ready && !stationView && !lineView && !located && view !== "parts" && (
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
              {path && node && (
                <h3 ref={memberHeading} tabIndex={-1} className="mx-4 my-2 text-sm wrap-anywhere">
                  厂站原路径 · {path}
                  <span className="text-muted-foreground block text-sm">
                    当前成员 {node.members?.length} 台
                    {node.children.length > 0 && `（含 ${node.children.length} 个方阵）`}
                    {!fromInventory && tableRows && ` · 筛选结果 ${tableRows.length} 台`}
                  </span>
                </h3>
              )}
              {destination && (
                <p role="status" className="bg-muted mx-4 my-2 rounded-md p-3 text-sm wrap-anywhere">
                  {destination.deviceName} · {destination.deviceId} · 原分区 {destination.areaName}（
                  {destination.areaId}）{node && node.name !== destination.areaName && ` · 目录「${node.name}」`} · 归属
                  V{destination.beforeVersion + 1} ·{" "}
                  {node &&
                  ledger?.some((row) => matchesDestination(row, destination)) &&
                  tableRows?.some((row) => matchesDestination(row, destination))
                    ? "已解除厂站归属。"
                    : "解除去向尚未核清。若目录未更新，请刷新清单核对，勿重复提交。"}
                </p>
              )}
              {nodeMissing && <Empty>{inventory.data ? "原节点不在本站目录，请重新选取。" : notice}</Empty>}
              {!nodeMissing && !tableRows && <Pending {...list} />}
              {!nodeMissing && tableRows && (
                <>
                  {operations || business === "classifications" || business === "positions" ? (
                    <PlantTable
                      key={JSON.stringify([nodeKey, query])}
                      devices={tableRows}
                      classes={classes}
                      classification={business === "classifications"}
                      operations={operations}
                      ledger={ledger}
                      node={node}
                      assignmentSlot={assignmentSlot}
                      assigned={(key) => {
                        setRelease(undefined);
                        setAreaId(station.id);
                        setNodeKey(key);
                        setFilters(emptyFilters);
                        setSelected("");
                        refreshAssignments();
                      }}
                      released={(expected) => {
                        setRelease(expected);
                        setAreaId(expected.areaId);
                        setNodeKey(originalNodeKey(expected));
                        setSelected("");
                        areas.reload();
                        refreshAssignments();
                      }}
                      open={open}
                      locate={locate}
                      binding={(id) => setDialog({ kind: "binding", id })}
                      reportEdit={setPositionNotice}
                      refresh={refreshAssignments}
                    />
                  ) : (
                    <DeviceTable
                      devices={tableRows}
                      open={open}
                      locate={locate}
                      onMap={(id) => locate(id, "map")}
                      classes={classes}
                      binding={(id) => setDialog({ kind: "binding", id })}
                    />
                  )}
                  <div className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 border-t px-4 py-2.5 text-(length:--work-note) tabular-nums">
                    <span>共 {tableRows.length} 台设备</span>
                    <span>告警 {tableRows.filter((item) => item.status === "warning").length} 台</span>
                    <span>未标注 {tableRows.filter((item) => !item.marked).length} 台</span>
                  </div>
                </>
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
            {stationPlan && (
              <TabsContent value={view} className="space-y-3 p-4">
                <p role="status" className="text-muted-foreground text-sm">
                  正在读取本站资料，设备点位核对完成后显示。
                </p>
                <StationGrid
                  key={station.id}
                  stationId={station.id}
                  siteLayer={siteLayer}
                  mode={view === "geography" ? "map" : "positions"}
                  outlines={root && areaOutlines(root)}
                  display={display}
                  update={(patch) => setDisplay((previous) => ({ ...previous, ...patch }))}
                />
              </TabsContent>
            )}
            {mapModes.map((mode) => (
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
                {devices && root && (
                  <PositionEditor
                    illustrated={Boolean(directoryTitle)}
                    siteLayer={siteLayer}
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
                      if (!fromInventory) inventory.reload();
                      list.reload();
                      unfiltered.reload();
                      stats.reload();
                    }}
                  />
                )}
              </TabsContent>
            ))}
            <TabsContent value="stats">
              {root && stats.data ? (
                <AssetStats stats={stats.data} root={root} classes={classes} />
              ) : (
                <Pending {...stats} />
              )}
            </TabsContent>
          </Tabs>
          {root && dialog?.kind === "line" && (
            <PlantLineDetails key={detailTabId(dialog)} line={dialog.line} nodes={ledger ? nodes : []} />
          )}
          {root && dialog && dialog.kind !== "line" && (
            <AssetDetails
              key={JSON.stringify([station.id, dialog.kind, dialog.id, dialog.kind === "device" && dialog.section])}
              selection={dialog}
              standalone={standalone}
              settings={settings}
              root={root}
              catalog={catalog}
              binding={(trigger) => setDialog(withBindingTrigger(dialog, trigger))}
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
