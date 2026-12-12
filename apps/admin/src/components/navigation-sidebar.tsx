"use client";

import type { ComponentProps } from "react";

import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Sidebar, useSidebar } from "@/components/ui/sidebar";

export function NavigationSidebar({ label, ...props }: ComponentProps<typeof Sidebar> & { label: string }) {
  const { isMobile, openMobile, setOpenMobile } = useSidebar();

  if (!isMobile || props.collapsible === "none") return <Sidebar {...props} />;

  return (
    <Sheet open={openMobile} onOpenChange={setOpenMobile}>
      <SheetContent
        side={props.side ?? "left"}
        dir={props.dir}
        data-slot="sidebar"
        data-sidebar="sidebar"
        data-mobile="true"
        aria-describedby={undefined}
        showCloseButton={false}
        className="bg-sidebar text-sidebar-foreground gap-0 p-0 [--sidebar-width:18rem]"
      >
        <SheetHeader className="sr-only">
          <SheetTitle>{label}</SheetTitle>
        </SheetHeader>
        <div className="flex size-full min-h-0 flex-col">{props.children}</div>
      </SheetContent>
    </Sheet>
  );
}
