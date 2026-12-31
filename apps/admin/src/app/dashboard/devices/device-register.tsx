"use client";

import { type ReactNode, Suspense, useEffect, useRef, useState } from "react";

import { useSearchParams } from "next/navigation";

import { cn } from "cn";
import { ChevronDown, Copy, Cpu, Factory, FileText, Info, PencilLine, Plus } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  restoreDialogFocus,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import type { Device, DeviceDetail } from "@/lib/power";

import { FileButton, PageHeading } from "../_components/controls";
import { useStation } from "../_components/scope";
import { ScreenLink } from "../_components/screen-link";
import { Empty, Pending } from "../_components/state";
import { businessHref } from "../_components/workspace/business";
import { useBusinessView } from "../_components/workspace/business-view";
import { WorkspaceLink } from "../_components/workspace/workspace";
import { ComponentImport } from "../assets/component-import";
import { FilterField } from "../assets/filter-field";
import { RowAction, RowMore } from "../assets/row-actions";
import { focusDirectoryTitle } from "../organization/directory-actions";
import { RowInfo } from "../organization/list-tools";
import { RegisterBatches } from "./register-batches";
import { RegisterDetails, RegisterEdit, type RegisterRow } from "./register-details";
import { RegisterDraft } from "./register-draft";
import { ImpactButton, impactTarget } from "./register-impact";
import { RegisterActions } from "./register-import";
import { RegisterTools, useRegisterRows } from "./register-list";
import { type Draft, type ManualRow, runStates, validManualList } from "./register-manual";
import { ManualDetails, RetiredManuals } from "./register-manual-details";
import { RegisterMoreActions } from "./register-more";
import { capacityText, validOperating } from "./register-operating";
import { RetireButton, RetireManual } from "./register-retirement";
import {
  type CatalogEntry,
  consumeDeviceId,
  copySource,
  type DeviceRow,
  defaults,
  filterDevices,
  type ListedDevice,
  type Rating,
  registrationFor,
  withCatalog,
} from "./register-rows";

function DeviceLink({ path, open }: { path: string; open: (id: string) => void }) {
  const search = useSearchParams();
  useEffect(() => {
    if (!search.has("deviceId")) return;
    const url = new URL(window.location.href);
    if (url.pathname !== path || url.searchParams.toString() !== search.toString()) return;
    const target = consumeDeviceId(url.searchParams);
    if (target === undefined) return;
    window.history.replaceState(null, "", url);
    open(target);
  }, [search, path, open]);
  return null;
}

function DeviceStatus({ status }: Pick<Device, "status">) {
  const warning = status === "warning";
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 text-xs font-medium",
        warning ? "text-amber-800 dark:text-amber-300" : "text-(--series-secondary)",
      )}
    >
      <span className="size-1.5 rounded-full bg-current" />
      {warning ? "告警" : "正常"}
    </span>
  );
}

function DevicePanel({ selected, children }: { selected: DeviceRow; children: (detail: DeviceDetail) => ReactNode }) {
  const { role, station, month } = useStation();
  const inDialog = useBusinessView() === "devices";
  const { id, model, manufacturer } = selected;
  const details = useResource<DeviceDetail>(role, stationPath(station.id, `devices/${encodeURIComponent(id)}`));
  const device = details.data;
  if (!device)
    return (
      <div className="panel">
        <Pending {...details} />
      </div>
    );
  if (device.stationId !== station.id || device.id !== id) {
    return <Pending error="设备与当前站点不匹配" reload={details.reload} />;
  }
  return (
    <section className={inDialog ? "min-w-0" : "panel"} aria-label="设备详情">
      <div className={cn("space-y-4 border-b", inDialog ? "pb-4" : "p-4 @xl:p-5")}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          {inDialog ? (
            <span className="flex items-center gap-2">
              告警状态 <DeviceStatus status={device.status} />
            </span>
          ) : (
            <h2 className="panel-title">设备详情</h2>
          )}
          <ScreenLink role={role} site={station} month={month} device={device} />
        </div>
        {!inDialog && (
          <div className="flex flex-wrap items-center gap-3">
            <span className="grid size-11 place-items-center rounded-xl bg-blue-500/10 text-(--series-primary)">
              <Cpu className="size-6" />
            </span>
            <div className="min-w-0">
              <h3 className="text-sm font-semibold wrap-anywhere">{device.name}</h3>
              <DeviceStatus status={device.status} />
            </div>
          </div>
        )}
        <dl className="space-y-2 text-sm">
          {[
            ...(inDialog
              ? []
              : [
                  ["设备编号", device.id],
                  ["所属站点", station.name],
                ]),
            ...(inDialog && device.name !== selected.name ? [["设备名称", device.name]] : []),
            ["设备间隔编码", selected.bayCode || "未提供"],
            ["设备类型", device.type],
            ["额定容量/数量", capacityText(selected) || "未提供"],
            ["运行状态（台账）", selected.runState],
            ["型号", device.model || model || "未记录"],
            ["厂家", manufacturer || "暂无资料"],
          ].map(([term, value]) => (
            <div key={term} className="flex justify-between gap-3">
              <dt className="text-muted-foreground shrink-0">{term}</dt>
              <dd className="text-right font-medium [overflow-wrap:anywhere]">{value}</dd>
            </div>
          ))}
        </dl>
      </div>
      {children(device)}
      <div className={cn("space-y-3", inDialog ? "pt-4" : "p-4 @xl:p-5")}>
        <h3 className="text-sm font-medium">设备附件</h3>
        {device.attachmentId ? (
          <>
            <div className="flex items-center gap-2 wrap-anywhere text-(length:--work-body)">
              <FileText className="text-muted-foreground size-4 shrink-0" />
              {device.attachmentId}.txt
            </div>
            <FileButton
              attachment
              path={stationPath(station.id, `attachments/${encodeURIComponent(device.attachmentId)}`)}
              filename={`${device.attachmentId}.txt`}
            />
          </>
        ) : (
          <p className="text-muted-foreground text-sm">暂无附件</p>
        )}
      </div>
    </section>
  );
}

export function DeviceTypeFilter({
  devices,
  value,
  onChange,
}: {
  devices: Pick<Device, "type">[];
  value: string;
  onChange: (type: string) => void;
}) {
  // 重读清单后当前筛选值可能暂时没有对应选项，框内文字直接取输入值。
  const all = "全部类型";
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger aria-label="设备类型">
        <SelectValue>{value === defaults.type ? all : value}</SelectValue>
      </SelectTrigger>
      <SelectContent position="popper">
        <SelectItem value={defaults.type}>{all}</SelectItem>
        {Array.from(new Set(devices.map((device) => device.type))).map((kind) => (
          <SelectItem key={kind} value={kind}>
            {kind}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function RegisterCodes({
  bayCode,
  registration,
}: {
  bayCode?: string;
  registration?: Pick<RegisterRow, "assetCode">;
}) {
  return (
    <dl className="wrap-anywhere">
      <dt className="sr-only">设备间隔编码</dt>
      <dd>{bayCode?.length ? bayCode : "—"}</dd>
      {registration && (
        <>
          <dt className="sr-only">资产编号</dt>
          <dd className="text-muted-foreground text-xs">{registration.assetCode || "—"}</dd>
        </>
      )}
    </dl>
  );
}

export function DeviceRegister({ onChoose }: { onChoose?: () => void }) {
  const { station, role, changeNotice } = useStation();
  const list = useResource<ListedDevice[]>(role, stationPath(station.id, "devices"));
  const catalog = useResource<CatalogEntry[]>(role, stationPath(station.id, "assets"));
  const register = useResource<RegisterRow[]>(role, stationPath(station.id, "assets/register"));
  const manual = useResource<ManualRow[]>(role, stationPath(station.id, "assets/register/manual"));
  const ratings = useResource<Rating[]>(role, stationPath(station.id, "assets/register/ratings"));
  const work = useBusinessView() === "devices";
  const writable = role === "operator";
  const [id, setId] = useState("");
  const [linkedId, setLinkedId] = useState<string | undefined>(undefined);
  const [more, setMore] = useState<"actions" | "batches" | "detail">();
  const moreTrigger = useRef<HTMLButtonElement>(null);
  const [draft, setDraft] = useState<Draft>();
  const [editing, setEditing] = useState<RegisterRow>();
  const [retiring, setRetiring] = useState<ManualRow>();
  const filterVisibility = useState(true);
  const [filters, setFilters] = useState(defaults);
  const [applied, setApplied] = useState(defaults);
  const source = list.data ?? [];
  const invalid =
    source.some((device) => !device.id || (device.stationId && device.stationId !== station.id)) ||
    new Set(source.map((device) => device.id)).size !== source.length;
  const records = new Map(register.data?.map((row) => [row.id, row]));
  const matched =
    register.data?.every((row) => row.stationId === station.id && validOperating(row.operating)) &&
    records.size === register.data.length &&
    source.length === records.size &&
    source.every((device) => records.has(device.id));
  const registrations = matched ? records : undefined;
  const connected = withCatalog(station.id, invalid ? [] : source, catalog.data, ratings.data, registrations);
  const registerActionsDisabled = !matched || !connected.length;
  const manualReady =
    validManualList(manual.data, station.id) &&
    new Set([...connected, ...manual.data].map((row) => row.id)).size === connected.length + manual.data.length;
  const manualRows = manualReady ? (manual.data ?? []) : [];
  const loadingManual = manual.data === undefined && !manual.error;
  const devices = [...manualRows, ...connected];
  const missingManufacturers = connected.filter((device) => !device.manufacturer).length;
  const loadingCatalog = catalog.data === undefined && !catalog.error;
  const warnings = connected.filter((device) => device.status === "warning").length;
  const locating = linkedId !== undefined;
  const filtered = filterDevices(devices, applied, registrations, linkedId);
  const table = useRegisterRows(filtered);
  if (invalid) return <Pending error="设备编号缺失、重复或与当前站点不匹配" reload={list.reload} />;
  const selected = table.visible.find((device) => device.id === (linkedId ?? id));
  const waiting =
    !locating &&
    !register.data &&
    !register.error &&
    ((applied.runState !== "all" && applied.source !== "manual") || Boolean(!selected && id && applied.query.trim()));
  const current = selected ?? (work || waiting || locating ? undefined : table.visible[0]);
  const record = current && matched ? records.get(current.id) : undefined;
  const one = table.one;
  const checked = one && registrationFor(one, registrations);
  const pending =
    filters.query !== applied.query ||
    filters.type !== applied.type ||
    filters.status !== applied.status ||
    filters.source !== applied.source ||
    filters.runState !== applied.runState;
  const impactBlocked = pending || !!draft || !!editing || !!retiring || !!changeNotice;
  const retirementBlocked = !manualReady || impactBlocked;
  function focusMore(event: Event) {
    const trigger = moreTrigger.current;
    if (trigger?.ownerDocument.querySelector('[role="dialog"][data-state="open"]')) return;
    restoreDialogFocus(trigger, event);
  }
  function locate(target: string) {
    if (draft || editing || retiring || changeNotice) {
      toast.info("请先完成当前操作，再打开设备链接。");
      return;
    }
    table.clear();
    if (work) setId("");
    setLinkedId(target);
  }
  function selectDevice(next: string) {
    onChoose?.();
    if (next === linkedId) return;
    setLinkedId(undefined);
    setId(next);
  }
  function search(next: typeof defaults) {
    onChoose?.();
    table.reset();
    setLinkedId(undefined);
    setApplied(next);
    if (work || next === defaults) setId("");
  }
  function change(next: typeof defaults) {
    setFilters(next);
    if (!work) search(next);
  }
  function refresh() {
    table.clear();
    list.reload();
    catalog.reload();
    register.reload();
    ratings.reload();
    manual.reload();
  }
  function edit(row: RegisterRow | ManualRow) {
    selectDevice(work ? "" : row.id);
    if ("source" in row) setDraft({ edit: row });
    else setEditing(row);
  }
  function copy(row: DeviceRow | ManualRow) {
    if (writable && !pending) setDraft({ copy: copySource(row, registrations) });
  }
  function saved(row: ManualRow) {
    manual.replace([row, ...manualRows.filter((item) => item.id !== row.id)]);
    setDraft(undefined);
    table.reset();
    const reset = !filterDevices([row], applied).length;
    if (reset) {
      setApplied(defaults);
      if (!pending) setFilters(defaults);
    }
    selectDevice(row.id);
    toast.success(`手工台账 ${row.assetCode} 已保存并回读 V${row.version}${reset ? "，已重置筛选" : ""}`);
  }
  const panel =
    current?.source === "manual" ? (
      <ManualDetails
        key={`${current.id}-${current.version}`}
        row={current}
        edit={() => {
          selectDevice(current.id);
          setDraft({ edit: current });
        }}
        inDialog={work}
        reload={manual.reload}
      />
    ) : (
      current && (
        <DevicePanel key={current.id} selected={current}>
          {(detail) => (
            <>
              {record && (
                <RegisterDetails
                  key={record.version}
                  row={record}
                  device={{
                    id: detail.id,
                    type: detail.type,
                    model: detail.model,
                    manufacturer:
                      current.matched && detail.type === current.type && detail.model === current.model
                        ? current.manufacturer
                        : "",
                  }}
                  select={selectDevice}
                  edit={() => setEditing(record)}
                  reload={register.reload}
                />
              )}
              {!register.data && !register.error && <Pending {...register} />}
            </>
          )}
        </DevicePanel>
      )
    );

  return (
    <div className="space-y-3">
      <Suspense fallback={null}>
        <DeviceLink path={work ? businessHref("devices") : "/dashboard/devices"} open={locate} />
      </Suspense>
      <PageHeading
        title="设备台账"
        detail={
          <span aria-live="polite" className="flex flex-wrap gap-x-3 tabular-nums">
            {list.data && (
              <span>
                已接入 {connected.length} 台 · 告警 {warnings} 台
              </span>
            )}
            {manualReady && <span>手工台账 {manualRows.length} 条</span>}
            {list.data && filtered.length !== devices.length && (
              <span>
                匹配 {filtered.length} / {devices.length} 条
              </span>
            )}
            {!writable && <span>只读</span>}
          </span>
        }
        reload={list.data ? undefined : refresh}
      >
        <RowInfo label="登记与导入范围" icon={<Info />}>
          <div className="mt-2 space-y-2 leading-relaxed">
            <p>运行状态取登记值，容量未登记时取型号容量。型号确认见修订记录。</p>
            <p>新增、复制均为本站手工台账，不接入采集或告警。仅在册手工档案可单台退役，已接入设备只可查退役影响。</p>
            <p>样表含本站全部已接入设备的七项导入字段，不含容量、数量和运行状态。部件按单台已接入设备导入。</p>
            <p>设备附件仅含站点编号、设备名称和型号。</p>
          </div>
        </RowInfo>
        <Button variant="outline" asChild>
          <WorkspaceLink href="/dashboard/stations">
            <Factory />
            站点档案
          </WorkspaceLink>
        </Button>
        <RegisterActions disabled={registerActionsDisabled} reload={register.reload} />
      </PageHeading>
      {!list.data && <Pending {...list} />}
      {manual.errorStatus === 404 ? (
        <p role="status" className="text-muted-foreground text-sm">
          当前服务未提供手工台账，仍可查看已接入设备及原登记记录。
        </p>
      ) : (
        (manual.error ?? (manual.data !== undefined && !manualReady)) && (
          <Pending
            error={manual.error ? `手工台账暂不可用（${manual.error}）` : "手工台账与本站清单不匹配"}
            reload={manual.reload}
          />
        )
      )}
      {connected.length > 0 && catalog.error && (
        <Pending error={`厂家资料暂不可用（${catalog.error}），仍可查询基础设备。`} reload={catalog.reload} />
      )}
      {!loadingCatalog && !catalog.error && missingManufacturers > 0 && (
        <p role="status" className="text-muted-foreground text-sm">
          有 {missingManufacturers} 台设备缺少可核对的厂家资料，仍可按其他字段查询。
        </p>
      )}
      {list.data && (register.error ?? (register.data && !matched)) && (
        <Pending
          error={
            register.error
              ? `台账资料暂不可用（${register.error}），仍可查看设备详情和附件。`
              : "台账与本站设备清单不匹配"
          }
          reload={register.reload}
        />
      )}
      {list.data && (
        <div
          className={cn("grid min-w-0 items-start gap-4", !work && "@4xl:grid-cols-[minmax(0,1fr)_minmax(17rem,30%)]")}
        >
          <section className="panel @container min-w-0 overflow-hidden" aria-label="设备清单">
            <RegisterTools
              label="设备台账"
              filterVisibility={filterVisibility}
              gridClassName="grid min-w-0 grid-cols-1 items-center gap-[12px] @[488px]:grid-cols-2 @[730px]:grid-cols-3 @[916px]:grid-cols-4 @[488px]:[&>div:first-child]:col-span-2"
              selected={table.selected}
              pending={pending}
              search={() => search(filters)}
              reset={() => {
                setFilters(defaults);
                search(defaults);
              }}
              refresh={refresh}
              actions={
                <>
                  {writable && (
                    <fieldset aria-label="台账维护" className="flex min-w-0 flex-wrap items-center gap-[6px]">
                      <Button size="sm" aria-haspopup="dialog" onClick={() => setDraft({})}>
                        <Plus />
                        新增
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        aria-haspopup="dialog"
                        disabled={!checked || pending}
                        onClick={() => checked && edit(checked)}
                      >
                        <PencilLine />
                        修改
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        aria-haspopup="dialog"
                        disabled={!one || pending}
                        onClick={() => one && copy(one)}
                      >
                        <Copy />
                        复制
                      </Button>
                      <ComponentImport
                        deviceId={one?.source === "connected" ? one.id : undefined}
                        disabled={!checked || pending}
                      />
                    </fieldset>
                  )}
                  <fieldset aria-label="退役与留档" className="flex min-w-0 flex-wrap items-center gap-[6px]">
                    {writable && one?.source !== "connected" && (
                      <RetireButton one={one} blocked={retirementBlocked} review={setRetiring} />
                    )}
                    <ImpactButton target={impactBlocked ? undefined : impactTarget(station.id, one, checked)} />
                    <RetiredManuals />
                  </fieldset>
                  <Popover open={more === "actions"} onOpenChange={(open) => setMore(open ? "actions" : undefined)}>
                    <PopoverTrigger asChild>
                      <Button ref={moreTrigger} size="sm" variant="outline">
                        更多
                        <ChevronDown />
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent
                      align="start"
                      aria-label="更多台账操作"
                      onCloseAutoFocus={(event) => {
                        if (more === "batches" || (work && current)) event.preventDefault();
                      }}
                    >
                      <RegisterMoreActions
                        dialog={work}
                        one={one}
                        count={table.selected.length}
                        pending={pending}
                        view={(id) => {
                          setMore(work ? "detail" : undefined);
                          selectDevice(id);
                        }}
                        history={registerActionsDisabled ? undefined : () => setMore("batches")}
                      />
                    </PopoverContent>
                  </Popover>
                </>
              }
            >
              <FilterField label="档案来源">
                <Select
                  value={filters.source}
                  onValueChange={(value) =>
                    change({
                      ...filters,
                      source: value,
                      status: value === "manual" ? "all" : filters.status,
                    })
                  }
                >
                  <SelectTrigger aria-label="档案来源">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent position="popper">
                    <SelectItem value="all">全部来源</SelectItem>
                    <SelectItem value="connected">已接入设备</SelectItem>
                    <SelectItem value="manual">手工台账</SelectItem>
                  </SelectContent>
                </Select>
              </FilterField>
              <FilterField label="设备类型">
                <DeviceTypeFilter
                  devices={devices}
                  value={filters.type}
                  onChange={(type) => change({ ...filters, type })}
                />
              </FilterField>
              <FilterField label="关键字" htmlFor="register-query">
                <Input
                  id="register-query"
                  type="search"
                  placeholder="名称或编号"
                  title="名称、编号、类型、型号、厂家、间隔编码、资产编号或运维单位"
                  aria-label="搜索设备"
                  value={filters.query}
                  onChange={(event) => change({ ...filters, query: event.target.value })}
                />
              </FilterField>
              <FilterField label="运行状态">
                <Select value={filters.runState} onValueChange={(runState) => change({ ...filters, runState })}>
                  <SelectTrigger aria-label="台账运行状态">
                    <SelectValue>{filters.runState === "all" ? "全部" : undefined}</SelectValue>
                  </SelectTrigger>
                  <SelectContent position="popper">
                    <SelectItem value="all">全部运行状态</SelectItem>
                    {runStates.map((state) => (
                      <SelectItem key={state} value={state}>
                        {state}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </FilterField>
              <FilterField label="告警状态">
                <Select
                  value={filters.status}
                  disabled={filters.source === "manual"}
                  onValueChange={(status) => change({ ...filters, status })}
                >
                  <SelectTrigger aria-label="告警状态">
                    <SelectValue>{filters.status === "all" ? "全部" : undefined}</SelectValue>
                  </SelectTrigger>
                  <SelectContent position="popper">
                    <SelectItem value="all">全部告警状态</SelectItem>
                    <SelectItem value="normal">正常</SelectItem>
                    <SelectItem value="warning">告警</SelectItem>
                  </SelectContent>
                </Select>
              </FilterField>
            </RegisterTools>
            {locating && (
              <div className="flex flex-wrap items-center gap-2 px-4 pb-3 text-sm">
                <span role="status" className="wrap-anywhere">
                  {selected
                    ? `按编号定位 · ${selected.id}，暂不应用其他筛选。`
                    : "本站可见设备中没有与链接匹配的设备。"}
                </span>
                <Button size="sm" variant="outline" onClick={() => setLinkedId(undefined)}>
                  解除定位
                </Button>
              </div>
            )}
            {(loadingManual || (loadingCatalog && connected.length > 0) || ratings.error) && (
              <div
                role="status"
                className="text-muted-foreground flex flex-wrap gap-x-3 px-4 pb-3 text-(length:--work-body)"
              >
                {loadingManual && <span>正在加载手工台账…</span>}
                {loadingCatalog && connected.length > 0 && <span>正在加载厂家资料…</span>}
                {ratings.error && <span>型号容量暂不可用</span>}
              </div>
            )}
            <div className={cn("overflow-auto", !work && "max-h-60 @4xl:max-h-none")}>
              <table
                aria-label="设备台账"
                className="data-table min-w-[936px] table-fixed [&_td]:px-[5px] [&_th]:px-[5px] [&_th>span]:block [&_th>span]:font-normal"
              >
                <thead>
                  <tr>
                    <th className="w-[36px] text-center">{table.all}</th>
                    <th>电站名称</th>
                    <th className="w-[12.5%]">
                      设备间隔编码<span>资产编号</span>
                    </th>
                    <th className="w-[12.5%]">
                      设备名称<span>设备编号</span>
                    </th>
                    <th className="w-[8%]">
                      设备类型<span>档案来源</span>
                    </th>
                    <th>
                      设备型号<span>厂家</span>
                    </th>
                    <th className="w-[8.5%] text-right">额定容量/数量</th>
                    <th className="w-[76px]">运行状态</th>
                    <th className="w-[76px]">告警状态</th>
                    <th className={writable ? "w-[176px] text-right" : "w-[132px] text-right"}>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {table.visible.map((row) => {
                    const registered = registrationFor(row, registrations);
                    return (
                      <tr key={row.id} aria-selected={current?.id === row.id || table.selected.includes(row)}>
                        <td className="text-center">{table.check(row)}</td>
                        <td>{station.name}</td>
                        <td>
                          <RegisterCodes bayCode={row.bayCode} registration={registered} />
                        </td>
                        <td>
                          <button
                            type="button"
                            className="max-w-full text-left font-medium wrap-anywhere hover:underline aria-pressed:text-(--series-primary)"
                            aria-pressed={current?.id === row.id}
                            aria-haspopup={work ? "dialog" : undefined}
                            onClick={() => selectDevice(row.id)}
                          >
                            {row.name}
                          </button>
                          <div className="text-muted-foreground text-(length:--work-note)">
                            <span className="sr-only">设备编号</span>
                            {row.id}
                          </div>
                        </td>
                        <td>
                          {row.type}
                          {row.source === "manual" ? (
                            <div className="text-(--series-primary) text-(length:--work-note)">手工台账</div>
                          ) : (
                            <div className="text-muted-foreground text-(length:--work-note)">已接入</div>
                          )}
                        </td>
                        <td>
                          {row.model || "—"}
                          <div className="text-muted-foreground text-xs">{row.manufacturer}</div>
                        </td>
                        <td className="text-right">{capacityText(row) || "—"}</td>
                        <td className="text-muted-foreground">{row.runState}</td>
                        <td>{row.source === "manual" ? "不适用" : <DeviceStatus status={row.status} />}</td>
                        <td className="text-right">
                          <RowAction
                            dialog={work}
                            label={`查看详情 ${row.name} · ${row.id}`}
                            title="查看"
                            choose={() => selectDevice(row.id)}
                          >
                            查看
                          </RowAction>
                          {row.source === "connected" && (
                            <ImpactButton
                              inline
                              target={impactBlocked ? undefined : impactTarget(station.id, row, registered)}
                            />
                          )}
                          {writable && (
                            <RowMore label={`${row.name} · ${row.id}`}>
                              <RowAction
                                dialog
                                label={`修改 ${row.name} · ${row.id}`}
                                title={registered ? "修改台账资料" : "台账登记资料暂不可用"}
                                disabled={!registered}
                                choose={() => registered && edit(registered)}
                              >
                                修改
                              </RowAction>
                              <RowAction
                                dialog
                                disabled={pending}
                                title={pending ? "请先搜索或重置条件" : "复制为手工台账，仅预填草稿，需填写新编号"}
                                label={`复制为手工台账 ${row.name} · ${row.id}，仅预填草稿`}
                                choose={() => copy(row)}
                              >
                                复制为手工台账
                              </RowAction>
                              <RetireButton row={row} blocked={retirementBlocked} review={setRetiring} />
                            </RowMore>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {!locating && !devices.length && !loadingManual && (
              <Empty>{manualReady ? "本站暂无设备" : "本站暂无已接入设备"}</Empty>
            )}
            {!!devices.length &&
              !locating &&
              !filtered.length &&
              !loadingManual &&
              !waiting &&
              !(applied.query && loadingCatalog) && <Empty>没有符合条件的设备</Empty>}
            {table.pager}
          </section>
          {waiting && <Pending {...register} />}
          {work
            ? current && (
                <Dialog
                  open
                  onOpenChange={(open) => {
                    if (!open) {
                      setMore(undefined);
                      setId("");
                      setLinkedId(undefined);
                    }
                  }}
                >
                  <DialogContent
                    className="max-h-[90dvh] overflow-y-auto sm:max-w-xl"
                    onOpenAutoFocus={focusDirectoryTitle}
                    onCloseAutoFocus={more === "detail" ? focusMore : undefined}
                  >
                    <DialogHeader>
                      <DialogTitle tabIndex={-1}>
                        {locating && "设备台账详情 · "}
                        {current.name}
                      </DialogTitle>
                      <DialogDescription>
                        {station.name} · {current.source === "manual" ? "登记 ID" : "设备编号"} {current.id}
                      </DialogDescription>
                    </DialogHeader>
                    {panel}
                    <DialogFooter showCloseButton />
                  </DialogContent>
                </Dialog>
              )
            : panel}
        </div>
      )}
      {more === "batches" && <RegisterBatches close={() => setMore(undefined)} onCloseAutoFocus={focusMore} />}
      {writable && retiring && (
        <RetireManual
          row={retiring}
          close={() => setRetiring(undefined)}
          refresh={() => {
            setRetiring(undefined);
            table.clear();
            manual.reload();
          }}
          saved={(receipt, active) => {
            setRetiring(undefined);
            table.clear();
            if (id === receipt.id) setId("");
            manual.replace(active);
            toast.success(
              `手工档案 ${receipt.assetCode} 已退役留档并核对 V${receipt.version}，可在“已退役手工档案”中查询。`,
            );
          }}
        />
      )}
      {writable && editing && (
        <RegisterEdit row={editing} close={() => setEditing(undefined)} reload={register.reload} />
      )}
      {writable && draft && (
        <RegisterDraft
          draft={draft}
          close={() => setDraft(undefined)}
          saved={saved}
          reload={manual.reload}
          available={manualReady}
          loading={loadingManual}
        />
      )}
    </div>
  );
}
