"use client";

import { useEffect, useRef, useState } from "react";

import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useSidebar } from "@/components/ui/sidebar";

import { useScope } from "../scope";
import { useSidebarSections } from "../sidebar/section-navigation";
import { useMenuWorkspace } from "../workspace/menu-application";
import { deviceSearch, namedTabSearch, productionSearch, recordSearch, reportSearch } from "../workspace/menu-apply";
import { searchGroups } from "../workspace/navigation";
import { useWorkspace } from "../workspace/workspace";

function SearchMenu() {
  const { setSearchOpen, recent, path, available, prepareSearch, openPage } = useMenuWorkspace();
  const { contextFor } = useSidebarSections();
  const { mayLeave } = useScope();
  const [query, setQuery] = useState("");
  const groups = searchGroups(query, recent, available);
  return (
    <Command
      loop
      shouldFilter={false}
      label="搜索功能"
      className="h-auto max-h-[calc(100dvh-2rem)] p-2 *:data-[slot=command-input-wrapper]:shrink-0 *:data-[slot=command-input-wrapper]:pr-[44px]"
    >
      <CommandInput value={query} onValueChange={setQuery} placeholder="搜索功能、报表或操作…" />
      <CommandList className="max-h-[min(70dvh,24rem)] min-h-0 overscroll-contain">
        <CommandEmpty>{available.length ? "未找到匹配的功能" : "正在加载导航…"}</CommandEmpty>
        {groups.map(({ title, links }) => (
          <CommandGroup key={title} heading={title}>
            {links.map(({ page, topic }) => {
              const context = contextFor(page);
              const detail = [
                context !== page.title && context,
                topic !== page.title && topic !== page.group && topic !== context && topic,
              ]
                .filter(Boolean)
                .join(" · ");
              return (
                <CommandItem
                  key={page.id}
                  value={`${title}:${page.id}`}
                  onSelect={() => {
                    setSearchOpen(false);
                    const target =
                      query.trim() && prepareSearch
                        ? (reportSearch(page, query) ??
                          deviceSearch(page, query) ??
                          recordSearch(page, query) ??
                          namedTabSearch(page, query) ??
                          productionSearch(page, topic))
                        : undefined;
                    if ((target || page.url !== path) && !mayLeave()) return;
                    prepareSearch?.(target);
                    openPage(target?.href ?? page.url);
                  }}
                >
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5 wrap-anywhere">
                    <span>{page.title}</span>
                    {detail && <span className="text-muted-foreground text-[length:var(--work-label)]">{detail}</span>}
                  </span>
                </CommandItem>
              );
            })}
          </CommandGroup>
        ))}
      </CommandList>
    </Command>
  );
}

export function SearchDialog() {
  const { searchOpen, setSearchOpen } = useWorkspace();
  const { setOpenMobile, restoreFocus } = useSidebar();
  const opener = useRef<{ dialog: EventTarget | null; element: HTMLElement | null } | null>(null);
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (event.isComposing || event.repeat) return;
      if (event.key.toLowerCase() !== "k" || (!event.metaKey && !event.ctrlKey)) return;
      if (!searchOpen && document.querySelector('[role="dialog"][data-state="open"]')) return;
      event.preventDefault();
      setOpenMobile(false);
      setSearchOpen((open) => !open);
    }
    document.addEventListener("keydown", shortcut);
    return () => document.removeEventListener("keydown", shortcut);
  }, [searchOpen, setSearchOpen, setOpenMobile]);
  return (
    <Dialog open={searchOpen} onOpenChange={setSearchOpen}>
      <DialogContent
        className="gap-0 overflow-hidden p-0 sm:max-w-md"
        onOpenAutoFocus={(event) => {
          const element = document.activeElement;
          opener.current = { dialog: event.target, element: element instanceof HTMLElement ? element : null };
        }}
        onCloseAutoFocus={(event) => {
          // 快速重开时，上次搜索的退出回调可能晚于本次打开。
          if (opener.current?.dialog !== event.target) return event.preventDefault();
          // 自动激活的页签重新获焦会撤销刚完成的跳转。
          const previous = opener.current.element;
          const focus = previous?.matches('[role="tab"][aria-selected="false"]')
            ? previous.closest('[role="tablist"]')?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
            : previous;
          restoreFocus(event, focus);
          opener.current = null;
        }}
      >
        <DialogTitle className="sr-only">搜索功能</DialogTitle>
        <DialogDescription className="sr-only">
          输入功能或操作，用上下方向键选择，按回车打开工作台标签。
        </DialogDescription>
        <SearchMenu />
      </DialogContent>
    </Dialog>
  );
}
