"use client";

import type { ReactNode } from "react";

import { Empty } from "../_components/state";
import { type BusinessView, businessHref, homeHref } from "../_components/workspace/business";
import { BusinessContext } from "../_components/workspace/business-view";
import { useMenuApplication } from "../_components/workspace/menu-application";
import { pageFor } from "../_components/workspace/navigation";
import { WorkspaceLink } from "../_components/workspace/workspace";

export function BusinessBody({ view, children }: { view: BusinessView; children: ReactNode }) {
  const menu = useMenuApplication();
  if (!menu || (menu.key && !menu.status) || (menu.status?.checking && !menu.status.layout)) {
    return <Empty>正在读取本站菜单…</Empty>;
  }
  const page = pageFor(businessHref(view), menu.available);
  if (!page) {
    return (
      <Empty>
        当前菜单中没有这个入口。
        <WorkspaceLink className="text-primary underline underline-offset-4" href={homeHref}>
          返回首页
        </WorkspaceLink>
      </Empty>
    );
  }
  return <BusinessContext.Provider value={view}>{children}</BusinessContext.Provider>;
}
