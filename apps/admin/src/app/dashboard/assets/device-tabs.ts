import type { LineTarget } from "./plant-lines";

export type LineSelection = { kind: "line"; line: LineTarget };
export type DetailTarget = { kind: "device"; id: string } | LineSelection;
export type DeviceTab = { id: string; button: HTMLButtonElement | null };

export function detailTabId(target: DetailTarget) {
  return target.kind === "device"
    ? JSON.stringify(["device", target.id])
    : JSON.stringify(["line", target.line.stationId, target.line.kind, target.line.lineName]);
}

export function rememberDeviceTab<T extends DeviceTab>(tabs: T[], entry: T) {
  if (!tabs.some((tab) => tab.id === entry.id)) return [...tabs, entry];
  return tabs.map((tab) => (tab.id === entry.id ? entry : tab));
}

export function deviceReturnTargets(tabs: DeviceTab[], id: string, currentView: HTMLButtonElement | null) {
  return [tabs.find((tab) => tab.id === id)?.button ?? null, currentView];
}
