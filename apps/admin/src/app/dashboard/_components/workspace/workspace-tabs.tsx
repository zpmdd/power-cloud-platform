"use client";

import { Fragment, type KeyboardEvent, type ReactNode, useLayoutEffect, useRef } from "react";

import { ArrowLeft, ArrowUpRight, Pin, X } from "lucide-react";
import { createPortal } from "react-dom";

import { Button } from "@/components/ui/button";
import { TabsList, TabsTrigger } from "@/components/ui/tabs";
import { validNode } from "@/lib/station-options";

import { useScope } from "../scope";
import { useSidebarSections } from "../sidebar/section-navigation";
import { useMenuApplication, useMenuWorkspace } from "./menu-application";
import { type Page, pageFor, pathOf } from "./navigation";
import { TabManager } from "./tab-manager";
import { useWorkspace, WorkspaceLink } from "./workspace";

function showEdges(strip: HTMLElement) {
  strip.toggleAttribute("data-start", strip.scrollLeft > 1);
  strip.toggleAttribute("data-end", strip.scrollLeft + strip.clientWidth < strip.scrollWidth - 1);
}

type TabBounds = Pick<DOMRect, "left" | "right" | "width">;

export function tabScrollDelta(outer: TabBounds, tab: TabBounds, detail?: TabBounds) {
  const inner = detail ?? tab;
  const gap = Math.max(0, Math.min(16, (outer.width - inner.width) / 2));
  if (inner.left < outer.left + gap) return inner.left - outer.left - gap;
  if (inner.right > outer.right - gap) return inner.right - outer.right + gap;
  return 0;
}

// Scroll just this strip. Native scrollIntoView can also move the entire dashboard.
function reveal(strip: HTMLElement, item: HTMLElement, detail?: HTMLElement | null) {
  const delta = tabScrollDelta(
    strip.getBoundingClientRect(),
    item.getBoundingClientRect(),
    detail?.getBoundingClientRect(),
  );
  if (delta) strip.scrollLeft += delta;
  showEdges(strip);
}

// 新签会改变详情区宽度，尺寸回调也要定位到包含关闭按钮的同一张签。
function revealCurrent(strip: HTMLElement, fallback: HTMLElement) {
  const selected = strip.querySelector<HTMLElement>("[data-workspace-details] [aria-pressed=true]");
  reveal(strip, fallback, selected?.parentElement);
}

function focusTab(strip: HTMLElement, page: string) {
  const link = Array.from(strip.querySelectorAll("a")).find((item) => item.pathname === page);
  if (!link?.parentElement) return false;
  reveal(strip, link.parentElement);
  link.focus({ preventScroll: true });
  return true;
}

// 详情跟随当前业务页。保留已打开的列表，不把工单号或临时标签写入浏览历史。
export function WorkspaceDetail({
  title,
  active,
  disabled,
  list,
  close,
}: {
  title: string;
  active: boolean;
  disabled?: boolean;
  list: () => void;
  close: () => void;
}) {
  return (
    <WorkspaceDetails active={active} list={list}>
      <div className="bg-background flex h-8 items-center gap-1 rounded-lg border pr-1">
        <TabsList className="h-7 p-0" aria-label="当前详情">
          <TabsTrigger className="px-3 text-[0.8125rem]" value="detail">
            {title}
          </TabsTrigger>
        </TabsList>
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          disabled={disabled}
          aria-label={`关闭${title}`}
          onClick={close}
        >
          <X />
        </Button>
      </div>
    </WorkspaceDetails>
  );
}

export function WorkspaceDetails({
  active,
  list,
  children,
}: {
  active: boolean | string;
  list: () => void;
  children: ReactNode;
}) {
  const { detailSlot, returnToList } = useWorkspace();
  useLayoutEffect(() => {
    if (!active) return;
    returnToList.current = list;
    return () => {
      returnToList.current = null;
    };
  }, [active, list, returnToList]);
  useLayoutEffect(() => {
    if (active && detailSlot?.parentElement) {
      revealCurrent(detailSlot.parentElement, detailSlot);
    }
  }, [active, detailSlot]);

  return detailSlot ? createPortal(children, detailSlot) : children;
}

// 默认标题由路由元数据提供。自定义菜单离开时只还原自己写入的标题。
export function syncWorkspaceTitle(target: Pick<Document, "title">, page?: Page) {
  if (!page) return;
  const previous = target.title;
  const title = `${page.title} · 电力云平台`;
  if (previous === title) return;
  target.title = title;
  return () => {
    if (target.title === title) target.title = previous;
  };
}

export function WorkspaceTabs() {
  const { tabs, pinned, path, closeTabs, openPage, available, current, setDetailSlot } = useMenuWorkspace();
  const { mayLeave, station, empty } = useScope();
  const menu = useMenuApplication();
  const { contextFor, related } = useSidebarSections();
  const ready = menu && !empty && station && validNode(station);
  const link = ready && !menu.status?.checking ? related : undefined;
  const linkTitle = link?.target.id === "daily" ? "当月发电日报" : link?.target.title;
  const track = useRef<HTMLDivElement>(null);
  const pending = useRef("");

  const customPage = ready && menu.status?.layout ? current : undefined;
  useLayoutEffect(() => syncWorkspaceTitle(document, customPage), [customPage]);

  useLayoutEffect(() => {
    const strip = track.current;
    if (!strip || !tabs.some((tab) => pathOf(tab) === path)) return;
    const active = strip.querySelector<HTMLElement>('[data-active="true"]');
    if (!active) return;
    const show = () => revealCurrent(strip, active);
    show();
    if (pending.current === path) {
      // A slow route can finish after the user has already opened a different control.
      const focused = document.activeElement;
      if (!focused || focused === document.body || strip.closest("nav")?.contains(focused)) {
        focusTab(strip, path);
      }
      pending.current = "";
    }
    // A font swap may only resize earlier tabs, moving the current one without resizing it.
    const observer = new ResizeObserver(show);
    observer.observe(strip);
    for (const item of strip.children) observer.observe(item);
    return () => observer.disconnect();
  }, [path, tabs]);

  function navigate(href: string) {
    const page = pathOf(href);
    if (page === path && track.current && focusTab(track.current, page)) return;
    if (page !== path && !mayLeave()) return;
    pending.current = page;
    openPage(href);
  }

  function close(page: string, restoreFocus: boolean) {
    if (page === path && tabs.length > 1 && !pinned.includes(page) && !mayLeave()) return;
    const next = closeTabs([page]);
    if (next && restoreFocus) pending.current = next;
  }

  function move(event: KeyboardEvent<HTMLAnchorElement>, page: string) {
    if (event.metaKey || event.altKey || event.ctrlKey || event.shiftKey) return;
    if (event.key === "Enter" && page !== path) pending.current = page;
    if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      close(page, true);
      return;
    }
    const links = Array.from(track.current?.querySelectorAll("a") ?? []);
    const at = links.indexOf(event.currentTarget);
    const targets: Record<string, number> = {
      ArrowLeft: (at + links.length - 1) % links.length,
      ArrowRight: (at + 1) % links.length,
      Home: 0,
      End: links.length - 1,
    };
    if (!Object.hasOwn(targets, event.key)) return;
    event.preventDefault();
    links[targets[event.key]]?.focus({ preventScroll: true });
  }

  return (
    <nav aria-label="多标签工作台" className="workbench-strip flex min-w-0 items-stretch">
      <div
        className="workspace-tabs flex min-w-0 flex-1 [scrollbar-width:none] items-center gap-1 overflow-x-auto overscroll-x-contain [overflow-anchor:none]"
        ref={track}
        onScroll={(event) => showEdges(event.currentTarget)}
        onWheel={(event) => {
          const strip = event.currentTarget;
          if (strip.scrollWidth > strip.clientWidth && Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
            strip.scrollLeft += event.deltaY;
          }
        }}
      >
        {tabs.map((href, index) => {
          const page = pageFor(href, available);
          if (!page) return null;
          const route = pathOf(page.url);
          const active = route === path;
          const fixed = pinned.includes(route);
          const label = page.title;
          return (
            <Fragment key={page.url}>
              <div data-active={active} className="workbench-tab flex h-full max-w-full shrink-0 items-center">
                <WorkspaceLink
                  prefetch={false}
                  href={href}
                  title={[contextFor(page), label].filter(Boolean).join(" › ")}
                  aria-current={active ? "page" : undefined}
                  aria-keyshortcuts={fixed || tabs.length === 1 ? undefined : "Delete"}
                  tabIndex={active || (!current && index === 0) ? 0 : -1}
                  onFocus={(event) => {
                    const item = event.currentTarget.parentElement;
                    if (track.current && item) reveal(track.current, item);
                  }}
                  onKeyDown={(event) => move(event, route)}
                  onAuxClick={(event) => {
                    if (event.button === 1) {
                      event.preventDefault();
                      close(route, active);
                    }
                  }}
                  className="focus-visible:ring-ring flex h-full min-w-0 items-center gap-1.5 px-2 whitespace-nowrap focus-visible:ring-2 focus-visible:ring-inset"
                >
                  {fixed && <Pin aria-label="已固定" className="size-3.5 shrink-0" />}
                  <span className="truncate">{label}</span>
                </WorkspaceLink>

                {!fixed && tabs.length > 1 && (
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    className="text-muted-foreground hover:bg-muted-foreground/15 size-[26px] shrink-0 pointer-coarse:size-[36px]"
                    aria-label={`关闭标签 ${label}`}
                    tabIndex={active ? 0 : -1}
                    onClick={() => close(route, true)}
                  >
                    <X />
                  </Button>
                )}
              </div>
              {active && <div data-workspace-details className="shrink-0 empty:hidden" ref={setDetailSlot} />}
            </Fragment>
          );
        })}
      </div>
      {link && (
        <WorkspaceLink
          prefetch={false}
          className="workbench-related"
          href={link.target.url}
          aria-label={`${link.returning ? "返回" : "打开"}${linkTitle}`}
          onNavigate={() => {
            pending.current = link.target.url;
          }}
        >
          {link.returning && <ArrowLeft aria-hidden="true" />}
          {linkTitle}
          {!link.returning && <ArrowUpRight aria-hidden="true" />}
        </WorkspaceLink>
      )}
      <TabManager onNavigate={navigate} />
    </nav>
  );
}
