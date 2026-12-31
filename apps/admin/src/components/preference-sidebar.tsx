"use client";

import type { CSSProperties, ReactNode } from "react";

import { SidebarProvider } from "@/components/ui/sidebar";
import { deleteClientCookie } from "@/lib/cookie.client";
import { PREFERENCE_DEFAULTS } from "@/lib/preferences/preferences-config";
import { usePreferencesStore } from "@/stores/preferences/preferences-provider";

// 旧的窄宽度仍保留在偏好中，展开时给完整目录留出空间。
export const minSidebarWidth = 208;

// 沿用原偏好的默认标记，用户拖动设置的宽度不随配色改变。
export function sidebarWidth(width: number) {
  return width === PREFERENCE_DEFAULTS.sidebar_width ? 240 : Math.max(width, minSidebarWidth);
}

// 拖动或按键经过原默认标记时沿原方向多走一像素，避免跳回默认宽度。
export function resizeWidth(start: number, desired: number) {
  const next = Math.round(Math.max(60, Math.min(320, desired)));
  return next === PREFERENCE_DEFAULTS.sidebar_width ? next + Math.sign(next - start) : next;
}

export function useSidebarWidth() {
  return usePreferencesStore(({ values }) => sidebarWidth(values.sidebar_width));
}

export function PreferenceSidebar({ className, children }: { className: string; children: ReactNode }) {
  const key = "sidebar_open";
  const open = usePreferencesStore((state) => state.values[key]);
  const width = useSidebarWidth();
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
