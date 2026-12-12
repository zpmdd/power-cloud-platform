"use client";

import type { CSSProperties, ReactNode } from "react";

import { SidebarProvider } from "@/components/ui/sidebar";
import { deleteClientCookie } from "@/lib/cookie.client";
import { usePreferencesStore } from "@/stores/preferences/preferences-provider";

export function PreferenceSidebar({ className, children }: { className: string; children: ReactNode }) {
  const key = "sidebar_open";
  const open = usePreferencesStore((state) => state.values[key]);
  const width = usePreferencesStore((state) => state.values.sidebar_width);
  const setPreference = usePreferencesStore((state) => state.setPreference);

  return (
    <SidebarProvider
      className={className}
      data-dashboard=""
      open={open}
      onOpenChange={(expanded) => {
        setPreference(key, expanded);
        // The shared UI component unconditionally sets its old cookie after this callback.
        queueMicrotask(() => deleteClientCookie("sidebar_state"));
      }}
      style={{ "--sidebar-width": `${width}px`, "--sidebar-width-icon": "60px" } as CSSProperties}
    >
      {children}
    </SidebarProvider>
  );
}
