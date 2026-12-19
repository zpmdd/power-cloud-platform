import { useState } from "react";

import dynamic from "next/dynamic";

import { useStation } from "../_components/scope";
import { useMenuApplication } from "../_components/workspace/menu-application";
import { pageFor } from "../_components/workspace/navigation";
import type { Detail } from "./defects";

const SurveyGallery = dynamic(() => import("./survey-gallery"), {
  loading: () => <p role="status">正在载入影像记录…</p>,
});

export function SurveyEvidence({ item }: { item: Detail }) {
  const menu = useMenuApplication();
  const { station } = useStation();
  const [open, setOpen] = useState(false);
  if (!menu || !pageFor("/dashboard/devices", menu.available) || station.id !== item.stationId) return null;
  if (!item.imageryId || !/^[a-f0-9]{32}$/.test(item.imageryId))
    return <p role="alert">关联影像编号无效，请核对工单。</p>;
  return (
    <details className="rounded-lg border p-3 text-sm" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer font-medium">查看航巡判读及两批原图</summary>
      {open && <SurveyGallery key={item.imageryId} order={item} imageryId={item.imageryId} />}
    </details>
  );
}
