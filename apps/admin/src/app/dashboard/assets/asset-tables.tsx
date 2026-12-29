import { useState } from "react";

import { ChevronLeft, ChevronRight, Info, LockKeyhole, MapPin, MapPinPlus } from "lucide-react";

import { useBusinessView } from "@/app/dashboard/_components/workspace/business-view";
import { Button } from "@/components/ui/button";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";

import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { RowInfo } from "../organization/list-tools";
import { assetDevicePage, type DevicePageSelection, devicePageSize } from "./asset-device-page";
import { Choice, Keyword } from "./asset-filters";
import { RunState } from "./asset-run-state";
import { type Asset, type Model, type ModelClass, type OpenDevice, type Part, positionLabel } from "./assets";
import { bindingClass } from "./class-binding";
import { classLabels } from "./class-catalog";
import { FilterField, filterGrid } from "./filter-field";
import { MapDevicePicker } from "./map-device-picker";
import { ModelDeviceList, type ModelListing, matchModelDevices } from "./model-device-list";
import { registrationFor, type SettingsResource } from "./model-registration";
import { RegistrationLabel, SettingsUnavailable } from "./model-settings-panel";
import { ModelWorkspace } from "./model-workspace";

export { RunState };

type DeviceTableProps = {
  devices: Asset[];
  open: OpenDevice;
  locate: (id: string) => void;
  onMap: (id: string) => void;
  classes: ModelClass[];
  binding: (id: string) => void;
};

export function DeviceTable(props: DeviceTableProps) {
  const { devices } = props;
  const [selection, setSelection] = useState<DevicePageSelection>();
  // 清除旧页码，恢复同一份清单时也从第一页开始。
  if (selection && selection.devices !== devices) setSelection(undefined);
  if (!devices.length) return <Empty>该区域没有符合筛选条件的设备</Empty>;
  const { current, rows } = assetDevicePage(devices, selection);
  function changePage(page: number) {
    setSelection({ devices, page });
  }
  return (
    <>
      <ListPagination label="设备清单" total={devices.length} current={current} changePage={changePage} />
      <DeviceRows key={current} {...props} devices={rows} />
    </>
  );
}

function ListPagination({
  label,
  total,
  current,
  changePage,
}: {
  label: "设备清单" | "部件台账";
  total: number;
  current: number;
  changePage: (page: number) => void;
}) {
  const pages = Math.ceil(total / devicePageSize);
  if (pages <= 1)
    return label === "部件台账" ? (
      <p className="text-muted-foreground px-4 py-2 text-(length:--work-body)">共 {total} 件</p>
    ) : null;
  const start = (current - 1) * devicePageSize;
  const unit = label === "设备清单" ? "台" : "件";
  return (
    <nav
      aria-label={`${label}分页`}
      className="text-muted-foreground flex flex-wrap items-center gap-2 border-b px-4 py-2.5 text-(length:--work-body) tabular-nums"
    >
      <span role="status" className="mr-auto">
        第 {start + 1}–{Math.min(start + devicePageSize, total)} {unit}，共 {total} {unit}
      </span>
      <div className="flex min-w-0 items-center gap-2">
        <Button
          type="button"
          size="icon-sm"
          variant="outline"
          aria-label="上一页"
          aria-disabled={current === 1}
          className="aria-disabled:opacity-50"
          onClick={() => current > 1 && changePage(current - 1)}
        >
          <ChevronLeft />
        </Button>
        <select
          aria-label={`${label}页码`}
          className="border-input bg-background text-foreground h-[32px] min-w-0 rounded-md border px-1.5"
          value={current}
          onChange={(event) => changePage(Number(event.currentTarget.value))}
        >
          {Array.from({ length: pages }, (_, i) => i + 1).map((page) => (
            <option key={page} value={page}>
              {page} / {pages} 页
            </option>
          ))}
        </select>
        <Button
          type="button"
          size="icon-sm"
          variant="outline"
          aria-label="下一页"
          aria-disabled={current === pages}
          className="aria-disabled:opacity-50"
          onClick={() => current < pages && changePage(current + 1)}
        >
          <ChevronRight />
        </Button>
      </div>
    </nav>
  );
}

function DeviceRows({ devices, open, locate, onMap, classes, binding }: DeviceTableProps) {
  const display = classLabels(classes);
  const operations = useBusinessView() === "operations";
  return (
    <div className="overflow-x-auto">
      <table
        aria-label="设备清单"
        className="data-table [&_td]:max-w-64 [&_td]:wrap-anywhere [&_td]:whitespace-normal @max-lg:[&_td]:px-2 @max-lg:[&_th]:px-2"
      >
        <thead>
          <tr>
            {operations && <th className="hidden @3xl:table-cell">设备间隔编码</th>}
            <th>{operations ? "设备名称" : "设备 / 编号"}</th>
            <th className="hidden @lg:table-cell">{operations ? "设备类型" : "类型 / 区域"}</th>
            <th className="hidden @2xl:table-cell">{operations ? "设备型号" : "型号 / 厂家"}</th>
            {operations && <th className="hidden @3xl:table-cell">型号厂家</th>}
            <th>运行状态</th>
            {classes.length > 0 && <th className="hidden @xl:table-cell">模型分类</th>}
            <th>{operations ? "位置标注" : "位置 / 锁定"}</th>
            <th className="hidden text-right @md:table-cell">操作</th>
          </tr>
        </thead>
        <tbody>
          {devices.map((device) => {
            const Pin = device.marked ? MapPin : MapPinPlus;
            const label = device.marked ? "已标注" : "未标注";
            const category = bindingClass(classes, device);
            return (
              <tr key={device.id}>
                {operations && (
                  <td className="hidden @3xl:table-cell">{device.bayCode?.trim() ? device.bayCode : "—"}</td>
                )}
                <td>
                  <button
                    type="button"
                    className="font-medium text-(--series-primary) hover:underline"
                    onClick={() => open(device.id)}
                  >
                    {device.name}
                  </button>
                  <div className="text-muted-foreground mt-0.5 text-xs">
                    {device.id}
                    <span className="@lg:hidden"> · {device.areaName}</span>
                  </div>
                  {device.bayCode && (
                    <div
                      className={
                        operations ? "text-muted-foreground text-xs @3xl:hidden" : "text-muted-foreground text-xs"
                      }
                    >
                      间隔 {device.bayCode}
                    </div>
                  )}
                </td>
                <td className="hidden @lg:table-cell">
                  {device.type}
                  <div className="text-muted-foreground mt-0.5 text-xs">{device.areaName}</div>
                  <button
                    type="button"
                    className="text-xs text-(--series-primary) hover:underline"
                    aria-label={`${device.id} 设备部件 · ${device.componentCount} 件`}
                    onClick={() => open(device.id, "components")}
                  >
                    {device.componentCount} 个部件
                  </button>
                </td>
                <td className="hidden @2xl:table-cell">
                  <button
                    type="button"
                    className="text-(--series-primary) hover:underline"
                    aria-label={`${device.id} 型号参数 · ${device.model}`}
                    onClick={() => open(device.id, "parameters")}
                  >
                    {device.model}
                  </button>
                  <div
                    className={
                      operations
                        ? "text-muted-foreground mt-0.5 text-xs @3xl:hidden"
                        : "text-muted-foreground mt-0.5 text-xs"
                    }
                  >
                    {device.manufacturer}
                  </div>
                </td>
                {operations && <td className="hidden @3xl:table-cell">{device.manufacturer || "—"}</td>}
                <td>
                  <RunState status={device.status} />
                </td>
                {classes.length > 0 && (
                  <td className="hidden @xl:table-cell">
                    {device.binding ? (
                      <button
                        type="button"
                        className="max-w-44 text-left [overflow-wrap:anywhere] whitespace-pre-wrap text-(--series-primary) hover:underline"
                        aria-label={`${device.name} 分类绑定与历史`}
                        aria-description={category ? display(category) : device.binding.modelClassId}
                        onClick={() => binding(device.id)}
                      >
                        {category ? display(category) : device.binding.modelClassId}
                        <span className="mt-0.5 block text-xs">分类绑定</span>
                      </button>
                    ) : (
                      "—"
                    )}
                  </td>
                )}
                <td>
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 hover:underline"
                    aria-label={`${device.name} ${label}${device.locked ? "，已锁定" : ""}，查看位置`}
                    onClick={() => locate(device.id)}
                  >
                    {device.locked ? <LockKeyhole className="size-3.5" /> : <Pin className="size-3.5" />}
                    {label}
                  </button>
                  <div className="text-muted-foreground text-xs">{device.locked ? "已锁定" : "未锁定"}</div>
                  {device.position && (
                    <button
                      type="button"
                      className="block text-xs text-(--series-primary) hover:underline"
                      aria-label={`在业务地图定位 ${device.id}`}
                      onClick={() => onMap(device.id)}
                    >
                      地图定位
                    </button>
                  )}
                  {device.position && (
                    <div className="text-muted-foreground hidden text-xs @4xl:block">{positionLabel(device)}</div>
                  )}
                </td>
                <td className="hidden text-right @md:table-cell">
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`${device.name} 台账详情`}
                    onClick={() => open(device.id)}
                  >
                    {operations ? "查看" : "详情"}
                  </Button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const modelsPerPage = 4;

export function Models({
  path,
  devices,
  settings,
  open,
  showDevices,
}: {
  path: string;
  devices: { data?: Asset[]; error?: string; reload: () => void };
  settings: SettingsResource;
  open: (row: Model) => void;
  showDevices: (code: string) => void;
}) {
  const { role, station } = useStation();
  const workspace = useBusinessView() === "models";
  const models = useResource<ModelListing[]>(role, path);
  const [page, setPage] = useState(1);
  function reload() {
    models.reload();
    devices.reload();
  }
  const catalog = models.data;
  const entries = devices.data;
  const loaded = catalog !== undefined && entries !== undefined;
  const matched = loaded ? matchModelDevices(catalog, entries, station.id) : undefined;
  const error = loaded && !matched ? "型号与当前筛选的设备清单不一致，请重新读取。" : (models.error ?? devices.error);
  if (workspace)
    return (
      <ModelWorkspace
        rows={matched}
        stationId={station.id}
        settings={settings}
        open={open}
        showDevices={showDevices}
        error={error}
        reload={reload}
      />
    );
  if (!matched) return <Pending error={error} reload={reload} />;
  if (!matched.length) return <Empty>该区域没有符合筛选条件的型号</Empty>;
  const total = matched.length;
  const pages = Math.ceil(total / modelsPerPage);
  const current = Math.min(page, pages);
  const start = (current - 1) * modelsPerPage;
  const rows = matched.slice(start, start + modelsPerPage).map((row) => ({
    ...row,
    setting: registrationFor(settings.data, station.id, row.model, "filtered"),
  }));
  return (
    <>
      {(settings.error !== undefined || (settings.data !== undefined && rows.some((row) => !row.setting))) && (
        <SettingsUnavailable settings={settings} />
      )}
      <div className="overflow-x-auto">
        <table
          aria-label="设备型号"
          className="data-table [&_td]:max-w-64 [&_td]:wrap-anywhere [&_td]:whitespace-normal @max-lg:[&_td]:px-2 @max-lg:[&_th]:px-2"
        >
          <thead>
            <tr>
              <th>
                <div className="flex items-center gap-1">
                  设备型号 / 本站登记
                  <RowInfo label="登记状态" icon={<Info aria-hidden />}>
                    仅影响本站新登记的设备。
                  </RowInfo>
                </div>
              </th>
              <th>匹配设备名称 / 编号</th>
              <th className="hidden @lg:table-cell">设备类型</th>
              <th className="hidden @md:table-cell">厂家</th>
              <th className="text-right">匹配设备数</th>
              <th className="text-right">操作</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ model, members, setting }) => (
              <tr key={model.model}>
                <td>
                  <button
                    type="button"
                    className="font-medium text-(--series-primary) hover:underline"
                    aria-haspopup="dialog"
                    title="查看型号详情"
                    onClick={() => open(model)}
                  >
                    {model.model}
                  </button>
                  <div className="mt-1">
                    <RegistrationLabel setting={setting} settings={settings} />
                  </div>
                  <div className="text-muted-foreground text-xs @lg:hidden">
                    {setting?.status === "conflict" ? "类型或厂家待核对" : model.type}
                  </div>
                </td>
                <td className="min-w-32 whitespace-normal">
                  <ModelDeviceList members={members} />
                </td>
                <td className="hidden @lg:table-cell">{setting?.status === "conflict" ? "待核对" : model.type}</td>
                <td className="hidden @md:table-cell">
                  {setting?.status === "conflict" ? "待核对" : model.manufacturer}
                </td>
                <td className="text-right">{model.deviceCount}</td>
                <td className="text-right">
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`查看型号 ${model.model} 的设备`}
                    onClick={() => showDevices(model.model)}
                  >
                    查看设备
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <nav
          aria-label="设备型号分页"
          className="text-muted-foreground sticky left-0 flex flex-wrap items-center gap-2 border-t px-4 py-3 text-xs tabular-nums"
        >
          <span className="mr-auto">
            第 {start + 1}–{start + rows.length} 个，共 {total} 个型号
          </span>
          <Button
            size="icon-sm"
            variant="outline"
            aria-label="上一页"
            disabled={current === 1}
            onClick={() => setPage(current - 1)}
          >
            <ChevronLeft />
          </Button>
          <span role="status">
            第 {current} / {pages} 页
          </span>
          <Button
            size="icon-sm"
            variant="outline"
            aria-label="下一页"
            disabled={current === pages}
            onClick={() => setPage(current + 1)}
          >
            <ChevronRight />
          </Button>
        </nav>
      </div>
    </>
  );
}

export function PartTable({ parts, open }: { parts: Part[]; open?: OpenDevice }) {
  const numbered = useBusinessView() === "operations" && !open;
  if (!parts.length) return <Empty>没有符合条件的部件</Empty>;
  return (
    <div className="overflow-x-auto">
      <table aria-label="设备部件" className="data-table [&_td]:max-w-56 [&_td]:wrap-anywhere [&_td]:whitespace-normal">
        <thead>
          <tr>
            {numbered && <th className="text-right">序号</th>}
            <th>部件 / 编号</th>
            {open && <th>所属设备</th>}
            <th>部件型号</th>
            <th>序列号</th>
          </tr>
        </thead>
        <tbody>
          {parts.map((part, index) => (
            <tr key={part.id}>
              {numbered && <td className="text-right tabular-nums">{index + 1}</td>}
              <td>
                {part.name}
                <div className="text-muted-foreground text-xs">{part.id}</div>
              </td>
              {open && (
                <td>
                  <button
                    type="button"
                    className="text-(--series-primary) hover:underline"
                    onClick={() => open(part.deviceId, "components")}
                  >
                    {part.deviceId}
                  </button>
                </td>
              )}
              <td className="max-w-sm [overflow-wrap:anywhere] whitespace-pre-wrap">{part.model}</td>
              <td>{part.serialNumber}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function PartsList({ parts, open }: { parts: Part[]; open: OpenDevice }) {
  const [page, setPage] = useState(1);
  const start = (page - 1) * devicePageSize;
  return (
    <>
      <ListPagination label="部件台账" total={parts.length} current={page} changePage={setPage} />
      <PartTable key={page} parts={parts.slice(start, start + devicePageSize)} open={open} />
    </>
  );
}

export function Parts({ areaId, devices, open }: { areaId: string; devices: Asset[]; open: OpenDevice }) {
  const { role, station } = useStation();
  const [deviceId, setDeviceId] = useState("");
  const [q, setQuery] = useState("");
  const params = new URLSearchParams({ areaId });
  if (deviceId) params.set("deviceId", deviceId);
  if (q.trim()) params.set("q", q.trim());
  const parts = useResource<Part[]>(role, stationPath(station.id, `assets/components?${params}`));
  return (
    <>
      <div className="@container p-4">
        <div className={filterGrid}>
          <Keyword label="部件名称、编号、型号或序列号" value={q} change={setQuery} />
          {devices.length > devicePageSize ? (
            <FilterField label="设备">
              <MapDevicePicker
                label="设备"
                allowAll
                asset={devices.find((device) => device.id === deviceId)}
                devices={devices}
                select={setDeviceId}
              />
            </FilterField>
          ) : (
            <Choice
              label="设备"
              value={deviceId}
              change={setDeviceId}
              options={devices.map((dev) => [dev.id, `${dev.name} · ${dev.id}`])}
            />
          )}
          <Button
            variant="outline"
            size="sm"
            className="h-[36px] min-w-[76px] justify-self-end text-(length:--work-body)"
            disabled={!q && !deviceId}
            onClick={() => {
              setQuery("");
              setDeviceId("");
            }}
          >
            重置
          </Button>
        </div>
      </div>
      {parts.data ? <PartsList key={params.toString()} parts={parts.data} open={open} /> : <Pending {...parts} />}
    </>
  );
}
