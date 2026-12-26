"use client";

import { Suspense, type SyntheticEvent, useLayoutEffect, useRef } from "react";

import { useStation } from "../scope";
import { MenuDestination, useMenuApplication } from "./menu-application";
import type { SearchTabSection } from "./menu-apply";

export { useSearchTabs as useSafetyTabs };

export function useSearchTabs(section: SearchTabSection, value: string, select: (next: string) => void) {
  const { mayLeave } = useStation();
  const menu = useMenuApplication();
  const ref = useRef<HTMLDivElement>(null);
  const requested = useRef<string | undefined>(undefined);

  function cancel(event?: SyntheticEvent) {
    // 菜单核对期间，优先保留用户新打开的详情、筛选和手动选项。
    if (window.location.pathname !== `/dashboard/${section}` || !window.location.search.startsWith("?menu=search-"))
      return;
    if (event && !(event.target instanceof Element && event.target.closest("button, input, select, [role=option]")))
      return;
    menu?.prepareSearch();
  }

  function change(next: string, fromSearch = false) {
    if (!fromSearch) cancel();
    if (value === next || !mayLeave()) return;
    if (fromSearch && document.querySelector('[data-state="open"]:is([role="dialog"], [role="listbox"])')) return;
    requested.current = fromSearch ? next : undefined;
    select(next);
  }

  useLayoutEffect(() => {
    if (requested.current !== value) return;
    requested.current = undefined;
    const list = ref.current?.querySelector('[role="tab"][aria-selected="false"]:focus')?.closest('[role="tablist"]');
    list?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus({ preventScroll: true });
  }, [value]);

  return {
    interactions: { ref, onClickCapture: cancel, onChangeCapture: cancel, onPointerDownCapture: cancel },
    onValueChange: change,
    destination: (
      <Suspense fallback={null}>
        <MenuDestination section={section} onSelect={(next) => change(next, true)} />
      </Suspense>
    ),
  };
}
