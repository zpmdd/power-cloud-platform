"use client";

import { createContext, type ReactNode, useContext, useMemo, useState } from "react";

import { ChevronRight } from "lucide-react";

import { useMenuWorkspace } from "../workspace/menu-application";
import { pageLabel } from "../workspace/navigation";
import { sidebarSections } from "./sidebar-sections";

type Navigation = ReturnType<typeof sidebarSections> & {
  setDetail: (target?: string) => void;
};
const SectionContext = createContext<Navigation | null>(null);

export function SectionProvider({ children }: { children: ReactNode }) {
  const { current, groups } = useMenuWorkspace();
  const [detail, setDetail] = useState<string>();
  const section = useMemo(() => sidebarSections(groups, current, detail), [groups, current, detail]);
  return <SectionContext.Provider value={{ ...section, setDetail }}>{children}</SectionContext.Provider>;
}

export function useSidebarSections() {
  const section = useContext(SectionContext);
  if (!section) throw new Error("缺少侧栏分区上下文");
  return section;
}

export function Breadcrumbs() {
  const { current, parents } = useSidebarSections();
  const { available } = useMenuWorkspace();
  if (!current) return null;
  const label = pageLabel(current, available);
  const path = [...parents.map((parent) => parent.label), label].join(" › ");
  return (
    <nav className="workbench-path" aria-label="当前路径" title={path}>
      {parents.map((parent) => (
        <span key={parent.id}>
          <span className="truncate">{parent.label}</span>
          <ChevronRight aria-hidden="true" />
        </span>
      ))}
      <strong aria-current="page" className="truncate">
        {label}
      </strong>
    </nav>
  );
}
