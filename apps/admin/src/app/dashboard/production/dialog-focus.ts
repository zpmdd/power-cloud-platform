import { useLayoutEffect, useRef } from "react";

import { restoreButtonFocus } from "../_components/return-focus";

// 长记录和确认窗先读标题，避免首个可用按钮把正文滚出视口。
export function focusDialogTitle(event: Event) {
  const title =
    event.target instanceof HTMLElement &&
    event.target.querySelector<HTMLElement>('[data-slot="dialog-title"][tabindex="-1"]');
  if (!title) return;
  event.preventDefault();
  title.focus({ preventScroll: true });
}

// 同一个窗口切到预览或回执时，从新内容的起点开始核对。
export function useStepTitle(step: string | boolean) {
  const previous = useRef(step);
  const title = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    if (previous.current === step) return;
    previous.current = step;
    const panel = title.current?.closest<HTMLElement>('[data-slot="dialog-content"]');
    if (!panel || !title.current) return;
    panel.scrollTop = 0;
    title.current.focus({ preventScroll: true });
  }, [step]);
  return title;
}

// 加载、核对和改稿可能换掉整个 Dialog，回焦仍指向这一轮最初的入口。
export function useDialogSteps() {
  const opener = useRef<HTMLElement | null>(null);
  const active = useRef<EventTarget | null>(null);
  return {
    onOpenAutoFocus(event: Event) {
      const element = document.activeElement;
      if (!active.current && element instanceof HTMLElement && element !== document.body) opener.current = element;
      active.current = event.target;
      focusDialogTitle(event);
    },
    onCloseAutoFocus(event: Event) {
      if (active.current !== event.target || document.activeElement !== document.body) {
        event.preventDefault();
        return;
      }
      restoreButtonFocus(opener.current, event);
    },
  };
}
