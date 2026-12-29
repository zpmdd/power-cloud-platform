import { RefreshCw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";

import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { useMenuApplication } from "../_components/workspace/menu-application";
import { capacity, type SiteProfile, statusNames } from "../stations/profile";
import { ProfileFacts } from "../stations/profile-dialog";
import { authorizedProfile } from "../stations/trial-station";

export function StationBasics() {
  const { station, role } = useStation();
  const menu = useMenuApplication();
  const visible = !menu?.status?.checking && menu?.available.some((item) => item.id === "stations");
  const resource = useResource<SiteProfile>(role, visible ? stationPath(station.id, "sites") : null);
  if (!visible) return <Empty>{menu?.status?.checking ? "正在核对本站菜单…" : "当前菜单未提供站点档案。"}</Empty>;
  const profile = resource.data;
  if (!profile) return <Pending {...resource} />;
  if (!authorizedProfile(station, profile)) {
    return <Pending error="档案与当前站点不符，请重新读取。" reload={resource.reload} />;
  }
  return (
    <section className="min-w-0 space-y-4 p-4 wrap-anywhere text-(length:--work-body)" aria-label="本站基础数据">
      <div className="flex flex-wrap items-center gap-2 border-b pb-3">
        <h2 className="panel-title mr-auto [overflow-wrap:anywhere]">{profile.name} · 基础数据</h2>
        <span className="text-muted-foreground text-(length:--work-note)">
          虚构档案 · {statusNames[profile.status]} · V{profile.version}
        </span>
        <Button
          size="icon-sm"
          variant="outline"
          title="刷新本站档案"
          aria-label="刷新本站档案"
          onClick={resource.reload}
        >
          <RefreshCw />
        </Button>
      </div>
      <p className="tabular-nums">
        装机容量 {capacity(profile.capacityMW)} MW · 设备 {profile.deviceCount} 台
      </p>
      <ProfileFacts profile={profile} />
      {profile.description && <p className="[overflow-wrap:anywhere] whitespace-pre-wrap">{profile.description}</p>}
    </section>
  );
}
