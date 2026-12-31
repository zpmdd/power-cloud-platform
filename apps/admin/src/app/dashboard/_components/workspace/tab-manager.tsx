"use client";

import { useEffect, useRef, useState } from "react";

import { cn } from "cn";
import { ChevronDown, History, Pin, PinOff, RotateCcw, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

import { useSidebarSections } from "../sidebar/section-navigation";
import { homeHref } from "./business";
import { useMenuWorkspace } from "./menu-application";
import { pageFor, pathOf, tabGroups } from "./navigation";

function normalize(text: string) {
  return text.toLowerCase().replace(/\s+/g, "");
}

export function TabManager({ onNavigate }: { onNavigate: (href: string) => void }) {
  const workspace = useMenuWorkspace();
  const { contextFor } = useSidebarSections();
  const { tabs, pinned, path, closed, closeTabs, togglePin, searchOpen, available } = workspace;
  const [open, setOpen] = useState(false);
  const [history, setHistory] = useState(false);
  const [query, setQuery] = useState("");
  const [selection, setSelection] = useState("");
  const pending = useRef("");
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const opened = useRef<HTMLButtonElement>(null);
  const activePin = pinned.includes(path);
  const permanent = path === homeHref;
  const restore = closed.length ? pageFor(closed[0], available) : undefined;
  const hasCurrent = tabs.some((item) => pathOf(item) === path);
  const others = tabs.map(pathOf).filter((url) => url !== path && !pinned.includes(url));
  const term = normalize(query);
  const empty = history ? "还没有关闭的标签" : "还没有打开的标签";
  const groups = history ? [{ label: "最近关闭", items: closed }] : tabGroups(workspace, path);
  const sections = open
    ? groups.map(({ label, items }) => ({
        label,
        items: items.flatMap((href) => {
          const page = pageFor(href, available);
          if (!page) return [];
          const detail = contextFor(page);
          const title = page.title;
          const text = [title, page.short, page.id, page.keywords, detail].join(" ");
          return !term || normalize(text).includes(term) ? [{ page, href, detail, title }] : [];
        }),
      }))
    : [];
  const results = sections.flatMap(({ items }) => items);
  const selected = results.find((item) => item.href === selection) ?? results[0];

  useEffect(() => {
    if (searchOpen) setOpen(false);
  }, [searchOpen]);

  function clear(value = "") {
    setQuery(value);
    setSelection("");
    if (list.current) list.current.scrollTop = 0;
  }

  function focusSearch() {
    if (window.matchMedia("(pointer: coarse)").matches) opened.current?.focus({ preventScroll: true });
    else input.current?.focus({ preventScroll: true });
  }

  function navigate(href: string) {
    pending.current = href;
    setOpen(false);
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) {
          pending.current = "";
          setHistory(false);
          clear();
        }
        setOpen(next);
      }}
    >
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="workbench-all-tabs hover:bg-muted tabular-nums"
          aria-label={`全部页签 ${tabs.length}`}
          title={`管理标签页 · 已打开 ${tabs.length} 项`}
        >
          <span className="workbench-all-label">全部页签</span> <span>{tabs.length}</span>
          <ChevronDown className="size-3.5 group-aria-expanded/button:rotate-180 motion-safe:transition-transform" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        aria-label="管理工作台标签"
        align="end"
        collisionPadding={10}
        sideOffset={6}
        data-fixed-preview=""
        className="max-h-[min(78dvh,var(--radix-popover-content-available-height))] w-88 max-w-[calc(100vw-20px)] gap-0 overflow-y-auto overscroll-contain rounded-xl p-0 shadow-lg"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          focusSearch();
        }}
        onCloseAutoFocus={(event) => {
          if (searchOpen) event.preventDefault();
          if (pending.current === "") return;
          event.preventDefault();
          if (pageFor(pending.current, available)) onNavigate(pending.current);
          pending.current = "";
        }}
      >
        <div className="flex shrink-0 gap-1 px-2 pt-2">
          {[false, true].map((isHistory) => (
            <Button
              key={String(isHistory)}
              ref={isHistory ? undefined : opened}
              variant="ghost"
              size="sm"
              aria-pressed={history === isHistory}
              className="text-muted-foreground aria-pressed:bg-muted aria-pressed:text-foreground min-w-0 flex-1 gap-1.5 px-1 text-xs"
              onClick={() => {
                setHistory(isHistory);
                clear();
                if (!window.matchMedia("(pointer: coarse)").matches) input.current?.focus();
              }}
            >
              {isHistory && <History />}
              {isHistory ? "已关闭" : "已打开"}
              <span className="tabular-nums">{isHistory ? closed.length : tabs.length}</span>
            </Button>
          ))}
        </div>
        <Command
          label={history ? "查找已关闭的标签" : "查找已打开的标签"}
          shouldFilter={false}
          value={selected?.href ?? ""}
          onValueChange={setSelection}
          loop
          className="h-auto min-h-0 p-1 [@media(max-height:30rem)]:shrink-0"
        >
          <div className="relative shrink-0">
            <CommandInput
              ref={input}
              placeholder={history ? "搜索已关闭的标签…" : "搜索标签或分组…"}
              value={query}
              onValueChange={clear}
              className="pr-7"
            />
            {query && (
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label="清除标签搜索"
                className="absolute top-2 right-2"
                onKeyDown={(event) => {
                  // 回车只激活清除按钮，避免命令列表同时打开选中页。
                  if (event.key === "Enter") event.stopPropagation();
                }}
                onClick={() => {
                  clear();
                  input.current?.focus();
                }}
              >
                <X />
              </Button>
            )}
          </div>
          <CommandList
            ref={list}
            label={history ? "已关闭标签" : "已打开标签"}
            className="mt-1 max-h-[min(48dvh,25rem)] min-h-0 overscroll-contain"
          >
            {!results.length && (
              <div role="status" className="text-muted-foreground px-3 py-6 text-center text-xs">
                {term ? "没有匹配的标签" : empty}
              </div>
            )}
            {sections.map(
              ({ label, items }) =>
                items.length > 0 && (
                  <CommandGroup key={label} heading={label}>
                    {items.map(({ page, href, detail, title }) => {
                      const active = pathOf(page.url) === path;
                      return (
                        <CommandItem
                          key={href}
                          value={href}
                          onSelect={() => navigate(href)}
                          data-checked={active}
                          className={cn(
                            "min-h-9 gap-2.5 rounded-md px-2 py-1.5 data-selected:bg-(--row-selected)",
                            active && "font-medium text-(--series-primary) data-selected:text-(--series-primary)",
                          )}
                        >
                          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                            <span className="flex items-center gap-1.5">
                              {title}
                              {pinned.includes(pathOf(page.url)) && (
                                <Pin aria-label="已固定" className="size-3.5 text-(--series-primary)" />
                              )}
                            </span>
                            {detail && detail !== title && (
                              <span className="leading-snug font-normal text-pretty [overflow-wrap:anywhere] [word-break:keep-all] text-(--axis-ink) text-[length:var(--work-label)] tabular-nums">
                                {detail}
                              </span>
                            )}
                          </span>
                        </CommandItem>
                      );
                    })}
                  </CommandGroup>
                ),
            )}
          </CommandList>
        </Command>
        {!history && (
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-1 border-t p-2">
            {permanent ? (
              <span className="px-1.5 text-xs text-(--axis-ink)">首页常驻</span>
            ) : (
              <Button
                size="sm"
                variant="ghost"
                disabled={!hasCurrent}
                aria-label={activePin ? "取消固定" : "固定当前标签"}
                aria-pressed={activePin}
                onClick={() => togglePin(path)}
                className="gap-1 px-1.5 text-xs"
              >
                {activePin ? <PinOff /> : <Pin />}
                {activePin ? "取消固定" : "固定当前"}
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              className="gap-1 px-1.5 text-xs"
              aria-label="关闭其他标签"
              title="保留当前标签和固定标签"
              disabled={!hasCurrent || !others.length}
              onClick={() => {
                closeTabs(others);
                clear();
                focusSearch();
              }}
            >
              <X />
              关闭其他
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="gap-1 px-1.5 text-xs"
              aria-label="重新打开已关闭的标签"
              title={restore ? `恢复 ${restore.title}` : "没有可恢复的标签"}
              disabled={!restore}
              onClick={() => navigate(closed[0])}
            >
              <RotateCcw />
              恢复
            </Button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
