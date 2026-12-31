import { useCallback, useRef, useState } from "react";

export function focusStep(node: HTMLElement | null) {
  node?.focus();
}

// 明细与清单共用一个弹窗。返回时清单可能还在重读，等原行挂载再回焦一次。
export function useRegisterDetail(initialId?: string) {
  // 直接从导入回执进入时由弹窗聚焦题名，从清单进入才聚焦返回按钮。
  const [selected, select] = useState<string | null>();
  const id = selected === undefined ? initialId : selected;
  const returnTo = useRef<string | undefined>(undefined);
  function back() {
    returnTo.current = id ?? undefined;
    select(null);
  }
  const restoreRow = useCallback((button: HTMLButtonElement | null) => {
    if (button && button.value === returnTo.current) {
      returnTo.current = undefined;
      const doc = button.ownerDocument;
      if (doc.activeElement === doc.body || doc.activeElement === button.closest('[role="dialog"]')) button.focus();
    }
  }, []);
  return { id, select, back, restoreRow, backRef: selected ? focusStep : undefined };
}
