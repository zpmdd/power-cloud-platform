"use client";

import { createContext, type ReactNode, useContext, useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { useSidebar } from "@/components/ui/sidebar";
import { usePreferencesStore } from "@/stores/preferences/preferences-provider";

import { useScope } from "../scope";
import { useMenuWorkspace } from "../workspace/menu-application";
import { sidebarSections } from "./sidebar-sections";

type Navigation = ReturnType<typeof sidebarSections> & {
  select: (label: string) => void;
  setDetail: (target?: string) => void;
};
const SectionContext = createContext<Navigation | null>(null);

export function SectionProvider({ children }: { children: ReactNode }) {
  const { current, groups, path } = useMenuWorkspace();
  const { stationId, role, actorId } = useScope();
  const [detail, setDetail] = useState<string>();
  const scope = JSON.stringify([stationId, role, actorId, path, detail]);
  const [preview, setPreview] = useState<{ scope: string; label: string } | null>(null);
  const section = useMemo(
    () => sidebarSections(groups, current, preview?.label, detail),
    [groups, current, preview, detail],
  );

  // 分区只切换左栏。实际换页、换站、换身份或应用定制菜单后重新跟随工作台。
  if (preview && (preview.scope !== scope || !section.labels.includes(preview.label))) setPreview(null);

  return (
    <SectionContext.Provider value={{ ...section, setDetail, select: (label) => setPreview({ scope, label }) }}>
      {children}
    </SectionContext.Provider>
  );
}

export function useSidebarSections() {
  const section = useContext(SectionContext);
  if (!section) throw new Error("缺少侧栏分区上下文");
  return section;
}

export function SectionNavigation() {
  const { labels, selected, select } = useSidebarSections();
  const { isMobile, open, setOpen, setOpenMobile } = useSidebar();
  const collapsible = usePreferencesStore((state) => state.values.sidebar_collapsible);
  if (!labels.length) return null;

  return (
    <nav
      aria-label="功能分区"
      className="order-last flex h-10 w-full items-center justify-around @sm/toolbar:justify-start @5xl/toolbar:order-none @5xl/toolbar:h-12 @5xl/toolbar:w-auto"
    >
      {labels.map((label) => (
        <Button
          key={label}
          type="button"
          variant="ghost"
          className="text-muted-foreground h-full rounded-none border-0 border-b-2 px-1.5 text-[0.8125rem] focus-visible:ring-inset aria-pressed:border-(--series-primary) aria-pressed:text-(--series-primary) @sm/toolbar:px-3 @sm/toolbar:text-sm"
          aria-pressed={selected === label}
          onClick={() => {
            select(label);
            if (isMobile) setOpenMobile(true);
            else if (!open && collapsible === "offcanvas") setOpen(true);
          }}
        >
          {label}
        </Button>
      ))}
    </nav>
  );
}
