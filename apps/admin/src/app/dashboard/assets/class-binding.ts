import type { Binding, BindingEntry, Detail, ModelClass } from "./assets";

type Device = Pick<Detail, "stationId" | "id" | "type" | "binding">;

export function bindingClass(classes: ModelClass[], device: Device, id = device.binding?.modelClassId) {
  return classes.find(
    (item) =>
      item.id === id &&
      item.type === device.type &&
      (item.stationId === undefined || item.stationId === device.stationId),
  );
}

export function bindingChange(classes: ModelClass[], device: Device, target: string, reason: string) {
  const current = bindingClass(classes, device);
  const next = bindingClass(classes, device, target);
  const version = device.binding?.version;
  const text = reason.trim();
  if (
    !current ||
    !next ||
    current.id === next.id ||
    !version ||
    !Number.isSafeInteger(version) ||
    version < 1 ||
    current.catalogVersion !== next.catalogVersion ||
    !text ||
    Array.from(text).length > 1000
  )
    return;
  const body = { version, modelClassId: next.id, reason: text };
  return current.catalogVersion === undefined ? body : { ...body, catalogVersion: current.catalogVersion };
}

export function bindingReceipt(value: Detail | null, device: Detail, change: Binding) {
  return (
    !!value &&
    value.stationId === device.stationId &&
    value.id === device.id &&
    value.name === device.name &&
    value.type === device.type &&
    value.status === device.status &&
    value.bayCode === device.bayCode &&
    value.model === device.model &&
    value.manufacturer === device.manufacturer &&
    value.attachmentId === device.attachmentId &&
    value.areaId === device.areaId &&
    value.areaName === device.areaName &&
    Array.isArray(value.areaPath) &&
    Array.isArray(device.areaPath) &&
    value.areaPath.length === device.areaPath.length &&
    value.areaPath.every((id, index) => id === device.areaPath[index]) &&
    value.componentCount === device.componentCount &&
    value.locked === device.locked &&
    value.version === device.version &&
    value.updatedAt === device.updatedAt &&
    value.marked === device.marked &&
    (value.position === null) === (device.position === null) &&
    value.position?.x === device.position?.x &&
    value.position?.y === device.position?.y &&
    value.binding?.modelClassId === change.modelClassId &&
    value.binding.version === change.version + 1
  );
}

export function validBindingHistory(rows: (BindingEntry | null)[], device: Device, classes: ModelClass[]) {
  const binding = device.binding;
  if (
    !binding ||
    !Number.isSafeInteger(binding.version) ||
    !bindingClass(classes, device) ||
    !Array.isArray(rows) ||
    rows.length !== binding.version - 1
  )
    return false;
  return rows.every(
    (row, index) =>
      row?.deviceId === device.id &&
      row.role === "operator" &&
      row.version === binding.version - index &&
      row.modelClassId === (index === 0 ? binding.modelClassId : rows[index - 1]?.beforeModelClassId) &&
      typeof row.beforeModelClassId === "string" &&
      row.beforeModelClassId !== row.modelClassId &&
      !!bindingClass(classes, device, row.beforeModelClassId) &&
      typeof row.reason === "string" &&
      !!row.reason.trim() &&
      typeof row.at === "string" &&
      Number.isFinite(Date.parse(row.at)),
  );
}
