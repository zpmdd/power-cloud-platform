"use client";

import { type ReactNode, useState } from "react";

import Link from "next/link";

import { cn } from "cn";
import { ChevronRight, Cpu, Factory, FileText, Monitor, Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useResource } from "@/hooks/use-resource";
import { localIdentity, stationPath } from "@/lib/api";
import { type Device, type DeviceDetail, roles } from "@/lib/power";

import { FileButton, PageHeading } from "../_components/controls";
import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { RegisterDetails, type RegisterRow } from "./register-details";
import { RegisterActions } from "./register-import";

type ListedDevice = Device & { stationId?: string; model?: string };
type CatalogEntry = { id: string; stationId: string; model?: string; manufacturer?: string; type?: string } | null;

function withCatalog(stationId: string, devices: ListedDevice[], catalog?: CatalogEntry[]) {
  const entries = new Map<string, CatalogEntry>();
  if (Array.isArray(catalog)) {
    for (const entry of catalog) {
      if (entry?.stationId !== stationId) continue;
      // 重复编号无法唯一关联，保留基础设备，跳过该条补充资料。
      entries.set(entry.id, entries.has(entry.id) ? null : entry);
    }
  }
  return devices.map((device) => {
    const entry = entries.get(device.id);
    const model = typeof device.model === "string" ? device.model.trim() : "";
    const assetModel = typeof entry?.model === "string" ? entry.model.trim() : "";
    const consistent = !model || !assetModel || model === assetModel;
    const manufacturer = consistent && typeof entry?.manufacturer === "string" ? entry.manufacturer.trim() : "";
    const matched = Boolean(model && model === assetModel && entry?.type === device.type && manufacturer);
    return { ...device, model: model || assetModel, manufacturer, matched };
  });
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

function DevicePanel({
  selected,
  children,
}: {
  selected: { id: string; model: string; manufacturer: string };
  children: (detail: DeviceDetail) => ReactNode;
}) {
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
  const canLocate =
    role === "manager" &&
    !localIdentity &&
    id.startsWith(`${station.id}-`) &&
    id.length > station.id.length + 1 &&
    !/\s/.test(id);
  return (
    <section className="panel" aria-label="设备详情">
      <div className="space-y-4 border-b p-4 @xl:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="panel-title">设备详情</h2>
          {canLocate && (
            <Button asChild size="sm" variant="outline">
              <a
                href={`http://127.0.0.1:5173/?${new URLSearchParams({ station: station.id, month, device: device.id })}`}
                rel="noopener noreferrer"
                target="_blank"
                aria-label={`在大屏定位${device.name}（${device.id}）`}
                title={`${station.name} · ${month} · ${device.id}`}
              >
                <Monitor />
                大屏定位
              </a>
            </Button>
          )}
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
            ["设备类型", device.type],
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

export function DeviceRegister() {
  const { station, role } = useStation();
  const list = useResource<ListedDevice[]>(role, stationPath(station.id, "devices"));
  const catalog = useResource<CatalogEntry[]>(role, stationPath(station.id, "assets"));
  const register = useResource<RegisterRow[]>(role, stationPath(station.id, "assets/register"));
  const [id, setId] = useState("");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const [type, setType] = useState("all");
  const source = list.data ?? [];
  if (
    source.some((device) => !device.id || (device.stationId && device.stationId !== station.id)) ||
    new Set(source.map((device) => device.id)).size !== source.length
  ) {
    return <Pending error="设备编号缺失、重复或与当前站点不匹配" reload={list.reload} />;
  }
  const devices = withCatalog(station.id, source, catalog.data);
  const missingManufacturers = devices.filter((device) => !device.manufacturer).length;
  const loadingCatalog = catalog.data === undefined && !catalog.error;
  const records = new Map(register.data?.map((row) => [row.id, row]));
  const matched =
    register.data?.every((row) => row.stationId === station.id) &&
    records.size === register.data.length &&
    devices.length === records.size &&
    devices.every((device) => records.has(device.id));
  const keyword = query.trim().toLowerCase();
  const warnings = devices.filter((device) => device.status === "warning").length;
  const filtered = devices.filter((device) => {
    const record = matched ? records.get(device.id) : undefined;
    return (
      (status === "all" || device.status === status) &&
      (type === "all" || device.type === type) &&
      [
        device.id,
        device.name,
        device.type,
        device.model,
        device.manufacturer,
        record?.assetCode,
        record?.organization,
      ].some((value) => value?.toLowerCase().includes(keyword))
    );
  });
  const selected = filtered.find((device) => device.id === id);
  // 登记字段也参与搜索。重读期间先等待原设备的匹配结果，避免暂时显示另一台设备。
  const waiting = Boolean(!selected && id && keyword && !register.data && !register.error);
  const current = selected ?? (waiting ? undefined : filtered[0]);
  const record = current && matched ? records.get(current.id) : undefined;

  function clearFilters() {
    setStatus("all");
    setType("all");
    setQuery("");
    setId("");
  }

  return (
    <div className="space-y-5">
      <PageHeading
        title="设备台账"
        detail={station.name + (list.data ? ` · ${devices.length} 台设备 · ${warnings} 台告警` : "")}
        reload={() => {
          list.reload();
          catalog.reload();
          register.reload();
        }}
      >
        <Button variant="outline" asChild>
          <Link href="/dashboard/stations">
            <Factory />
            站点档案
          </Link>
        </Button>
        <RegisterActions disabled={!matched || !devices.length} reload={register.reload} />
      </PageHeading>
      <div id="register-scope" className="text-muted-foreground space-y-1 text-sm leading-relaxed">
        <p>
          <strong className="text-foreground font-medium">Excel 与 CSV 样表均含本站全部设备的当前登记值</strong>
          ，不受列表筛选影响。仅维护已有设备的虚构资料，不新增设备，不改变三维展示、告警或装机容量。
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
        <div className="grid items-start gap-4 @4xl:grid-cols-[minmax(0,1fr)_minmax(17rem,30%)]">
          <section className="panel overflow-hidden">
            <div className="flex flex-wrap items-center gap-2 p-4">
              <div className="relative min-w-32 flex-1 basis-72">
                <Search className="text-muted-foreground pointer-events-none absolute top-2 left-2.5 size-4" />
                <Input
                  aria-label="搜索设备"
                  type="search"
                  placeholder="设备、型号、厂家、资产编号或运维单位"
                  className="pl-8"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </div>
              <Select value={type} onValueChange={setType}>
                <SelectTrigger aria-label="设备类型" className="text-xs">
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
              <Select value={status} onValueChange={setStatus}>
                <SelectTrigger aria-label="设备状态" className="text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper">
                  <SelectItem value="all">全部状态</SelectItem>
                  <SelectItem value="normal">正常</SelectItem>
                  <SelectItem value="warning">告警</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="text-muted-foreground flex flex-wrap items-center justify-between gap-2 px-4 pb-3 text-xs">
              <span aria-live="polite">
                当前显示 {filtered.length} / {devices.length} 台
                {loadingCatalog && devices.length > 0 && " · 正在加载厂家资料…"}
              </span>
              {(query || status !== "all" || type !== "all") && (
                <Button variant="ghost" size="sm" onClick={clearFilters}>
                  清除筛选
                </Button>
              )}
            </div>
            <div className="max-h-60 overflow-auto @4xl:max-h-none">
              <table className="data-table daily-table">
                <thead>
                  <tr>
                    <th>设备名称</th>
                    <th className="hidden @sm:table-cell">设备编号</th>
                    {matched && <th className="hidden @2xl:table-cell">资产编号</th>}
                    <th className="hidden @lg:table-cell">类型</th>
                    <th>状态</th>
                    <th className="text-right">详情</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((device) => (
                    <tr key={device.id} className={cn(current?.id === device.id && "bg-blue-500/7")}>
                      <td>
                        <button
                          type="button"
                          className="font-medium hover:underline aria-pressed:text-(--series-primary)"
                          aria-pressed={current?.id === device.id}
                          onClick={() => setId(device.id)}
                        >
                          {device.name}
                        </button>
                        <div className="text-muted-foreground text-xs @sm:hidden">{device.id}</div>
                        <div className="text-muted-foreground max-w-32 truncate text-xs @5xl:max-w-48">
                          {[device.model, device.manufacturer].filter(Boolean).join(" · ")}
                        </div>
                      </td>
                      <td className="text-muted-foreground hidden @sm:table-cell">{device.id}</td>
                      {matched && (
                        <td
                          className="hidden max-w-40 truncate @2xl:table-cell"
                          title={records.get(device.id)?.assetCode}
                        >
                          {records.get(device.id)?.assetCode || "—"}
                        </td>
                      )}
                      <td className="hidden @lg:table-cell">{device.type}</td>
                      <td>
                        <DeviceStatus status={device.status} />
                      </td>
                      <td className="text-right">
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={`查看详情 ${device.name}`}
                          className="text-(--series-primary)"
                          onClick={() => setId(device.id)}
                        >
                          查看 <ChevronRight />
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!devices.length && <Empty>本站暂无设备</Empty>}
            {!!devices.length && !filtered.length && !waiting && !(keyword && loadingCatalog) && (
              <Empty>没有符合条件的设备</Empty>
            )}
          </section>
          {waiting && <Pending {...register} />}
          {current && (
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
                      select={setId}
                      reload={register.reload}
                    />
                  )}
                  {!register.data && !register.error && <Pending {...register} />}
                </>
              )}
            </DevicePanel>
          )}
        </div>
      )}
    </div>
  );
}
