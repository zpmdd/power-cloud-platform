import { History } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { useResource } from "@/hooks/use-resource";
import { roles, type Station, timestamp } from "@/lib/power";

import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import {
  type Asset,
  type Point,
  type PositionEntry,
  pointLabel,
  positionActions,
  positionHistoryPath,
  validPositionHistory,
} from "./assets";

function pointState(point: Point | null, locked: boolean) {
  return `${point ? pointLabel(point) : "未标注"} · ${locked ? "已锁定" : "未锁定"}`;
}

export function PositionEntries({ rows }: { rows: PositionEntry[] }) {
  if (!rows.length) return <Empty>暂无标注变更记录</Empty>;
  return (
    <ol className="divide-y text-(length:--work-body)">
      {rows.map((row) => (
        <li key={row.version} className="space-y-1 py-3 wrap-anywhere first:pt-0">
          <p className="font-medium">
            {positionActions[row.action]} · V{row.beforeVersion} → V{row.version}
          </p>
          <p>
            {row.deviceName} · {row.deviceId} · {row.areaName}（{row.areaId}）
          </p>
          <p className="tabular-nums">变更前　{pointState(row.beforePosition, row.beforeLocked)}</p>
          <p className="tabular-nums">变更后　{pointState(row.position, row.locked)}</p>
          {row.action === "clear" && <p className="whitespace-pre-wrap">清除原因　{row.reason ?? "未填写"}</p>}
          <p className="text-muted-foreground text-(length:--work-note)">
            {roles[row.role].name} · {timestamp(row.at)}（东八区）
          </p>
        </li>
      ))}
    </ol>
  );
}

export function PositionHistoryHeader({
  station,
  asset,
}: {
  station: Pick<Station, "id" | "name">;
  asset: Pick<Asset, "id" | "name">;
}) {
  return (
    <DialogHeader>
      <DialogTitle>标注变更履历</DialogTitle>
      <DialogDescription className="flex flex-wrap gap-x-5 gap-y-1">
        <span className="flex min-w-0 flex-wrap gap-x-2">
          <span>{station.name}</span>
          <span>站号&nbsp;{station.id}</span>
        </span>
        <span className="flex min-w-0 flex-wrap gap-x-2">
          <span>{asset.name}</span>
          <span>设备编号&nbsp;{asset.id}</span>
        </span>
        <span className="basis-full">仅含相对位置和锁定记录。</span>
      </DialogDescription>
    </DialogHeader>
  );
}

function HistoryContent({ asset }: { asset: Asset }) {
  const { role, station } = useStation();
  const current = station.id === asset.stationId;
  const { data, error, reload } = useResource<PositionEntry[]>(role, current ? positionHistoryPath(asset) : null);
  const mismatch = !current || (data !== undefined && !validPositionHistory(asset, data));
  return (
    <>
      <PositionHistoryHeader station={station} asset={asset} />
      {mismatch && <p role="alert">标注履历与本站设备或位置版本不符，请关闭并刷新核对。</p>}
      {!mismatch && !data && <Pending error={error} reload={reload} />}
      {!mismatch && data && data.length > 0 && data[0].version !== asset.version && (
        <p role="status">
          图面为 V{asset.version}，最新留版为 V{data[0].version}，请刷新核对。
        </p>
      )}
      {!mismatch && data && <PositionEntries rows={data} />}
    </>
  );
}

export function PositionHistory({ asset, disabled }: { asset: Asset; disabled: boolean }) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline" disabled={disabled}>
          <History /> 标注履历
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] grid-cols-1 overflow-y-auto sm:max-w-xl">
        <HistoryContent asset={asset} />
      </DialogContent>
    </Dialog>
  );
}
