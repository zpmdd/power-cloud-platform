export type DeviceTab = { id: string; button: HTMLButtonElement | null };

export function rememberDeviceTab(tabs: DeviceTab[], entry: DeviceTab) {
  if (!tabs.some((tab) => tab.id === entry.id)) return [...tabs, entry];
  return tabs.map((tab) => (tab.id === entry.id ? entry : tab));
}

export function deviceReturnTargets(tabs: DeviceTab[], id: string, currentView: HTMLButtonElement | null) {
  return [tabs.find((tab) => tab.id === id)?.button ?? null, currentView];
}
