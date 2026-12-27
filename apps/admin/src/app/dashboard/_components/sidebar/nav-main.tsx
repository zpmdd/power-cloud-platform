"use client";
import { useLayoutEffect, useMemo, useRef, useState } from "react";

import { ChevronDown } from "lucide-react";

import { useSidebar } from "@/components/ui/sidebar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

import { useMenuWorkspace } from "../workspace/menu-application";
import { WorkspaceLink } from "../workspace/workspace";
import { useSidebarSections } from "./section-navigation";
import styles from "./sidebar.module.css";
import { type Bounds, resizeOffset } from "./sidebar-scroll";
import { foldedSiblingAfterOpen, sidebarRows } from "./sidebar-sections";

function shift(row: Bounds | undefined, offset: number) {
  return row && { top: row.top + offset, bottom: row.bottom + offset };
}

function revealHeading(scroller: HTMLElement, heading: HTMLButtonElement) {
  const { top, bottom } = scroller.getBoundingClientRect();
  const box = heading.getBoundingClientRect();
  // 展开时尽量也露出首项。空间不足先保住组头，避免滚动工作台正文。
  const end = heading.nextElementSibling?.getBoundingClientRect().bottom ?? box.bottom;
  const delta = Math.min(box.top - top, Math.max(0, end - bottom));
  if (delta) scroller.scrollTop += delta;
}

// 跟随实际容器宽度，浮动侧栏在展开状态下也可能只显示图标。
function iconOnly(menu: HTMLElement | null) {
  const width = menu?.parentElement?.getBoundingClientRect().width ?? 0;
  return width > 0 && width < 115;
}

export function NavMain() {
  const { folded, toggleGroup, groups: allGroups } = useMenuWorkspace();
  const { current, groups, selected } = useSidebarSections();
  const [expanded, setExpanded] = useState<string[]>([]);
  const [foldedSibling, setFoldedSibling] = useState<string>();
  const rows = useMemo(
    () => sidebarRows(groups, current, folded, expanded, foldedSibling),
    [groups, current, folded, expanded, foldedSibling],
  );
  const { setOpenMobile, isMobile } = useSidebar();
  const menu = useRef<HTMLElement>(null);
  const marker = useRef<HTMLDivElement>(null);
  const toggled = useRef<HTMLButtonElement | null>(null);
  const previous = useRef<{ section?: string; url?: string; target: HTMLElement | null } | null>(null);
  const [hint, setHint] = useState<string>();

  // Keep one indicator mounted so a new destination can interrupt an in-flight transition.
  useLayoutEffect(() => {
    const nav = menu.current;
    const mark = marker.current;
    if (!nav || !mark) return;
    const target = nav.querySelector<HTMLElement>('[data-selected="true"]');
    const scroller = nav.parentElement;
    if (scroller && previous.current?.section !== selected) scroller.scrollTop = 0;
    const heading = toggled.current;
    toggled.current = null;
    const changed = previous.current?.url !== current?.url;
    if (scroller && heading && !changed && nav.contains(heading)) {
      revealHeading(scroller, heading);
    } else if (scroller && target && (changed || previous.current?.target !== target)) {
      const { top, bottom } = scroller.getBoundingClientRect();
      const box = target.getBoundingClientRect();
      if (box.top < top || box.bottom > bottom) {
        scroller.scrollTop += box.top - top - Math.max(0, (scroller.clientHeight - box.height) / 2);
      }
    }
    previous.current = { section: selected, url: current?.url, target };
    let icons = iconOnly(nav);
    let row: Bounds | undefined;
    let focusRow: Bounds | undefined;
    function rememberFocus() {
      const focus = nav?.ownerDocument.activeElement;
      focusRow =
        focus && nav?.contains(focus)
          ? shift(focus.getBoundingClientRect(), -nav.getBoundingClientRect().top)
          : undefined;
    }
    nav.addEventListener("focusin", rememberFocus);
    function place() {
      if (!nav || !mark) return;
      rememberFocus();
      const a = nav.getBoundingClientRect();
      // 组头按 id 挂载，移除时丢弃提示，同一节点重排时保留。
      setHint((id) => (id && icons && rows.some((entry) => entry.id === id) ? id : undefined));
      if (!target) return;
      const b = target.getBoundingClientRect();
      row = { top: b.top - a.top, bottom: b.bottom - a.top };
      mark.style.height = `${b.height}px`;
      mark.style.transform = `translate3d(0,${row.top}px,0)`;
    }
    // 首次先定位再显示，避免从导航顶部滑过其他菜单。
    place();
    mark.hidden = !target;
    let height = scroller?.getBoundingClientRect().height ?? 0;
    const observer = new ResizeObserver(() => {
      if (scroller) {
        const view = scroller.getBoundingClientRect();
        const nextIcons = iconOnly(nav);
        if (view.height < height || nextIcons !== icons) {
          const focus = nav.ownerDocument.activeElement;
          const focused = focus && nav.contains(focus) ? focus.getBoundingClientRect() : undefined;
          // 图标和文字模式的组头高度不同。用菜单当前位置抵消期间的手动滚动。
          const top = nav.getBoundingClientRect().top;
          const before = nextIcons !== icons ? { selected: shift(row, top), focused: shift(focusRow, top) } : undefined;
          const delta = resizeOffset(height, view, focused, target?.getBoundingClientRect(), before);
          if (delta) scroller.scrollTop += delta;
        }
        icons = nextIcons;
        height = view.height;
      }
      place();
    });
    if (scroller) observer.observe(scroller);
    observer.observe(nav);
    if (target) observer.observe(target);
    return () => {
      nav.removeEventListener("focusin", rememberFocus);
      observer.disconnect();
    };
  }, [current, rows, selected]);

  return (
    <nav ref={menu} className={styles.menu} aria-label="工作台导航">
      <div ref={marker} aria-hidden="true" className={styles.marker} hidden />
      {!groups.length && (
        <span role="status" className="text-muted-foreground block p-2 text-xs [overflow-wrap:anywhere]">
          {allGroups.length ? "当前导航仅有首页" : "正在核对本机导航…"}
        </span>
      )}
      {rows.map(({ id, label, short, items, active, direct, initial, open }) => (
        <div key={id} className={styles.group}>
          {!direct && (
            <Tooltip
              open={!isMobile && hint === id}
              onOpenChange={(show) => setHint(show && !isMobile && iconOnly(menu.current) ? id : undefined)}
            >
              <TooltipTrigger asChild>
                <button
                  type="button"
                  className={styles.heading}
                  onClick={(event) => {
                    toggled.current = event.currentTarget;
                    if (!open) {
                      if (initial) setExpanded([...expanded, id]);
                      setFoldedSibling(foldedSiblingAfterOpen(rows, id, foldedSibling));
                    }
                    if (open || folded.includes(id)) toggleGroup(id);
                  }}
                  aria-label={label}
                  aria-expanded={open}
                  data-selected={!open && active}
                >
                  <span className={styles.long}>{label}</span>
                  <span className={styles.short} title={isMobile ? undefined : label}>
                    {short}
                  </span>
                  <span className={styles.arrow}>
                    <ChevronDown className="size-3.5" />
                  </span>
                </button>
              </TooltipTrigger>
              <TooltipContent side="right" sideOffset={8}>
                {label}
              </TooltipContent>
            </Tooltip>
          )}
          {open &&
            items.map(({ id, url, title, short, icon: Icon }) => {
              return (
                <div key={id} className={styles.row} data-selected={url === current?.url}>
                  <WorkspaceLink
                    href={url}
                    className={styles.target}
                    aria-current={url === current?.url ? "page" : undefined}
                    aria-label={title}
                    title={title}
                    onClick={() => setOpenMobile(false)}
                  >
                    <Icon />
                    <span className={styles.long}>{title}</span>
                    <span className={styles.short}>{short}</span>
                  </WorkspaceLink>
                </div>
              );
            })}
        </div>
      ))}
    </nav>
  );
}
