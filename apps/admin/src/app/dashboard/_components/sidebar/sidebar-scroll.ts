type Bounds = Pick<DOMRect, "top" | "bottom">;

export function shrinkOffset(previousHeight: number, view: Bounds, focused?: Bounds, selected?: Bounds) {
  const height = view.bottom - view.top;
  if (height <= 0 || height >= previousHeight) return 0;

  // 用当前滚动位置还原收短前的可见范围，已滚离的行不参与定位。
  const visible = (row?: Bounds) => row && row.top >= view.top && row.bottom <= view.top + previousHeight;
  const current = visible(selected) ? selected : undefined;
  const anchor = visible(focused) ? focused : current;
  if (!anchor) return 0;

  // 两行能同时露出时兼顾选中项，否则优先保住焦点行。
  const bottom =
    current && current.bottom - anchor.top <= height ? Math.max(current.bottom, anchor.bottom) : anchor.bottom;
  return Math.max(0, Math.min(anchor.top - view.top, Math.ceil(bottom - view.bottom)));
}
