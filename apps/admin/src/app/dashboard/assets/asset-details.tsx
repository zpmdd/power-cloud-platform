import { MapPin } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import { timestamp } from "@/lib/power";

import { FileButton } from "../_components/controls";
import { useStation } from "../_components/scope";
import { Pending } from "../_components/state";
import { PartTable, RunState } from "./asset-tables";
import { type Area, type Detail, flattenAreas, type Model, positionLabel } from "./assets";

export type Selection = { kind: "device" | "model"; id: string };

function ModelDetails({ model, open }: { model: Model; open: (id: string) => void }) {
  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <h3 className="font-semibold">
          {model.model} · {model.type}
        </h3>
        <p>{model.manufacturer}</p>
      </div>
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

function DeviceDetails({ device, root, locate }: { device: Detail; root: Area; locate: (device: Detail) => void }) {
  const { station } = useStation();
  const areas = flattenAreas(root);
  const path = device.areaPath
    .slice(1)
    .map((id) => areas.find((item) => item.id === id)?.name ?? id)
    .join(" / ");
  const fields = [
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
      <section className="min-w-0 space-y-2">
        <h3 className="panel-title">设备部件 · {device.componentCount} 件</h3>
        <div className="overflow-hidden rounded-lg border">
          <PartTable parts={device.components} />
        </div>
      </section>
      <div className="flex flex-wrap justify-end gap-2">
        {device.attachmentId && (
          <FileButton
            attachment
            path={stationPath(station.id, `attachments/${encodeURIComponent(device.attachmentId)}`)}
            filename={`${device.id}-虚构设备资料.txt`}
          />
        )}
        <Button onClick={() => locate(device)}>
          <MapPin />
          查看位置
        </Button>
      </div>
    </>
  );
}

export function AssetDetails({
  selection,
  root,
  open,
  close,
  locate,
}: {
  selection: Selection;
  root: Area;
  open: (id: string) => void;
  close: () => void;
  locate: (device: Detail) => void;
}) {
  const { station, role } = useStation();
  const isModel = selection.kind === "model";
  const path = stationPath(station.id, `assets/${isModel ? "models/" : ""}${encodeURIComponent(selection.id)}`);
  const detail = useResource<Model | Detail>(role, path);
  const data = detail.data;
  const matched =
    data &&
    ("deviceIds" in data
      ? isModel && data.model === selection.id
      : !isModel && data.stationId === station.id && data.id === selection.id);
  return (
    <Dialog
      open
      onOpenChange={(value) => {
        if (!value) close();
      }}
    >
      <DialogContent className="max-h-[90dvh] grid-cols-1 overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{isModel ? "设备型号详情" : "设备台账详情"}</DialogTitle>
          <DialogDescription>
            {station.name} · {selection.id}
          </DialogDescription>
        </DialogHeader>
        {!data && <Pending {...detail} />}
        {data && !matched && <Pending error="详情与当前站点或所选记录不匹配" reload={detail.reload} />}
        {data &&
          matched &&
          ("deviceIds" in data ? (
            <ModelDetails model={data} open={open} />
          ) : (
            <DeviceDetails device={data} root={root} locate={locate} />
          ))}
      </DialogContent>
    </Dialog>
  );
}
