import { useState } from "react";

import { Layers, MapPin } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import { timestamp } from "@/lib/power";

import { FileButton } from "../_components/controls";
import { useStation } from "../_components/scope";
import { Pending } from "../_components/state";
import { PartTable, RunState } from "./asset-tables";
import {
  type Area,
  type Detail,
  flattenAreas,
  type Model,
  type ModelClass,
  positionLabel,
  type Specifications,
} from "./assets";
import { BindingPanel } from "./binding-panel";
import { DeviceDefects } from "./device-defects";

export type Selection = { kind: "device" | "binding"; id: string } | { kind: "model"; id: string; row: Model };

function matchesModel(row: Model, detail: Model) {
  // The list may be filtered to one area. Details include all devices of this model at the station.
  if (!Array.isArray(row.deviceIds) || !Array.isArray(detail.deviceIds)) return false;
  const associated = new Set(detail.deviceIds);
  return (
    row.model === detail.model &&
    row.type === detail.type &&
    row.manufacturer === detail.manufacturer &&
    row.deviceCount === row.deviceIds.length &&
    new Set(row.deviceIds).size === row.deviceCount &&
    detail.deviceIds.length === associated.size &&
    detail.deviceCount === associated.size &&
    detail.deviceIds.every((id) => typeof id === "string" && id.trim().length > 0) &&
    row.deviceIds.every((id) => associated.has(id)) &&
    !detail.maintenanceRecords?.some((entry) => !associated.has(entry.deviceId))
  );
}

function stationDevices(root: Area) {
  const areas = flattenAreas(root);
  if (areas.every((area) => area.deviceIds === undefined)) return undefined;
  return new Set(areas.flatMap((area) => area.deviceIds ?? []));
}

function SpecificationsView({ parameters, maintenanceRecords }: Specifications) {
  return (
    <>
      <section className="min-w-0 space-y-2">
        <h3 className="panel-title">型号参数</h3>
        {parameters?.length ? (
          <div className="overflow-x-auto rounded-lg border">
            <table aria-label="型号参数" className="data-table">
              <thead>
                <tr>
                  <th>参数名称</th>
                  <th className="text-right">数值</th>
                  <th>单位</th>
                </tr>
              </thead>
              <tbody>
                {parameters.map((parameter) => (
                  <tr key={parameter.name}>
                    <td>{parameter.name}</td>
                    <td className="text-right">{parameter.value}</td>
                    <td>{parameter.unit || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-muted-foreground">{parameters ? "暂无型号参数" : "当前服务未提供型号参数"}</p>
        )}
      </section>
      <section className="min-w-0 space-y-2">
        <h3 className="panel-title">维护记录</h3>
        {maintenanceRecords?.length ? (
          <ol className="divide-y rounded-lg border px-3">
            {maintenanceRecords.map((entry) => (
              <li key={entry.id} className="space-y-1 py-2 [overflow-wrap:anywhere]">
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <span className="font-medium">{entry.title}</span>
                  <span className="text-muted-foreground text-xs">
                    {entry.deviceId} · {timestamp(entry.at)}
                  </span>
                </div>
                <p className="text-muted-foreground">{entry.result}</p>
              </li>
            ))}
          </ol>
        ) : (
          <p className="text-muted-foreground">{maintenanceRecords ? "暂无维护记录" : "当前服务未提供维护记录"}</p>
        )}
      </section>
    </>
  );
}

function ModelDetails({ model, open }: { model: Model; open: (id: string) => void }) {
  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <h3 className="font-semibold">
          {model.model} · {model.type}
        </h3>
        <p>{model.manufacturer}</p>
      </div>
      <SpecificationsView {...model} />
      <h3 className="panel-title border-t pt-4">全站关联设备 · {model.deviceCount} 台</h3>
      <div className="flex flex-wrap gap-2">
        {model.deviceIds.map((id) => (
          <Button variant="outline" key={id} onClick={() => open(id)}>
            {id} · 查看台账
          </Button>
        ))}
      </div>
    </div>
  );
}

function DeviceDetails({
  device,
  root,
  locate,
  classes,
  binding,
}: {
  device: Detail;
  root: Area;
  locate: (device: Detail) => void;
  classes: ModelClass[];
  binding: (id: string) => void;
}) {
  const { station } = useStation();
  const areas = flattenAreas(root);
  const path = device.areaPath
    .slice(1)
    .map((id) => areas.find((item) => item.id === id)?.name ?? id)
    .join(" / ");
  const fields = [
    ["间隔编码", device.bayCode ?? "—"],
    [
      "模型分类",
      classes.find((item) => item.id === device.binding?.modelClassId)?.name ?? device.binding?.modelClassId ?? "—",
    ],
    ["设备类型", device.type],
    ["设备型号", device.model],
    ["所属区域", path || root.name],
    ["设备厂家", device.manufacturer],
    ["站内相对位置", device.marked ? positionLabel(device) + (device.locked ? " · 已锁定" : " · 未锁定") : "未标注"],
    ["标注更新时间", device.updatedAt ? timestamp(device.updatedAt) : "—"],
  ];
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 border-y py-3">
        <h3 className="panel-title">
          {device.name} · {device.id}
        </h3>
        <RunState status={device.status} />
      </div>
      <dl className="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2">
        {fields.map(([label, value]) => (
          <div key={label} className="space-y-1">
            <dt className="text-muted-foreground text-xs">{label}</dt>
            <dd className="[overflow-wrap:anywhere]">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-wrap gap-2">
        {device.binding && (
          <Button variant="outline" onClick={() => binding(device.id)}>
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
      <section className="min-w-0 space-y-2">
        <h3 className="panel-title">设备部件 · {device.componentCount} 件</h3>
        <div className="overflow-hidden rounded-lg border">
          <PartTable parts={device.components} />
        </div>
      </section>
      <SpecificationsView {...device} />
    </>
  );
}

export function AssetDetails({
  selection,
  root,
  open,
  close,
  locate,
  binding,
  catalog,
  refresh,
}: {
  selection: Selection;
  root: Area;
  open: (id: string) => void;
  close: () => void;
  locate: (device: Detail) => void;
  binding: (id: string) => void;
  catalog: { data?: ModelClass[]; error?: string; reload: () => void };
  refresh: () => void;
}) {
  const { station: site, role } = useStation();
  const [saving, setSaving] = useState(false);
  const titles = { model: "设备型号详情", device: "设备台账详情", binding: "模型分类绑定" };
  const isModel = selection.kind === "model";
  const station = { ...site, deviceIds: isModel ? stationDevices(root) : undefined };
  const path = stationPath(station.id, `assets/${isModel ? "models/" : ""}${encodeURIComponent(selection.id)}`);
  const detail = useResource<Model | Detail>(role, path);
  const classes = catalog.data ?? [];
  const data = detail.data;
  const matched =
    data &&
    ("deviceIds" in data
      ? isModel &&
        data.model === selection.id &&
        matchesModel(selection.row, data) &&
        data.deviceIds.every((id) => station.deviceIds?.has(id) ?? id.startsWith(`${station.id}-`))
      : !isModel && data.stationId === station.id && data.id === selection.id);
  return (
    <Dialog
      open
      onOpenChange={(value) => {
        if (!value && !saving) close();
      }}
    >
      <DialogContent className="max-h-[90dvh] grid-cols-1 overflow-y-auto sm:max-w-xl" showCloseButton={!saving}>
        <DialogHeader>
          <DialogTitle>{titles[selection.kind]}</DialogTitle>
          <DialogDescription>
            {station.name} · {selection.id}
          </DialogDescription>
        </DialogHeader>
        {!data && <Pending {...detail} />}
        {data && !matched && <Pending error="详情与当前站点或所选记录不匹配" reload={detail.reload} />}
        {data && matched && "deviceIds" in data && <ModelDetails model={data} open={open} />}
        {data && matched && "components" in data && selection.kind === "device" && (
          <Tabs defaultValue="record" className="min-w-0 gap-4">
            <TabsList aria-label="设备台账详情">
              <TabsTrigger value="record">台账资料</TabsTrigger>
              <TabsTrigger value="defects">缺陷记录</TabsTrigger>
            </TabsList>
            <TabsContent value="record" className="grid min-w-0 grid-cols-1 gap-4">
              <DeviceDetails device={data} root={root} locate={locate} classes={classes} binding={binding} />
            </TabsContent>
            <TabsContent value="defects" className="min-w-0">
              <DeviceDefects key={data.id} device={data} />
            </TabsContent>
          </Tabs>
        )}
        {selection.kind === "binding" && !catalog.data && <Pending error={catalog.error} reload={catalog.reload} />}
        {data && matched && "components" in data && selection.kind === "binding" && catalog.data && (
          <>
            {data.binding ? (
              <BindingPanel
                key={data.binding.version}
                device={data}
                binding={data.binding}
                classes={classes}
                saved={(next) => {
                  detail.replace(next);
                  refresh();
                }}
                reload={() => {
                  detail.reload();
                  refresh();
                }}
                setSaving={setSaving}
              />
            ) : (
              <p>当前服务未提供模型分类绑定。</p>
            )}
            <Button variant="outline" className="justify-self-end" disabled={saving} onClick={() => open(data.id)}>
              查看设备详情
            </Button>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
