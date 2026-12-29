"use client";

import type { ReactNode } from "react";

import { ChevronRight } from "lucide-react";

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
  const related = menu.available.find(
    (item) => item.alternateOf === (page.alternateOf ?? page.id) && !item.id.startsWith("work-"),
  );
  return (
    <BusinessContext.Provider value={view}>
      {children}
      {related && (
        <nav aria-label="相关功能" className="mt-2 flex flex-wrap items-center gap-x-3 text-[max(14px,0.75rem)]">
          <span className="text-muted-foreground">相关功能</span>
          <WorkspaceLink
            prefetch={false}
            href={related.url}
            className="text-primary focus-visible:ring-ring inline-flex min-h-[32px] items-center gap-1 rounded-sm font-medium underline-offset-4 hover:underline focus-visible:ring-2 pointer-coarse:min-h-[44px]"
          >
            {related.title}
            <ChevronRight className="size-[16px]" aria-hidden="true" />
          </WorkspaceLink>
        </nav>
      )}
    </BusinessContext.Provider>
  );
}
