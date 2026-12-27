import { useStation } from "../_components/scope";
import { useMenuApplication } from "../_components/workspace/menu-application";
import { pageFor } from "../_components/workspace/navigation";
import type { OrderDetail as Detail } from "./defects";

export function SurveyEvidence({ item }: { item: Detail }) {
  const menu = useMenuApplication();
  const { station } = useStation();
  if (!menu || !pageFor("/dashboard/devices", menu.available) || station.id !== item.stationId) return null;
  return <p className="text-muted-foreground text-sm">本单保留历史影像关联，航巡页面暂未开放。</p>;
}
