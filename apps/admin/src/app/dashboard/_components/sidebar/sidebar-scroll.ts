export type Bounds = Pick<DOMRect, "top" | "bottom">;

export function resizeOffset(
  previousHeight: number,
  view: Bounds,
  focused?: Bounds,
  selected?: Bounds,
  beforeToggle?: { focused?: Bounds; selected?: Bounds },
) {
  const height = view.bottom - view.top;
  if (height <= 0 || (height >= previousHeight && !beforeToggle)) return 0;

  // 只保留变化前就完整可见的行，尊重用户手动滚动。
  const visible = (row?: Bounds) => row && row.top >= view.top && row.bottom <= view.top + previousHeight;
  const current = visible(beforeToggle?.selected ?? selected) ? selected : undefined;
  const anchor = focused && visible(beforeToggle?.focused ?? focused) ? focused : current;
  if (!anchor) return 0;

  // 两行能同时露出时兼顾选中项，否则优先保住焦点行。
  let { top, bottom } = anchor;
  if (current && Math.max(bottom, current.bottom) - Math.min(top, current.top) <= height) {
    top = Math.min(top, current.top);
    bottom = Math.max(bottom, current.bottom);
  }
  if (top < view.top) return Math.floor(top - view.top);
  return Math.max(0, Math.min(top - view.top, Math.ceil(bottom - view.bottom)));
}
