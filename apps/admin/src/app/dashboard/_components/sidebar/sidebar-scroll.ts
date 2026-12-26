type Bounds = Pick<DOMRect, "top" | "bottom">;

export function resizeOffset(
  previousHeight: number,
  view: Bounds,
  focused?: Bounds,
  selected?: Bounds,
  beforeToggle?: Bounds,
) {
  const height = view.bottom - view.top;
  if (height <= 0 || (height >= previousHeight && !beforeToggle)) return 0;

  // 只保留变化前就完整可见的选中行，尊重用户手动滚动。
  const visible = (row?: Bounds) => row && row.top >= view.top && row.bottom <= view.top + previousHeight;
  const current = visible(beforeToggle ?? selected) ? selected : undefined;
  const anchor = visible(focused) ? focused : current;
  if (!anchor) return 0;
  if (anchor.top < view.top) return Math.floor(anchor.top - view.top);

  // 两行能同时露出时兼顾选中项，否则优先保住焦点行。
  const bottom =
    current && current.bottom - anchor.top <= height ? Math.max(current.bottom, anchor.bottom) : anchor.bottom;
  return Math.max(0, Math.min(anchor.top - view.top, Math.ceil(bottom - view.bottom)));
}
