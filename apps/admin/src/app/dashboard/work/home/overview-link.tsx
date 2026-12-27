import type { ComponentProps } from "react";

import { ArrowUpRight } from "lucide-react";

import { useStation } from "../../_components/scope";
import { type BusinessView, businessHref, findBusiness } from "../../_components/workspace/business";
import { useMenuApplication } from "../../_components/workspace/menu-application";
import { pageFor } from "../../_components/workspace/navigation";
import { WorkspaceLink } from "../../_components/workspace/workspace";
import { overviewOperationsHref, requestOverviewStation } from "../../assets/overview-station";

type Props = Pick<ComponentProps<"a">, "onKeyDown" | "onBlur"> & { view: BusinessView; label?: string };

export function OverviewLink({ view, label, ...events }: Props) {
  const menu = useMenuApplication();
  const { hiddenPages, station, stations } = useStation();
  const entry = findBusiness(view);
  if (!menu || menu.status?.checking || !entry || hiddenPages?.includes(entry.section) || hiddenPages?.includes(view))
    return label ?? null;
  // 定制菜单可能只保留原设备入口。按实际名称和地址跳转。
  const page =
    pageFor(businessHref(view), menu.available) ??
    (view === "operations" ? menu.available.find((item) => item.id === "assets") : undefined);
  if (!page) return label ?? null;
  const fromCard = view === "operations" && page.url === businessHref(view);
  return (
    <WorkspaceLink
      {...events}
      href={fromCard ? overviewOperationsHref : page.url}
      onNavigate={fromCard ? () => requestOverviewStation(stations, station.id) : undefined}
      prefetch={false}
      aria-label={label ? `${label}，查看${page.title}` : page.title}
      title={page.title}
    >
      {label ?? page.title}
      <ArrowUpRight />
    </WorkspaceLink>
  );
}
