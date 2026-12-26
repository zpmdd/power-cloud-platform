import type { Asset } from "./assets";

const pageSize = 20;

export type DevicePageSelection = { devices: Asset[]; page: number };

export function assetDevicePage(devices: Asset[], selection?: DevicePageSelection) {
  const pages = Math.ceil(devices.length / pageSize);
  // 翻页只属于这次查询，换站或筛选后即使结果数量相同也从头显示。
  const requested = selection?.devices === devices ? selection.page : 1;
  const current = Math.max(1, Math.min(requested, pages));
  const start = (current - 1) * pageSize;
  return { current, pages, start, rows: devices.slice(start, start + pageSize) };
}
