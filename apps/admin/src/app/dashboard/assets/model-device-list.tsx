import type { Asset, Model } from "./assets";

export type ModelListing = Omit<Model, "deviceIds"> & { deviceIds?: string[] | null };
type ModelRow = { model: Model; members: Asset[] };

function hasText(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

// 两个列表使用相同的站点和筛选条件。读取之间若有设备调出或调入，应一起重读。
export function matchModelDevices(models: ModelListing[], devices: Asset[], stationId: string): ModelRow[] | undefined {
  if (!Array.isArray(models) || !Array.isArray(devices)) return;
  const groups = new Map<string, Map<string, Asset>>();
  const seen = new Set<string>();
  for (const device of devices) {
    if (device.stationId !== stationId || !hasText(device.id) || seen.has(device.id)) return;
    seen.add(device.id);
    const group = groups.get(device.model) ?? new Map<string, Asset>();
    group.set(device.id, device);
    groups.set(device.model, group);
  }

  const rows: ModelRow[] = [];
  for (const model of models) {
    if (!hasText(model?.model) || ("stationId" in model && model.stationId !== stationId)) return;
    const group = groups.get(model.model);
    if (!group || group.size !== model.deviceCount) return;
    // 旧响应若省略编号，仅在同一筛选结果中按型号、设备数核对后补齐。
    const ids = model.deviceIds ?? [...group.keys()];
    if (!Array.isArray(ids) || ids.length !== group.size || new Set(ids).size !== group.size) return;
    const members: Asset[] = [];
    for (const id of ids) {
      const device = group.get(id);
      if (!device) return;
      members.push(device);
    }
    rows.push({ model: { ...model, deviceIds: ids }, members });
    groups.delete(model.model);
  }
  if (groups.size) return;
  return rows;
}

export function ModelDeviceList({ members }: { members: Asset[] }) {
  return (
    <ul className="space-y-1.5 [overflow-wrap:anywhere]">
      {members.map(({ id, name }) => (
        <li key={id}>
          <span className="whitespace-pre-wrap">{hasText(name) ? name : "未提供设备名称"}</span>
          <span className="text-muted-foreground block text-xs">{id}</span>
        </li>
      ))}
    </ul>
  );
}
