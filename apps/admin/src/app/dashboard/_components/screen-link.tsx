import { Monitor } from "lucide-react";

import { Button } from "@/components/ui/button";
import { localIdentity } from "@/lib/api";
import type { DeviceDetail, Role, Station } from "@/lib/power";

type Props = {
  role: Role;
  site: Pick<Station, "id" | "name">;
  month: string;
  device?: Pick<DeviceDetail, "id" | "name" | "stationId">;
};

export function screenHref({ role, site, month, device }: Props, local: boolean, accountScreen: boolean) {
  if (role !== "manager" || (local && !accountScreen)) return null;
  if (!site.id || /\s/.test(site.id) || !/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(month)) return null;
  // 大屏独立登录和核对站点。地址只传定位信息。
  const query = new URLSearchParams({ station: site.id, month });
  if (device) {
    const prefix = `${site.id}-`;
    if (device.stationId !== site.id || !device.id.startsWith(prefix) || device.id === prefix || /\s/.test(device.id))
      return null;
    query.set("device", device.id);
  }
  return `http://127.0.0.1:${local ? 3102 : 5173}/?${query}`;
}

export function ScreenLink(props: Props) {
  const href = screenHref(props, localIdentity, process.env.NEXT_PUBLIC_ACCOUNT_SCREEN === "1");
  if (!href) return null;
  const { site, month, device } = props;
  const label = device ? `在大屏定位${device.name}（${device.id}）` : `打开${site.name}大屏`;
  return (
    <Button asChild size={device ? "sm" : "default"} variant="outline">
      <a
        href={href}
        rel="noopener noreferrer"
        target="_blank"
        aria-label={localIdentity ? label + "，需单独登录" : label}
        title={[site.name, month, device?.id, localIdentity && "使用管理者账号单独登录"].filter(Boolean).join(" · ")}
      >
        <Monitor />
        {device ? "大屏定位" : "电站大屏"}
      </a>
    </Button>
  );
}
