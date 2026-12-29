import type { ComponentProps } from "react";

import { ArrowUpRight } from "lucide-react";

import { useStation } from "../../_components/scope";
import { type BusinessView, businessHref, findBusiness } from "../../_components/workspace/business";
import { useMenuApplication } from "../../_components/workspace/menu-application";
import { pageFor } from "../../_components/workspace/navigation";
import { WorkspaceLink } from "../../_components/workspace/workspace";
import { overviewOperationsHref, requestOverviewStation } from "../../assets/overview-station";

type Props = Pick<ComponentProps<"a">, "onKeyDown" | "onBlur"> & {
  view: BusinessView;
  label?: string;
  showReportScope?: boolean;
};

export function overviewLinkContent(view: BusinessView, title: string, label?: string, showReportScope = false) {
  if (view === "execution" && label) {
    const hint = "统计页初始显示全年生产任务，可切换至巡检";
    return {
      name: `${label}，查看${title}。${hint}`,
      content: (
        <span>
          {label}
          <small className="block text-balance">默认全年生产 · 可切巡检</small>
        </span>
      ),
    };
  }
  if (view !== "generation-month" && view !== "generation-year")
    return { name: label ? `${label}，查看${title}` : title, content: label ?? title };
  const action = view === "generation-month" ? "查看上网月报" : "查看上网年报";
  const scope = showReportScope ? "报表默认全部可见电站" : undefined;
  return {
    name: [label, action, title, scope].filter(Boolean).join("，"),
    content: (
      <span>
        {label} <small className="inline-block">{action}</small>
        {scope && <small className="block">{scope}</small>}
      </span>
    ),
  };
}

export function OverviewLink({ view, label, showReportScope, ...events }: Props) {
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
  const { content, name } = overviewLinkContent(view, page.title, label, showReportScope);
  return (
    <WorkspaceLink
      {...events}
      href={fromCard ? overviewOperationsHref : page.url}
      onNavigate={fromCard ? () => requestOverviewStation(stations, station.id) : undefined}
      prefetch={false}
      aria-label={name}
      title={page.title}
    >
      {content}
      <ArrowUpRight />
    </WorkspaceLink>
  );
}
