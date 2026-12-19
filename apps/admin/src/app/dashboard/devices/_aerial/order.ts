export type Device = { id: string; name: string; type: string; model: string };
export type Order = { deviceIds: string[]; devices: Device[] };
export type TemplateRef = Order & { templateId: string; templateVersion: number; templateName: string };
export type TaskOrder = TemplateRef & {
  planId: string;
  planVersion: number;
  plannedDate: string;
  visitedDeviceIds: string[];
  arrivedDeviceId: string | null;
};

export function calendarDay(value: string) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return false;
  const day = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === value;
}

export function validDevice(row: Device, sid: string) {
  return (
    !!row &&
    typeof row.id === "string" &&
    row.id.startsWith(`${sid}-D`) &&
    /^[1-9]\d*$/.test(row.id.slice(sid.length + 2)) &&
    [row.name, row.type, row.model].every((value) => typeof value === "string" && value.trim())
  );
}

export function validOrder(order: Order, sid: string) {
  const { deviceIds, devices } = order;
  return (
    Array.isArray(deviceIds) &&
    deviceIds.length > 0 &&
    deviceIds.length <= 99 &&
    new Set(deviceIds).size === deviceIds.length &&
    Array.isArray(devices) &&
    deviceIds.length === devices.length &&
    devices.every((row, index) => validDevice(row, sid) && row.id === deviceIds[index])
  );
}

export function templateRef(row: TemplateRef): TemplateRef {
  const { templateId, templateVersion, templateName, deviceIds, devices } = row;
  return { templateId, templateVersion, templateName, deviceIds, devices };
}

export function taskSnapshot(row: TaskOrder) {
  return { ...templateRef(row), planId: row.planId, planVersion: row.planVersion, plannedDate: row.plannedDate };
}

export function sameDevice(a: Device, b?: Device) {
  return !!b && a.id === b.id && a.type === b.type && a.model === b.model && a.name === b.name;
}

export function inCatalog(row: Order, catalog: Device[]) {
  return row.devices.every((device) =>
    sameDevice(
      device,
      catalog.find((item) => item.id === device.id),
    ),
  );
}
