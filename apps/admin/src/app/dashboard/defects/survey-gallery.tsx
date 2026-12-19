import { useResource } from "@/hooks/use-resource";
import { localIdentity, stationPath } from "@/lib/api";

import { useStation } from "../_components/scope";
import { Pending } from "../_components/state";
import { type Overview, validOverview } from "../devices/_imagery/records";
import { Gallery, useOriginals } from "../devices/_imagery/viewer";
import type { Detail } from "./defects";

export function associatedSurvey(data: Overview, order: Pick<Detail, "id" | "stationId" | "deviceId" | "imageryId">) {
  if (!validOverview(data, order.stationId) || data.items.length !== 1 || data.devices.length !== 1) return;
  const [row] = data.items;
  if (
    row.id === order.imageryId &&
    row.deviceId === order.deviceId &&
    row.status === "approved" &&
    row.defectId === order.id
  )
    return row;
}

export default function SurveyGallery({ order, imageryId }: { order: Detail; imageryId: string }) {
  const { role, station, actorId } = useStation();
  const path = stationPath(station.id, `imagery/${imageryId}/evidence`);
  const response = useResource<Overview>(role, path, actorId);
  const data = response.data;
  const row = data && associatedSurvey(data, order);
  const images = useOriginals({ role, stationId: station.id, actorId: localIdentity ? actorId : null }, row);
  if (!data) return <Pending {...response} />;
  const approval = row?.history.at(-1);
  if (!row || approval?.action !== "approve") {
    return <Pending error="影像与本站工单、设备或复核记录不符，已停止加载原图。" reload={response.reload} />;
  }
  return (
    <div className="grid min-w-0 gap-3 pt-3 [overflow-wrap:anywhere]">
      <p className="text-muted-foreground text-xs">
        虚构演练 · 影像单 {row.id} · V{row.version}
      </p>
      <Gallery row={row} data={data} images={images} />
      <p>复核意见 · {approval.note}</p>
    </div>
  );
}
