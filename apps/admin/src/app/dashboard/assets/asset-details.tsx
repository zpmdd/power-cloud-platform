import { type ReactNode, useLayoutEffect, useState } from "react";

import { Layers, MapPin } from "lucide-react";

import { useBusinessView } from "@/app/dashboard/_components/workspace/business-view";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import { timestamp } from "@/lib/power";

import { FileButton } from "../_components/controls";
import { PreviewDialog } from "../_components/preview-dialog";
import { restoreButtonFocus } from "../_components/return-focus";
import { useStation } from "../_components/scope";
import { useSidebarSections } from "../_components/sidebar/section-navigation";
import { Empty, Pending } from "../_components/state";
import { businessHref } from "../_components/workspace/business";
import { useMenuApplication } from "../_components/workspace/menu-application";
import { WorkspaceLink } from "../_components/workspace/workspace";
import { capacityText, connectedOperating, validOperating } from "../devices/register-operating";
import type { RegisterRow } from "../devices/registration";
import { PartTable, RunState } from "./asset-tables";
import {
  type Area,
  type Detail,
  type DeviceSection,
  flattenAreas,
  type Model,
  type ModelClass,
  type OpenDevice,
  type Parameter,
  positionLabel,
  type Specifications,
} from "./assets";
import { BindingPanel } from "./binding-panel";
import { bindingClass } from "./class-binding";
import { classLabels } from "./class-catalog";
import { ComponentImport } from "./component-import";
import { ComponentExample, ComponentRows } from "./component-specs";
import { DeviceDefects } from "./device-defects";
import type { LineSelection } from "./device-tabs";
import { ModelFiles } from "./model-files";
import { ModelLinkedDevices } from "./model-linked-devices";
import { registeredNameText, registrationFor, type SettingsResource } from "./model-registration";
import { ModelSettingsPanel } from "./model-settings-panel";

export type Selection =
  | { kind: "device"; id: string; section?: DeviceSection; bindingTrigger?: HTMLButtonElement }
  | { kind: "binding"; id: string }
  | { kind: "model"; id: string; row: Model };

export function withBindingTrigger(selection: Selection, bindingTrigger?: HTMLButtonElement): Selection {
  return selection.kind === "device" ? { ...selection, bindingTrigger } : selection;
}

export function bindingTarget(selection?: Selection | LineSelection) {
  if (selection?.kind === "binding") return { id: selection.id };
  if (selection?.kind === "device" && selection.bindingTrigger) {
    return { id: selection.id, trigger: selection.bindingTrigger };
  }
  return undefined;
}

function matchesModel(row: Model, detail: Model, conflict: boolean) {
  // The list may be filtered to one area. Details include all devices of this model at the station.
  if (!Array.isArray(row.deviceIds) || !Array.isArray(detail.deviceIds)) return false;
  const associated = new Set(detail.deviceIds);
  return (
    row.model === detail.model &&
    (conflict || (row.type === detail.type && row.manufacturer === detail.manufacturer)) &&
    row.deviceCount === row.deviceIds.length &&
    new Set(row.deviceIds).size === row.deviceCount &&
    detail.deviceIds.length === associated.size &&
    detail.deviceCount === associated.size &&
    detail.deviceIds.every((id) => typeof id === "string" && id.trim().length > 0) &&
    row.deviceIds.every((id) => associated.has(id)) &&
    (detail.maintenanceRecords == null ||
      (Array.isArray(detail.maintenanceRecords) &&
        detail.maintenanceRecords.every((entry) => associated.has(entry.deviceId))))
  );
}

function stationDevices(root: Area) {
  const areas = flattenAreas(root);
  if (areas.every((area) => area.deviceIds === undefined)) return undefined;
  return new Set(areas.flatMap((area) => area.deviceIds ?? []));
}

function Parameters({ parameters }: { parameters?: Parameter[] }) {
  if (!parameters?.length) {
    return <p className="text-muted-foreground">{parameters ? "暂无型号参数" : "当前服务未提供型号参数"}</p>;
  }
  return (
    <div className="overflow-x-auto rounded-lg border">
      <table
        aria-label="型号参数"
        className="data-table [&_td]:max-w-64 [&_td]:wrap-anywhere [&_td:not(:nth-child(3))]:whitespace-normal [&_tr>:first-child]:text-right"
      >
        <thead>
          <tr>
            <th>序号</th>
            <th>参数名称</th>
            <th>参数值</th>
            <th>计量单位</th>
          </tr>
        </thead>
        <tbody>
          {parameters.map((parameter, index) => (
            <tr key={parameter.name}>
              <td>{index + 1}</td>
              <td>{parameter.name}</td>
              <td className="min-w-28 wrap-anywhere whitespace-pre-wrap">{parameter.value}</td>
              <td>{parameter.unit || "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Maintenance({ maintenanceRecords, open }: Pick<Specifications, "maintenanceRecords"> & { open?: OpenDevice }) {
  if (!maintenanceRecords?.length) {
    return <p className="text-muted-foreground">{maintenanceRecords ? "暂无维护记录" : "当前服务未提供维护记录"}</p>;
  }
  return (
    <ol className="divide-y rounded-lg border px-3">
      {maintenanceRecords.map((entry) => (
        <li key={entry.id} className="space-y-1 py-2 [overflow-wrap:anywhere]">
          <div className="flex flex-wrap items-center justify-between gap-1">
            <span className="font-medium">{entry.title}</span>
            <time dateTime={entry.at} className="text-muted-foreground text-xs">
              {timestamp(entry.at)}
            </time>
          </div>
          <p className="text-muted-foreground">{entry.result}</p>
          <div className="text-muted-foreground flex flex-wrap justify-between gap-1 text-xs">
            <span>记录编号 · {entry.id}</span>
            {open && (
              <button
                type="button"
                className="text-(--series-primary) hover:underline"
                onClick={() => open(entry.deviceId, "maintenance")}
              >
                查看 {entry.deviceId} 维修记录
              </button>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}

function ModelDetails({
  model,
  open,
  settings,
  setBlocked,
}: {
  model: Model;
  open: OpenDevice;
  settings: SettingsResource;
  setBlocked: (blocked: boolean) => void;
}) {
  const { station } = useStation();
  const setting = registrationFor(settings.data, station.id, model, "station");
  const workspace = useBusinessView() === "models";
  const settingsPanel = <ModelSettingsPanel setting={setting} settings={settings} setBlocked={setBlocked} />;
  const conflict = setting?.status === "conflict";
  const supplement = workspace && !conflict ? model.sampleParameters : undefined;
  return (
    <div className="space-y-4">
      {!conflict &&
        (workspace ? (
          <dl className="grid gap-x-5 gap-y-3 sm:grid-cols-2">
            {[
              ["型号名称", model.model],
              ["厂家工商全称（未核验）", registeredNameText(setting, settings)],
              ["目录厂家", model.manufacturer],
              ["设备类型", model.type],
              ["设备名称", model.productName],
              ["备注", model.modelNote],
            ].map(([label, value]) => (
              <div key={label} className="min-w-0">
                <dt className="text-muted-foreground text-(length:--work-note)">{label}</dt>
                <dd className="wrap-anywhere whitespace-pre-wrap">{value?.trim() ? value : "—"}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <div className="space-y-1 wrap-anywhere">
            <h3 className="font-semibold">{model.type}</h3>
            <p>目录厂家　{model.manufacturer}</p>
            {setting && <p>工商全称（未核验）　{registeredNameText(setting)}</p>}
          </div>
        ))}
      {workspace && conflict && <p className="font-medium wrap-anywhere">{model.model}</p>}
      {(!workspace || conflict) && settingsPanel}
      <section className="min-w-0 space-y-2">
        <h3 className="panel-title">{workspace ? "设备参数" : "型号参数"}</h3>
        {supplement?.length ? (
          <>
            <p className="text-muted-foreground">
              前 {supplement.length} 项为独立虚构样本，禁止用于运行设定或现场作业。
            </p>
            <Parameters parameters={[...supplement, ...(model.parameters ?? [])]} />
          </>
        ) : (
          <Parameters parameters={model.parameters} />
        )}
      </section>
      {workspace && !conflict && (
        <>
          <ModelFiles model={model} />
          {settingsPanel}
        </>
      )}
      <section className="min-w-0 space-y-2">
        <h3 className="panel-title">维护记录</h3>
        <Maintenance maintenanceRecords={model.maintenanceRecords} open={open} />
      </section>
      <h3 className="panel-title border-t pt-4">全站关联设备 · {model.deviceCount} 台</h3>
      <ModelLinkedDevices ids={model.deviceIds} open={open} />
    </div>
  );
}

function ownsRecords(deviceId: string, rows?: { id: string; deviceId: string }[]) {
  return (
    rows == null ||
    (Array.isArray(rows) &&
      rows.every((row) => row.id && row.deviceId === deviceId) &&
      new Set(rows.map((row) => row.id)).size === rows.length)
  );
}

function DeviceParts({ device, reload, standalone }: { device: Detail; reload: () => void; standalone: boolean }) {
  const menu = useMenuApplication();
  const registerVisible = !menu?.status?.checking && menu?.available.some((item) => item.id === "devices");
  const parts = device.components;
  if (parts == null) return <p className="text-muted-foreground">当前服务未提供部件明细</p>;
  if (
    !ownsRecords(device.id, parts) ||
    parts.some((part) => part.stationId !== undefined && part.stationId !== device.stationId) ||
    (Number.isSafeInteger(device.componentCount) && parts.length !== device.componentCount)
  ) {
    return <Pending error="部件归属或数量与当前设备不一致" reload={reload} />;
  }
  if (standalone)
    return (
      <>
        <ComponentRows parts={parts} lines={device.lineParameters} />
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {device.specificationVersion !== undefined && (
            <span className="text-muted-foreground text-xs">参数登记 v{device.specificationVersion}</span>
          )}
          {registerVisible && <ComponentImport deviceId={device.id} onSaved={reload} />}
          <ComponentExample />
        </div>
      </>
    );
  if (!parts.length) return <p className="text-muted-foreground">该设备暂无部件</p>;
  return (
    <div className="overflow-hidden rounded-lg border">
      <PartTable parts={parts} />
    </div>
  );
}

function PurchaseInfo({ device }: { device: Detail }) {
  const purchase = device.sampleProfile?.purchase;
  if (!purchase) return <Empty>该设备暂无采购资料</Empty>;
  return (
    <section className="space-y-3 rounded-lg border p-4">
      <h3 className="panel-title">采购信息</h3>
      <dl className="grid gap-3 sm:grid-cols-2">
        {[
          ["采购批次", purchase.batch],
          ["供应单位", purchase.supplier],
          ["采购日期", purchase.date],
          ["采购数量", `${purchase.quantity} ${purchase.unit}`],
        ].map(([label, value]) => (
          <div key={label}>
            <dt className="text-muted-foreground text-xs">{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

export function LedgerFields({ fields }: { fields: string[][] }) {
  return (
    <dl className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,11rem),1fr))] gap-x-4 gap-y-3 text-(length:--work-body)">
      {fields.map(([label, value]) => (
        <div key={label} className="min-w-0 space-y-1 wrap-anywhere">
          <dt className="text-muted-foreground text-(length:--work-note)">{label}</dt>
          <dd className="tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function DeviceDetails({
  device,
  root,
  locate,
  classes,
  binding,
  standalone,
}: {
  standalone: boolean;
  device: Detail;
  root: Area;
  locate: (device: Detail) => void;
  classes: ModelClass[];
  binding: (button: HTMLButtonElement) => void;
}) {
  const { station, role } = useStation();
  const menu = useMenuApplication();
  const canRead = standalone && !menu?.status?.checking && menu?.available.some((item) => item.id === "devices");
  const register = useResource<RegisterRow>(
    role,
    canRead ? stationPath(station.id, `assets/register/${encodeURIComponent(device.id)}`) : null,
  );
  const row = register.data;
  const valid = row && row.stationId === station.id && row.id === device.id && validOperating(row.operating);
  const capacity = device.parameters?.find((item) => item.name === "额定容量");
  const reactive = device.parameters?.find((item) => item.name === "额定无功容量");
  const operating = connectedOperating(valid ? row : undefined, capacity ? `${capacity.value} ${capacity.unit}` : "");
  const areas = flattenAreas(root);
  const path = device.areaPath
    .slice(1)
    .map((id) => areas.find((item) => item.id === id)?.name ?? id)
    .join(" / ");
  const category = bindingClass(classes, device);
  const fields = [
    ...(standalone
      ? [
          ["电站名称", station.name],
          ["设备间隔编码", device.bayCode?.trim() ? device.bayCode : "未提供"],
          ["设备名称", device.name],
          ["设备类型", device.type],
          ["型号厂家", device.manufacturer || "未提供"],
          ["设备型号", device.model || "未提供"],
          ["运行状态（登记值，非实时）", operating.runState],
          ["额定容量/数量", capacityText(operating) || "未提供"],
          ...(reactive ? [["型号额定无功容量", `${reactive.value} ${reactive.unit}`]] : []),
          ...(device.sampleProfile ? [["虚构样本状态", device.sampleProfile.operation]] : []),
          ["投运日期", valid ? (row.commissionedAt ?? "未记录") : "未提供"],
          ["备注", valid ? row.note || "—" : "未提供"],
        ]
      : [
          ["间隔编码", device.bayCode ?? "—"],
          ["设备类型", device.type],
          ["设备厂家", device.manufacturer],
        ]),
    ["模型分类", category ? classLabels(classes)(category) : (device.binding?.modelClassId ?? "—")],
    ["所属区域", path || root.name],
    ["站内相对位置", device.marked ? positionLabel(device) + (device.locked ? " · 已锁定" : " · 未锁定") : "未标注"],
    ["标注更新时间", device.updatedAt ? timestamp(device.updatedAt) : "—"],
  ];
  return (
    <>
      <LedgerFields fields={fields} />
      {canRead && !valid && (
        <Pending error={row ? "登记资料与所选设备不符" : register.error} reload={register.reload} />
      )}
      <div className="flex flex-wrap gap-2">
        {device.binding && (
          <Button variant="outline" aria-haspopup="dialog" onClick={(event) => binding(event.currentTarget)}>
            <Layers />
            分类绑定与历史
          </Button>
        )}
        <Button variant="outline" onClick={() => locate(device)}>
          <MapPin />
          查看位置
        </Button>
        {device.attachmentId && (
          <FileButton
            attachment
            path={stationPath(station.id, `attachments/${encodeURIComponent(device.attachmentId)}`)}
            filename={`${device.id}-虚构设备资料.txt`}
          />
        )}
      </div>
    </>
  );
}

export function LedgerDetail({
  label,
  matched,
  deviceId,
  children,
}: {
  label: string;
  matched: boolean;
  deviceId?: string;
  children: ReactNode;
}) {
  const { hiddenPages } = useStation();
  const menu = useMenuApplication();
  const { setDetail } = useSidebarSections();
  const registerUrl =
    matched && !hiddenPages?.includes("devices") && !menu?.status?.checking
      ? menu?.available.find((page) => page.url === businessHref("devices"))?.url
      : undefined;
  useLayoutEffect(() => {
    if (!registerUrl) return;
    setDetail(registerUrl);
    return () => setDetail(undefined);
  }, [registerUrl, setDetail]);
  return (
    <section aria-label="设备台账详情" className="panel col-span-full min-w-0 space-y-4 p-4 text-(length:--work-body)">
      <div className="flex flex-wrap items-center gap-2 border-b pb-3">
        <h2 className="panel-title">设备台账详情</h2>
        <span className="text-muted-foreground min-w-0 wrap-anywhere select-all">{label}</span>
        {registerUrl && deviceId && (
          <Button asChild variant="outline" size="sm" className="ml-auto">
            <WorkspaceLink href={`${registerUrl}?deviceId=${encodeURIComponent(deviceId)}`} prefetch={false}>
              在设备台账中定位
            </WorkspaceLink>
          </Button>
        )}
      </div>
      {children}
    </section>
  );
}

type ClassCatalog = { data?: ModelClass[]; error?: string; reload: () => void };

function matchesDevice(data: Detail, stationId: string, id: string, deviceIds?: Set<string>) {
  return data.stationId === stationId && data.id === id && (deviceIds?.has(id) ?? true);
}

function BindingDialog({
  id,
  path,
  deviceIds,
  catalog,
  trigger,
  close,
  open,
  refresh,
}: {
  id: string;
  path: string;
  deviceIds?: Set<string>;
  catalog: ClassCatalog;
  trigger?: HTMLButtonElement;
  close: () => void;
  open: OpenDevice;
  refresh: (next?: Detail) => void;
}) {
  const { station, role } = useStation();
  const [blocked, setBlocked] = useState(false);
  const detail = useResource<Detail>(role, path);
  const data = detail.data;
  const matched = data && !("deviceIds" in data) && matchesDevice(data, station.id, id, deviceIds);
  return (
    <Dialog
      open
      onOpenChange={(value) => {
        if (!value && !blocked) close();
      }}
    >
      <DialogContent
        className="max-h-[90dvh] grid-cols-1 overflow-y-auto wrap-anywhere sm:max-w-2xl"
        showCloseButton={!blocked}
        onCloseAutoFocus={trigger ? (event) => restoreButtonFocus(trigger, event) : undefined}
      >
        <DialogHeader>
          <DialogTitle>模型分类绑定</DialogTitle>
          <DialogDescription>
            {station.name} · {id}
          </DialogDescription>
        </DialogHeader>
        {!data && <Pending {...detail} />}
        {data && !matched && <Pending error="详情与当前站点或所选记录不匹配" reload={detail.reload} />}
        {!catalog.data && <Pending error={catalog.error} reload={catalog.reload} />}
        {data && matched && catalog.data && (
          <>
            {data.binding ? (
              <BindingPanel
                key={data.binding.version}
                device={data}
                binding={data.binding}
                classes={catalog.data}
                saved={(next) => {
                  detail.replace(next);
                  refresh(next);
                }}
                reload={() => {
                  detail.reload();
                  catalog.reload();
                  refresh();
                }}
                setBlocked={setBlocked}
              />
            ) : (
              <p>当前服务未提供模型分类绑定。</p>
            )}
            <Button
              variant="outline"
              className="justify-self-end"
              disabled={blocked}
              onClick={trigger ? close : () => open(data.id)}
            >
              {trigger ? "返回设备详情" : "查看设备详情"}
            </Button>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function AssetDetails({
  selection,
  standalone,
  root,
  open,
  close,
  locate,
  binding,
  catalog,
  settings,
  refresh,
}: {
  selection: Selection;
  standalone: boolean;
  root: Area;
  open: OpenDevice;
  close: () => void;
  locate: (device: Detail) => void;
  binding: (button?: HTMLButtonElement) => void;
  catalog: ClassCatalog;
  settings: SettingsResource;
  refresh: () => void;
}) {
  const { station: site, role } = useStation();
  const menu = useMenuApplication();
  const showDefects = !standalone || (!menu?.status?.checking && menu?.available.some((item) => item.id === "defects"));
  const [blocked, setBlocked] = useState(false);
  const titles = { model: "设备型号详情", device: "设备台账详情" };
  const isModel = selection.kind === "model";
  const business = useBusinessView();
  const station = { ...site, deviceIds: stationDevices(root) };
  const path = stationPath(station.id, `assets/${isModel ? "models/" : ""}${encodeURIComponent(selection.id)}`);
  const detail = useResource<Model | Detail>(role, selection.kind === "binding" ? null : path);
  const target = bindingTarget(selection);
  // 从详情打开时只叠加分类窗，原页签、滚动区和入口按钮始终保留。
  const bindingDialog = target && (
    <BindingDialog
      id={target.id}
      path={path}
      deviceIds={station.deviceIds}
      catalog={catalog}
      trigger={target.trigger}
      close={target.trigger ? () => binding() : close}
      open={open}
      refresh={(next) => {
        if (target.trigger) {
          if (next) detail.replace(next);
          else detail.reload();
        }
        refresh();
      }}
    />
  );
  if (selection.kind === "binding") return bindingDialog;
  const classes = catalog.data ?? [];
  const data = detail.data;
  const matched =
    data &&
    ("deviceIds" in data
      ? isModel &&
        data.model === selection.id &&
        (!("stationId" in data) || data.stationId === station.id) &&
        matchesModel(
          selection.row,
          data,
          registrationFor(settings.data, station.id, data, "station")?.status === "conflict",
        ) &&
        data.deviceIds.every((id) => station.deviceIds?.has(id) ?? id.startsWith(`${station.id}-`))
      : !isModel && matchesDevice(data, station.id, selection.id, station.deviceIds));
  const content = (
    <>
      {!data && <Pending {...detail} />}
      {data && !matched && <Pending error="详情与当前站点或所选记录不匹配" reload={detail.reload} />}
      {data && matched && "deviceIds" in data && (
        <ModelDetails model={data} open={open} settings={settings} setBlocked={setBlocked} />
      )}
      {data && matched && !("deviceIds" in data) && selection.kind === "device" && (
        <Tabs
          defaultValue={selection.section ?? (standalone ? "components" : "record")}
          className="@container/details min-w-0 gap-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="panel-title min-w-0 wrap-anywhere">
              {standalone ? "告警状态" : `${data.name} · 型号 ${data.model}`}
            </h3>
            <RunState status={data.status} />
          </div>
          {standalone && (
            <DeviceDetails device={data} root={root} locate={locate} classes={classes} binding={binding} standalone />
          )}
          <TabsList
            aria-label="设备台账详情"
            className="grid w-full grid-cols-[repeat(auto-fit,minmax(min(100%,5.5rem),1fr))] gap-1 group-data-horizontal/tabs:h-auto"
          >
            {!standalone && <TabsTrigger value="record">台账资料</TabsTrigger>}
            <TabsTrigger value="components">设备部件</TabsTrigger>
            <TabsTrigger value="parameters">型号参数</TabsTrigger>
            {standalone && <TabsTrigger value="purchase">采购信息</TabsTrigger>}
            <TabsTrigger value="maintenance">{standalone ? "维修信息" : "维修记录"}</TabsTrigger>
            <TabsTrigger value="defects">缺陷记录</TabsTrigger>
          </TabsList>
          {!standalone && (
            <TabsContent value="record" className="grid min-w-0 grid-cols-1 gap-4">
              <DeviceDetails
                device={data}
                root={root}
                locate={locate}
                classes={classes}
                binding={binding}
                standalone={false}
              />
            </TabsContent>
          )}
          <TabsContent value="components" className="min-w-0">
            <DeviceParts device={data} reload={detail.reload} standalone={standalone} />
          </TabsContent>
          <TabsContent value="parameters" className="min-w-0">
            <Parameters parameters={data.parameters} />
          </TabsContent>
          {standalone && (
            <TabsContent value="purchase">
              <PurchaseInfo device={data} />
            </TabsContent>
          )}
          <TabsContent value="maintenance" className="min-w-0">
            {ownsRecords(data.id, data.maintenanceRecords) ? (
              <Maintenance maintenanceRecords={data.maintenanceRecords} />
            ) : (
              <Pending error="维护记录与当前设备不匹配或存在重复编号" reload={detail.reload} />
            )}
          </TabsContent>
          <TabsContent value="defects" className="min-w-0">
            {showDefects ? (
              <DeviceDefects key={data.id} device={data} />
            ) : (
              <Empty>{menu?.status?.checking ? "正在核对本站菜单…" : "当前菜单未提供设备缺陷记录。"}</Empty>
            )}
          </TabsContent>
        </Tabs>
      )}
      {bindingDialog}
    </>
  );
  if (isModel && business === "models") {
    return (
      <PreviewDialog
        title={`查看设备型号 · ${station.name}`}
        onClose={() => {
          if (!blocked) close();
        }}
      >
        <div className="bg-card min-w-0 space-y-4 p-4 wrap-anywhere text-(length:--work-body)">
          {!matched && <p>{selection.id}</p>}
          {content}
          <div className="flex justify-end border-t pt-3">
            <Button variant="outline" disabled={blocked} onClick={close}>
              关闭
            </Button>
          </div>
        </div>
      </PreviewDialog>
    );
  }
  if (standalone) {
    return (
      <LedgerDetail label={selection.id} matched={!!matched} deviceId={blocked ? undefined : selection.id}>
        {content}
      </LedgerDetail>
    );
  }
  return (
    <Dialog
      open
      onOpenChange={(value) => {
        if (!value && !blocked && !target) close();
      }}
    >
      <DialogContent
        className="max-h-[90dvh] grid-cols-1 overflow-y-auto wrap-anywhere sm:max-w-2xl"
        showCloseButton={!blocked}
      >
        <DialogHeader>
          <DialogTitle>{titles[selection.kind]}</DialogTitle>
          <DialogDescription>
            {station.name} · {selection.id}
          </DialogDescription>
        </DialogHeader>
        {content}
      </DialogContent>
    </Dialog>
  );
}
