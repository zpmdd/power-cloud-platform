import type { Device } from "@/lib/power";

import type { ManualRow } from "./register-manual";
import { connectedOperating } from "./register-operating";
import type { RegisterRow } from "./registration";

export type ListedDevice = Device & { stationId?: string; model?: string };
export type CatalogEntry = {
  id: string;
  stationId: string;
  model?: string;
  manufacturer?: string;
  type?: string;
  bayCode?: string;
};
export type Rating = { stationId: string; id: string; model: string; value: number; unit: string };

export function withCatalog(
  stationId: string,
  devices: ListedDevice[],
  catalog?: CatalogEntry[],
  ratings?: Rating[],
  records?: Map<string, RegisterRow>,
) {
  const entries = new Map<string, CatalogEntry | null>();
  for (const entry of Array.isArray(catalog) ? catalog : []) {
    if (entry?.stationId !== stationId) continue;
    entries.set(entry.id, entries.has(entry.id) ? null : entry);
  }
  const capacity = new Map(
    (Array.isArray(ratings) ? ratings : []).filter((row) => row?.stationId === stationId).map((row) => [row.id, row]),
  );
  return devices.map((device) => {
    const entry = entries.get(device.id);
    const model = typeof device.model === "string" ? device.model.trim() : "";
    const assetModel = typeof entry?.model === "string" ? entry.model.trim() : "";
    const consistent = !model || !assetModel || model === assetModel;
    const manufacturer = consistent && typeof entry?.manufacturer === "string" ? entry.manufacturer.trim() : "";
    const matched = Boolean(model && model === assetModel && entry?.type === device.type && manufacturer);
    const bayCode = consistent && entry?.type === device.type ? entry.bayCode?.trim() : undefined;
    const rating = capacity.get(device.id);
    const rated =
      rating && rating.model === model && model && Number.isFinite(rating.value) && rating.unit?.trim()
        ? `${rating.value} ${rating.unit}`
        : "";
    const record = records?.get(device.id);
    return {
      ...device,
      source: "connected" as const,
      model: model || assetModel,
      manufacturer,
      matched,
      bayCode,
      ...connectedOperating(record?.stationId === stationId && record.id === device.id ? record : undefined, rated),
    };
  });
}

export type DeviceRow = ReturnType<typeof withCatalog>[number];
export const defaults = { query: "", type: "all", status: "all", source: "all", runState: "all" };
type Filters = Pick<typeof defaults, "query" | "type" | "status"> &
  Partial<Pick<typeof defaults, "source" | "runState">>;

export function registrationFor(device: DeviceRow | ManualRow, records?: Map<string, RegisterRow>) {
  return device.source === "manual" ? device : records?.get(device.id);
}

// 只取一次设备编号。空值表示链接不适用，保留空结果，不能退回首行详情。
export function consumeDeviceId(params: URLSearchParams) {
  const ids = params.getAll("deviceId");
  if (!ids.length) return;
  params.delete("deviceId");
  if (ids.length !== 1 || params.has("station") || params.has("stationId")) return "";
  return ids[0];
}

export function filterDevices<T extends DeviceRow | ManualRow>(
  rows: T[],
  filters: Filters,
  records?: Map<string, RegisterRow>,
  deviceId?: string,
) {
  // 从本站清单取回原行再分页，链接值不能直接用于请求设备详情。
  if (deviceId !== undefined) return rows.filter((row) => row.source === "connected" && row.id === deviceId);
  const keyword = filters.query.trim().toLowerCase();
  return rows.filter((device) => {
    const record = registrationFor(device, records);
    return (
      (!filters.source || filters.source === "all" || device.source === filters.source) &&
      (!filters.runState || filters.runState === "all" || device.runState === filters.runState) &&
      (filters.status === "all" || (device.source === "connected" && device.status === filters.status)) &&
      (filters.type === "all" || device.type === filters.type) &&
      [
        device.id,
        device.name,
        device.type,
        device.model,
        device.manufacturer,
        device.bayCode,
        record?.assetCode,
        record?.organization,
      ].some((value) => value?.toLowerCase().includes(keyword))
    );
  });
}

export type DraftSource = Pick<DeviceRow, "id" | "name" | "model" | "manufacturer" | "type" | "rated"> & {
  organization?: string;
  quantity?: number | null;
};

export function copySource(row: DeviceRow | ManualRow, records?: Map<string, RegisterRow>): DraftSource {
  const { id, name, type, model, manufacturer, rated, quantity } = row;
  return {
    id,
    name,
    type,
    model,
    manufacturer,
    rated,
    quantity,
    organization: registrationFor(row, records)?.organization,
  };
}

export function newDeviceFields(source: DraftSource | null) {
  return {
    设备名称: source?.name ?? "",
    设备类型: source?.type ?? "",
    设备型号: source?.model ?? "",
    厂家: source?.manufacturer ?? "",
    "额定容量/数量": source?.rated ?? "",
    运维单位: source?.organization ?? "",
    设备间隔编码: "",
    内部资产编号: "",
  };
}
