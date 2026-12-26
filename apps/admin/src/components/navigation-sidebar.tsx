"use client";

import type { ComponentProps } from "react";

import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Sidebar, useSidebar } from "@/components/ui/sidebar";

export function NavigationSidebar({ label, ...props }: ComponentProps<typeof Sidebar> & { label: string }) {
  const { isMobile, openMobile, setOpenMobile, restoreFocus } = useSidebar();

  if (!isMobile || props.collapsible === "none") return <Sidebar {...props} />;

  return (
    <Sheet open={openMobile} onOpenChange={setOpenMobile}>
      <SheetContent
        onCloseAutoFocus={restoreFocus}
        side={props.side ?? "left"}
        dir={props.dir}
        data-slot="sidebar"
        data-sidebar="sidebar"
        data-mobile="true"
        aria-describedby={undefined}
        showCloseButton={false}
        overlayClassName="motion-reduce:animate-none!"
        className="bg-sidebar text-sidebar-foreground gap-0 p-0 [--sidebar-width:18rem] motion-reduce:animate-none! motion-reduce:transition-none!"
      >
        <SheetHeader className="sr-only">
          <SheetTitle>{label}</SheetTitle>
        </SheetHeader>
        <div className="flex size-full min-h-0 flex-col">{props.children}</div>
      </SheetContent>
    </Sheet>
  );
}
