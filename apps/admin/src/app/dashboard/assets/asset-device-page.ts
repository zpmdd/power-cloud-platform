import type { Asset } from "./assets";

export const devicePageSize = 20;

export type DevicePageSelection = { devices: Asset[]; page: number };

export function assetDevicePage(devices: Asset[], selection?: DevicePageSelection) {
  // 翻页只属于这次查询，换站或筛选后即使结果数量相同也从头显示。
  return pageRows(devices, selection?.devices === devices ? selection.page : 1);
}

export function searchDevicePage(devices: Asset[], query: string, page: number) {
  const term = query.trim().toLowerCase();
  const matches = term
    ? devices.filter(
        (item) =>
          item.id.toLowerCase().includes(term) ||
          (typeof item.name === "string" && item.name.toLowerCase().includes(term)),
      )
    : devices;
  return { ...pageRows(matches, page), total: matches.length };
}

function pageRows(devices: Asset[], requested: number) {
  const pages = Math.ceil(devices.length / devicePageSize);
  const current = Math.max(1, Math.min(requested, pages));
  const start = (current - 1) * devicePageSize;
  return { current, pages, start, rows: devices.slice(start, start + devicePageSize) };
}
