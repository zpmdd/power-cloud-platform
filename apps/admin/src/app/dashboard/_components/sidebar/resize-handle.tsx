"use client";

import { type PointerEvent, useEffect, useRef, useState } from "react";

import { GripVertical } from "lucide-react";

import { minSidebarWidth } from "@/components/preference-sidebar";
import { useSidebar } from "@/components/ui/sidebar";
import { usePreferencesStore } from "@/stores/preferences/preferences-provider";

import styles from "./sidebar.module.css";

const clamp = (value: number) => Math.round(Math.max(60, Math.min(320, value)));

function clearPreview(root: HTMLElement) {
  delete root.dataset.resizing;
  root.style.removeProperty("--drag-width");
}

export function ResizeHandle() {
  const last = usePreferencesStore((state) => state.values.sidebar_width);
  const setPreference = usePreferencesStore((state) => state.setPreference);
  const { open, setOpen, isMobile, toggleSidebar } = useSidebar();
  const [preview, setPreview] = useState<number | null>(null);
  const drag = useRef<{ x: number; start: number; root: HTMLElement; pointer: number } | null>(null);
  const width = preview ?? (open ? Math.max(last, minSidebarWidth) : 60);

  useEffect(
    () => () => {
      if (drag.current) clearPreview(drag.current.root);
    },
    [],
  );

  function commit(next: number) {
    const expand = next >= minSidebarWidth;
    if (expand) setPreference("sidebar_width", next);
    if (expand !== open) setOpen(expand);
  }

  function end(e: PointerEvent<HTMLButtonElement>, cancel = false) {
    const state = drag.current;
    if (!state || state.pointer !== e.pointerId) return;
    const dx = e.clientX - state.x;
    if (!cancel && Math.abs(dx) >= 3) commit(clamp(state.start + dx));
    clearPreview(state.root);
    drag.current = null;
    setPreview(null);
  }

  if (isMobile) return null;
  return (
    // biome-ignore lint/a11y/useSemanticElements: The draggable splitter must remain a keyboard-focusable control.
    <button
      type="button"
      role="separator"
      aria-label="调整侧栏宽度"
      aria-orientation="vertical"
      aria-valuenow={width}
      aria-valuemin={60}
      aria-valuemax={320}
      title="拖动调整宽度，双击收起或恢复，也可使用方向键"
      className={styles.handle}
      draggable={false}
      onDragStart={(e) => e.preventDefault()}
      onDoubleClick={toggleSidebar}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          toggleSidebar();
          return;
        }
        const sizes: Record<string, number> = {
          Home: 60,
          End: 320,
          ArrowLeft: width - 12,
          ArrowRight: Math.max(minSidebarWidth, width + 12),
        };
        if (Object.hasOwn(sizes, e.key)) {
          e.preventDefault();
          commit(clamp(sizes[e.key]));
        }
      }}
      onPointerDown={(e) => {
        if (e.button !== 0 || !e.isPrimary) return;
        e.preventDefault();
        const root = e.currentTarget.closest<HTMLElement>('[data-slot="sidebar-wrapper"]');
        if (!root) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { root, x: e.clientX, start: width, pointer: e.pointerId };
      }}
      onPointerMove={(e) => {
        const state = drag.current;
        if (!state || state.pointer !== e.pointerId) return;
        const dx = e.clientX - state.x;
        if (preview === null && Math.abs(dx) < 3) return;
        const next = clamp(state.start + dx);
        state.root.dataset.resizing = "true";
        state.root.style.setProperty("--drag-width", `${next}px`);
        setPreview(next);
      }}
      onPointerUp={(e) => end(e)}
      onPointerCancel={(e) => end(e, true)}
      onLostPointerCapture={(e) => end(e, true)}
    >
      <span className="bg-background text-muted-foreground flex h-8 w-4 shrink-0 items-center justify-center rounded-full border shadow-sm">
        <GripVertical className="size-3.5" />
      </span>
      {preview !== null && (
        <span className="bg-foreground text-background absolute left-5 flex gap-1 rounded-md px-2 py-1 text-xs whitespace-nowrap tabular-nums">
          {preview} px · {preview >= minSidebarWidth ? "展开" : "收起"}
        </span>
      )}
    </button>
  );
}
