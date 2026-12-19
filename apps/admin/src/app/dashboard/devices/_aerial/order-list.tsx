import type { Device } from "./order";

export function OrderList({ devices, visited = 0 }: { devices: Device[]; visited?: number }) {
  return (
    <ol className="max-h-48 space-y-1 overflow-auto text-xs [overflow-wrap:anywhere]">
      {devices.map((device, index) => (
        <li key={device.id}>
          <span className="font-medium">
            {index + 1}. {device.id}
          </span>{" "}
          · {device.name} · {device.type} · {device.model}
          {index < visited && <span className="text-(--series-secondary)"> · 已到</span>}
        </li>
      ))}
    </ol>
  );
}
