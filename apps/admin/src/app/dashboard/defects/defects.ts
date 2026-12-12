import { jsonRequest, stationPath } from "@/lib/api";
import type { Role } from "@/lib/power";

export const levels = { general: "一般", major: "重大", critical: "紧急" };
export const statuses = { reported: "待消缺", submitted: "待审核", returned: "已退回", archived: "已归档" };
export type Status = keyof typeof statuses;
export type Action = "submit" | "return" | "archive";
export type Category = { id: string; deviceType: string; name: string; limitHours: number };
export type Defect = {
  id: string;
  stationId: string;
  deviceId: string;
  deviceName: string;
  deviceType: string;
  categoryId: string;
  categoryName: string;
  description: string;
  location: string;
  level: keyof typeof levels;
  shutdown: boolean;
  lostKwh: number | null;
  reportedAt: string;
  status: Status;
  version: number;
  result: string;
};
export type Detail = Defect & {
  history: { version: number; action: "report" | Action; status: Status; role: Role; at: string; note: string }[];
};
export type Stats = {
  stationId: string;
  total: number;
  open: number;
  byStatus: Record<Status, number>;
  byCategory: Record<string, number>;
  byDeviceType: Record<string, number>;
};

export function queryFor(filters: Record<string, string>) {
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(filters)) {
    if (value.trim()) query.set(name, value.trim());
  }
  return query.size ? `?${query.toString()}` : "";
}

export function permission(role: Role, status: Status) {
  if (role === "operator" && (status === "reported" || status === "returned")) return "submit";
  if (role === "reviewer" && status === "submitted") return "review";
  return null;
}

export const detailPath = (stationId: string, id: string) =>
  stationPath(stationId, `defects/${encodeURIComponent(id)}`);

type Report = Pick<Defect, "deviceId" | "categoryId" | "description" | "location" | "level" | "shutdown"> & {
  lostKwh?: number;
};

export function reportDefect(role: Role, stationId: string, signal: AbortSignal, report: Report) {
  return jsonRequest<Detail>(role, stationPath(stationId, "defects"), signal, { method: "POST", body: report });
}

export function changeDefect(role: Role, item: Detail, signal: AbortSignal, action: Action, note: string) {
  return jsonRequest<Detail>(role, `${detailPath(item.stationId, item.id)}/actions`, signal, {
    method: "POST",
    body: { action, note: note.trim(), version: item.version },
  });
}
