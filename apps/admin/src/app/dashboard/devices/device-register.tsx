"use client";

import { type ReactNode, useState } from "react";

import { cn } from "cn";
import { ChevronDown, Copy, Cpu, Eye, Factory, FileText, PencilLine, Plus } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import { type Device, type DeviceDetail, roles } from "@/lib/power";

import { FileButton, PageHeading } from "../_components/controls";
import { useStation } from "../_components/scope";
import { ScreenLink } from "../_components/screen-link";
import { Empty, Pending } from "../_components/state";
import { useBusinessView } from "../_components/workspace/business-view";
import { WorkspaceLink } from "../_components/workspace/workspace";
import { RegisterDetails, RegisterEdit, type RegisterRow } from "./register-details";
import { RegisterDraft } from "./register-draft";
import { RegisterActions } from "./register-import";
import { RegisterTools, UnavailableDelete, useRegisterRows } from "./register-list";
import {
  type CatalogEntry,
  type DeviceRow,
  type DraftSource,
  defaults,
  filterDevices,
  type ListedDevice,
  type Rating,
  withCatalog,
} from "./register-rows";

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
    <section className="panel" aria-label="设备详情">
      <div className="space-y-4 border-b p-4 @xl:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="panel-title">设备详情</h2>
          <ScreenLink role={role} site={station} month={month} device={device} />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <span className="grid size-11 place-items-center rounded-xl bg-blue-500/10 text-(--series-primary)">
            <Cpu className="size-6" />
          </span>
          <div>
            <h3 className="text-sm font-semibold">{device.name}</h3>
            <DeviceStatus status={device.status} />
          </div>
        </div>
        <dl className="space-y-3 text-[0.8125rem]">
          {[
            ["设备编号", device.id],
            ["所属站点", station.name],
            ["设备间隔编码", selected.bayCode || "未提供"],
            ["设备类型", device.type],
            ["额定容量/数量", selected.rated || "未提供"],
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
      <div className="space-y-3 p-4 @xl:p-5">
        <h3 className="text-sm font-medium">设备附件</h3>
        {device.attachmentId ? (
          <>
            <div className="flex items-center gap-2 text-[0.8125rem]">
              <FileText className="text-muted-foreground size-4" />
              {device.attachmentId}.txt
            </div>
            <p className="text-muted-foreground text-xs leading-relaxed">
              附件仅含站点编号和所选设备的名称、型号。Excel 与 CSV 样表仅列七项导入字段，型号确认见台账修订记录。
            </p>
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

export function DeviceRegister({ onChoose }: { onChoose?: () => void }) {
  const { station, role } = useStation();
  const list = useResource<ListedDevice[]>(role, stationPath(station.id, "devices"));
  const catalog = useResource<CatalogEntry[]>(role, stationPath(station.id, "assets"));
  const register = useResource<RegisterRow[]>(role, stationPath(station.id, "assets/register"));
  const ratings = useResource<Rating[]>(role, stationPath(station.id, "assets/register/ratings"));
  const work = useBusinessView() === "devices";
  const writable = role === "operator";
  const [id, setId] = useState("");
  const [draft, setDraft] = useState<DraftSource | null>();
  const [editing, setEditing] = useState<RegisterRow>();
  const [filters, setFilters] = useState(defaults);
  const [applied, setApplied] = useState(defaults);
  const source = list.data ?? [];
  const invalid =
    source.some((device) => !device.id || (device.stationId && device.stationId !== station.id)) ||
    new Set(source.map((device) => device.id)).size !== source.length;
  const devices = withCatalog(station.id, invalid ? [] : source, catalog.data, ratings.data);
  const missingManufacturers = devices.filter((device) => !device.manufacturer).length;
  const loadingCatalog = catalog.data === undefined && !catalog.error;
  const records = new Map(register.data?.map((row) => [row.id, row]));
  const matched =
    register.data?.every((row) => row.stationId === station.id) &&
    records.size === register.data.length &&
    devices.length === records.size &&
    devices.every((device) => records.has(device.id));
  const warnings = devices.filter((device) => device.status === "warning").length;
  const filtered = filterDevices(devices, applied, matched ? records : undefined);
  const table = useRegisterRows(filtered);
  if (invalid) return <Pending error="设备编号缺失、重复或与当前站点不匹配" reload={list.reload} />;
  const selected = table.visible.find((device) => device.id === id);
  const waiting = Boolean(!selected && id && applied.query.trim() && !register.data && !register.error);
  const current = selected ?? (work || waiting ? undefined : table.visible[0]);
  const record = current && matched ? records.get(current.id) : undefined;
  const one = table.one;
  const checked = matched && one ? records.get(one.id) : undefined;
  const pending = filters.query !== applied.query || filters.type !== applied.type || filters.status !== applied.status;
  function selectDevice(next: string) {
    onChoose?.();
    setId(next);
  }
  function search(next: typeof defaults) {
    onChoose?.();
    table.reset();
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
  }
  function edit(row: RegisterRow) {
    selectDevice(work ? "" : row.id);
    setEditing(row);
  }
  const panel = current && (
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
  );

  return (
    <div className="space-y-5">
      <PageHeading
        title="设备台账"
        detail={station.name + (list.data ? ` · ${devices.length} 台设备 · ${warnings} 台告警` : "")}
        reload={list.data ? undefined : refresh}
      >
        <Button variant="outline" asChild>
          <WorkspaceLink href="/dashboard/stations">
            <Factory />
            站点档案
          </WorkspaceLink>
        </Button>
        <RegisterActions disabled={!matched || !devices.length} reload={register.reload} />
      </PageHeading>
      <div id="register-scope" className="text-muted-foreground space-y-1 text-sm leading-relaxed">
        <p>
          <strong className="text-foreground font-medium">Excel 与 CSV 样表均含本站全部设备的当前登记值</strong>
          ，不受筛选影响。仅修订现有设备的虚构资料。新增与复制仅供填写，删除及部件导入未开放。
        </p>
        {role !== "operator" && <p>{roles[role].name}只读，可下载样表和查看历史记录，不能修订、预检或导入台账。</p>}
      </div>
      {!list.data && <Pending {...list} />}
      {devices.length > 0 && catalog.error && (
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
          <section className="panel min-w-0 overflow-hidden" aria-label="设备清单">
            <RegisterTools
              label="设备台账"
              selected={table.selected}
              pending={pending}
              search={() => search(filters)}
              reset={() => {
                setFilters(defaults);
                search(defaults);
              }}
              refresh={refresh}
              actions={
                writable && (
                  <>
                    <Button size="sm" variant="outline" onClick={() => setDraft(null)}>
                      <Plus />
                      新增
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!checked || pending}
                      onClick={() => checked && edit(checked)}
                    >
                      <PencilLine />
                      修改
                    </Button>
                    <UnavailableDelete count={table.selected.length} />
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!one || pending}
                      onClick={() => one && setDraft({ ...one, organization: checked?.organization })}
                    >
                      <Copy />
                      复制
                    </Button>
                    <Popover>
                      <PopoverTrigger asChild>
                        <Button size="sm" variant="outline">
                          更多
                          <ChevronDown />
                        </Button>
                      </PopoverTrigger>
                      <PopoverContent className="text-sm">暂无可用的更多操作。</PopoverContent>
                    </Popover>
                    <Button size="sm" variant="outline" disabled>
                      <Plus />
                      部件导入
                    </Button>
                  </>
                )
              }
            >
              <div className="flex items-center gap-2">
                设备类型
                <Select value={filters.type} onValueChange={(type) => change({ ...filters, type })}>
                  <SelectTrigger aria-label="设备类型">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent position="popper">
                    <SelectItem value="all">全部类型</SelectItem>
                    {Array.from(new Set(devices.map((device) => device.type))).map((kind) => (
                      <SelectItem key={kind} value={kind}>
                        {kind}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <label htmlFor="register-query" className="flex min-w-0 flex-1 basis-60 items-center gap-2">
                <span className="shrink-0">关键字</span>
                <Input
                  id="register-query"
                  type="search"
                  placeholder="设备名称/型号/厂家"
                  aria-label="搜索设备"
                  value={filters.query}
                  onChange={(event) => change({ ...filters, query: event.target.value })}
                />
              </label>
              <Select value={filters.status} onValueChange={(status) => change({ ...filters, status })}>
                <SelectTrigger aria-label="告警状态">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper">
                  <SelectItem value="all">全部告警状态</SelectItem>
                  <SelectItem value="normal">正常</SelectItem>
                  <SelectItem value="warning">告警</SelectItem>
                </SelectContent>
              </Select>
            </RegisterTools>
            <div aria-live="polite" className="text-muted-foreground px-4 pb-3 text-xs">
              当前匹配 {filtered.length} / {devices.length} 台
              {loadingCatalog && devices.length > 0 && " · 正在加载厂家资料…"}
              {ratings.error && " · 额定容量资料暂不可用"}
            </div>
            <div className={cn("overflow-auto", !work && "max-h-60 @4xl:max-h-none")}>
              <table className="data-table [&_td]:px-2.5 [&_th]:px-2.5">
                <thead>
                  <tr>
                    <th>{table.all}</th>
                    <th>电站名称</th>
                    <th>设备间隔编码</th>
                    <th>设备名称</th>
                    <th>设备类型</th>
                    <th>设备型号</th>
                    <th>额定容量/数量</th>
                    <th>运行状态</th>
                    <th>告警状态</th>
                    <th className="text-right">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {table.visible.map((row) => {
                    const registered = matched ? records.get(row.id) : undefined;
                    return (
                      <tr
                        key={row.id}
                        className={cn((current?.id === row.id || table.selected.includes(row)) && "bg-blue-500/7")}
                      >
                        <td>{table.check(row)}</td>
                        <td>{station.name}</td>
                        <td>{row.bayCode || "—"}</td>
                        <td>
                          <button
                            type="button"
                            className="font-medium hover:underline aria-pressed:text-(--series-primary)"
                            aria-pressed={current?.id === row.id}
                            onClick={() => selectDevice(row.id)}
                          >
                            {row.name}
                          </button>
                          <div className="text-muted-foreground text-xs">设备编号 {row.id}</div>
                          {registered && (
                            <div className="text-muted-foreground text-xs">资产编号 {registered.assetCode || "—"}</div>
                          )}
                        </td>
                        <td>{row.type}</td>
                        <td>
                          {row.model || "—"}
                          <div className="text-muted-foreground text-xs">{row.manufacturer}</div>
                        </td>
                        <td>{row.rated || "—"}</td>
                        <td className="text-muted-foreground">未提供</td>
                        <td>
                          <DeviceStatus status={row.status} />
                        </td>
                        <td>
                          <div className="flex justify-end">
                            <Button
                              size="icon-sm"
                              variant="ghost"
                              title="查看"
                              aria-label={`查看详情 ${row.name}`}
                              onClick={() => selectDevice(row.id)}
                            >
                              <Eye />
                            </Button>
                            {writable && (
                              <>
                                <Button
                                  size="icon-sm"
                                  variant="ghost"
                                  title="修改台账资料"
                                  aria-label={`修改 ${row.name}`}
                                  disabled={!registered}
                                  onClick={() => registered && edit(registered)}
                                >
                                  <PencilLine />
                                </Button>
                                <span title="此操作未开放，请使用工具栏复制">
                                  <Button
                                    size="icon-sm"
                                    variant="ghost"
                                    disabled
                                    aria-label="此操作未开放，请使用工具栏复制"
                                  >
                                    <Copy />
                                  </Button>
                                </span>
                                <UnavailableDelete target={`${row.name} · ${row.id}`} />
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {!devices.length && <Empty>本站暂无设备</Empty>}
            {!!devices.length && !filtered.length && !waiting && !(applied.query && loadingCatalog) && (
              <Empty>没有符合条件的设备</Empty>
            )}
            {table.pager}
          </section>
          {waiting && <Pending {...register} />}
          {work
            ? current &&
              !editing && (
                <Dialog
                  open
                  onOpenChange={(open) => {
                    if (!open) setId("");
                  }}
                >
                  <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
                    <DialogHeader>
                      <DialogTitle>{current.name}</DialogTitle>
                      <DialogDescription>
                        {station.name} · {current.id}
                      </DialogDescription>
                    </DialogHeader>
                    {panel}
                  </DialogContent>
                </Dialog>
              )
            : panel}
        </div>
      )}
      {writable && editing && (
        <RegisterEdit row={editing} close={() => setEditing(undefined)} reload={register.reload} />
      )}
      {writable && draft !== undefined && <RegisterDraft source={draft} close={() => setDraft(undefined)} />}
    </div>
  );
}
