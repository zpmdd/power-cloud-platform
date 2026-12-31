import { type RefObject, useEffect, useRef } from "react";

import { restoreButtonFocus } from "../_components/return-focus";
import { resumeTaskFocus } from "../tasks/_components/task-focus";

export function resumeOriginalFocus(previous: HTMLButtonElement, step: HTMLButtonElement | null) {
  // 选满或切换核对步骤后，只接到核对或返回按钮，不定位到确认追加。
  resumeTaskFocus(previous.isConnected && !previous.disabled ? previous : step);
}

export function resumeTrainingEdit(list: HTMLElement, id: string) {
  const rows = list.querySelectorAll<HTMLTableRowElement>("tr[data-training-id]");
  const row = Array.from(rows).find((item) => item.dataset.trainingId === id);
  const action =
    row?.querySelector<HTMLButtonElement>("[data-training-edit]") ??
    row?.querySelector<HTMLButtonElement>("[data-training-view]");
  resumeTaskFocus(action ?? list.querySelector<HTMLButtonElement>("[data-training-new]"));
}

export function returnTrainingFocus(opener: RefObject<HTMLButtonElement | null>) {
  const button = opener.current;
  opener.current = null;
  restoreButtonFocus(button);
}

// 两层弹窗各自记住实际入口。卸载后再回焦，让外层内容先解除隐藏。
export function useTrainingOpener(open: boolean) {
  const opener = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (!open) returnTrainingFocus(opener);
  }, [open]);
  return opener;
}
