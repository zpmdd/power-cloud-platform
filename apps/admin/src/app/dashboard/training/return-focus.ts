import { type RefObject, useEffect, useRef } from "react";

export function returnTrainingFocus(opener: RefObject<HTMLButtonElement | null>) {
  const button = opener.current;
  opener.current = null;
  if (
    button?.isConnected &&
    button.ownerDocument.activeElement === button.ownerDocument.body &&
    !button.closest("[hidden], [inert], [aria-hidden=true], [aria-disabled=true], :disabled")
  ) {
    button.focus({ preventScroll: true });
  }
}

// 两层弹窗各自记住实际入口。卸载后再回焦，让外层内容先解除隐藏。
export function useTrainingOpener(open: boolean) {
  const opener = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (!open) returnTrainingFocus(opener);
  }, [open]);
  return opener;
}
