"use client";

import { useEffect } from "react";

import { useRouter } from "next/navigation";

import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useSidebar } from "@/components/ui/sidebar";

import { pageFor, pages } from "../workspace/navigation";
import { useWorkspace } from "../workspace/workspace";

export function SearchDialog() {
  const { searchOpen, setSearchOpen, recent } = useWorkspace();
  const { setOpenMobile } = useSidebar();
  const router = useRouter();
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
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
      <DialogContent showCloseButton={false} className="gap-0 overflow-hidden p-0 sm:max-w-md">
        <DialogTitle className="sr-only">搜索功能</DialogTitle>
        <DialogDescription className="sr-only">输入功能名称，按回车打开工作台标签。</DialogDescription>
        <Command loop label="搜索功能">
          <CommandInput placeholder="搜索功能、报表或操作…" />
          <CommandList className="max-h-[min(70vh,24rem)]">
            <CommandEmpty>未找到匹配的功能</CommandEmpty>
            {[
              { title: "最近访问", links: recent.slice(0, 3).map(pageFor) },
              { title: "全部功能", links: pages },
            ].map(({ title, links }) => (
              <CommandGroup key={title} heading={title}>
                {links.map(
                  (page) =>
                    page && (
                      <CommandItem
                        key={page.id}
                        value={title + page.id}
                        keywords={[page.title, page.group, page.keywords]}
                        onSelect={() => {
                          setSearchOpen(false);
                          router.push(page.url);
                        }}
                      >
                        <page.icon />
                        {page.title}
                        <span className="text-muted-foreground ml-auto text-xs">{page.group}</span>
                      </CommandItem>
                    ),
                )}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
