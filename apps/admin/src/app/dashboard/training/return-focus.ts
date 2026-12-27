import { type RefObject, useEffect, useRef } from "react";

import { restoreButtonFocus } from "../_components/return-focus";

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
