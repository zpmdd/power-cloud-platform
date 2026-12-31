"use client";

import { useLayoutEffect, useRef, useState } from "react";

import {
  CalendarDays,
  ChartColumn,
  ChevronRight,
  ClipboardList,
  Factory,
  FolderTree,
  Gauge,
  type LucideIcon,
  ShieldCheck,
  TriangleAlert,
  UsersRound,
  Wrench,
} from "lucide-react";

import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { SidebarContent, useSidebar } from "@/components/ui/sidebar";

import { useMenuWorkspace } from "../workspace/menu-application";
import type { Page } from "../workspace/navigation";
import { WorkspaceLink } from "../workspace/workspace";
import { useSidebarSections } from "./section-navigation";
import styles from "./sidebar.module.css";
import { resizeOffset } from "./sidebar-scroll";
import { type Directory, expandPath } from "./sidebar-sections";

const icons: Record<string, LucideIcon> = {
  "work-operations": Wrench,
  "work-system": UsersRound,
  "work-production-models": Factory,
  "work-production-power": Gauge,
  "work-production-plans": ClipboardList,
  "work-production-tasks": CalendarDays,
  "work-production-defects": TriangleAlert,
  "work-production-reports": ChartColumn,
  "work-production-safety": ShieldCheck,
  power: Gauge,
  inspection: ClipboardList,
  assets: Factory,
  quality: Wrench,
  safety: ShieldCheck,
  system: UsersRound,
};

function revealHeading(scroller: HTMLElement, heading: HTMLButtonElement) {
  const { top, bottom } = scroller.getBoundingClientRect();
  const box = heading.getBoundingClientRect();
  // 展开时尽量也露出首项。空间不足先保住组头，避免滚动工作台正文。
  const end = heading.nextElementSibling?.querySelector("a, button")?.getBoundingClientRect().bottom ?? box.bottom;
  const delta = Math.min(box.top - top, Math.max(0, end - bottom));
  if (delta) scroller.scrollTop += delta;
}

export function NavMain() {
  const { path, folded, toggleGroup } = useMenuWorkspace();
  const { home, current, roots, parents } = useSidebarSections();
  const { open, setOpenMobile, isMobile } = useSidebar();
  const compact = !open && !isMobile;
  const menu = useRef<HTMLElement>(null);
  const toggled = useRef<HTMLButtonElement | null>(null);
  const previous = useRef<{ location: string; compact: boolean } | null>(null);
  const [popup, setPopup] = useState<string>();
  const location = JSON.stringify([path, current?.url, ...parents.map(({ id }) => id)]);
  const [tree, setTree] = useState(() => ({
    location,
    compact,
    expanded: expandPath([], parents),
  }));
  if (tree.location !== location || tree.compact !== compact) {
    const expanded = tree.location === location ? tree.expanded : expandPath(tree.expanded, parents);
    setTree({ location, compact, expanded });
    setPopup(undefined);
  }

  useLayoutEffect(() => {
    const nav = menu.current;
    const scroller = nav?.parentElement;
    if (!nav || !scroller) return;
    const target = nav.querySelector<HTMLElement>('[data-selected="true"]');
    const heading = toggled.current;
    toggled.current = null;
    const changed = previous.current?.location !== tree.location || previous.current.compact !== tree.compact;
    previous.current = { location: tree.location, compact: tree.compact };
    if (heading && nav.contains(heading)) {
      revealHeading(scroller, heading);
    } else if (changed && target) {
      const { top, bottom } = scroller.getBoundingClientRect();
      const box = target.getBoundingClientRect();
      if (box.top < top || box.bottom > bottom) {
        scroller.scrollTop += box.top - top - Math.max(0, (scroller.clientHeight - box.height) / 2);
      }
    }
    let height = scroller.clientHeight;
    const observer = new ResizeObserver(() => {
      const focus = nav.ownerDocument.activeElement;
      const focused = focus && nav.contains(focus) ? focus.getBoundingClientRect() : undefined;
      const delta = resizeOffset(height, scroller.getBoundingClientRect(), focused, target?.getBoundingClientRect());
      if (delta) scroller.scrollTop += delta;
      height = scroller.clientHeight;
    });
    observer.observe(scroller);
    return () => observer.disconnect();
  }, [tree]);

  function entry(node: Page) {
    const selected = node.url === current?.url;
    return (
      <WorkspaceLink
        key={node.id}
        href={node.url}
        className={styles.target}
        aria-current={selected ? "page" : undefined}
        data-selected={selected}
        title={node.title}
        onNavigate={() => {
          setPopup(undefined);
          setOpenMobile(false);
        }}
      >
        {node.title}
      </WorkspaceLink>
    );
  }

  function directory(node: Directory) {
    const { id } = node;
    const Icon = icons[id] ?? FolderTree;
    const active = parents.some((parent) => parent.id === id);
    const expanded = tree.expanded.includes(id) || (id === "work-operations" && !folded.includes(id));
    const children = () => <div className={styles.children}>{node.children.map(entry)}</div>;
    if (compact) {
      return (
        <Popover key={id} open={popup === id} onOpenChange={(show) => setPopup(show ? id : undefined)}>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label={node.label}
              title={node.label}
              className={styles.compact}
              data-selected={active}
              aria-current={active ? "location" : undefined}
            >
              <Icon aria-hidden="true" />
            </button>
          </PopoverTrigger>
          <PopoverContent
            side="right"
            align="start"
            collisionPadding={8}
            sideOffset={12}
            aria-label={node.label}
            className={styles.flyout}
          >
            <PopoverTitle>{node.label}</PopoverTitle>
            {children()}
          </PopoverContent>
        </Popover>
      );
    }
    return (
      <div key={id} className={styles.group}>
        <button
          type="button"
          className={styles.heading}
          data-selected={active && !expanded}
          data-path={active}
          aria-expanded={expanded}
          aria-current={active && !expanded ? "location" : undefined}
          onClick={(event) => {
            toggled.current = event.currentTarget;
            setTree({
              ...tree,
              expanded: expanded ? tree.expanded.filter((item) => item !== id) : [...tree.expanded, id],
            });
            if (expanded !== folded.includes(id)) toggleGroup(id);
          }}
        >
          <Icon aria-hidden="true" />
          <span>{node.label}</span>
          <ChevronRight aria-hidden="true" className={styles.arrow} />
        </button>
        {expanded && children()}
      </div>
    );
  }

  return (
    <SidebarContent className={`${styles.section} overflow-x-hidden! overflow-y-auto!`}>
      <nav ref={menu} className={styles.menu} aria-label="工作台导航">
        {!compact && home && entry(home)}
        {roots.map(directory)}
        {!compact && !roots.length && (
          <span role="status" className="text-muted-foreground block p-2 text-xs [overflow-wrap:anywhere]">
            {home ? "当前导航仅有首页" : "正在核对本机导航…"}
          </span>
        )}
      </nav>
    </SidebarContent>
  );
}
