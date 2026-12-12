import { jsonRequest, stationPath } from "@/lib/api";
import { type Role, timestamp } from "@/lib/power";

export const levels = { general: "一般", major: "重大", critical: "紧急" };
export const statuses = { reported: "待消缺", submitted: "待审核", returned: "已退回", archived: "已归档" };
export const shutdownStates = { true: "已停机", false: "未停机" };
export const elapsedRanges = {
  lt1h: "不足 1 小时",
  "1to24h": "1 至不足 24 小时",
  gte24h: "至少 24 小时",
  unknown: "耗时未知",
  known: "耗时已知",
};
export type DrillField = "status" | "categoryId" | "deviceType" | "deviceId" | "shutdown" | "elapsed" | "recovery";
export type Status = keyof typeof statuses;
export type Action = "start" | "progress" | "submit" | "return" | "archive";
export type Category = { id: string; deviceType: string; name: string; limitHours: number };
export type ManagedCategory = Category & { enabled: boolean; version: number };
export type CategoryRevision = ManagedCategory & {
  action: "seed" | "create" | "update";
  role: "system" | "operator";
  at: string;
  reason: string;
};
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
  discoveredAt?: string | null;
  startedAt?: string | null;
  recoveredAt?: string | null;
  recoverySeconds?: number | null;
  archivedAt?: string | null;
  elapsedSeconds?: number | null;
  status: Status;
  version: number;
  result: string;
};
export type Detail = Defect & {
  history: (Pick<Defect, "version" | "status" | "discoveredAt" | "recoveredAt" | "recoverySeconds"> & {
    action: "report" | Action;
    role: Role;
    at: string;
    note: string;
  })[];
};
type DurationCounts = Record<Exclude<keyof typeof elapsedRanges, "known">, number>;
export type Stats = {
  stationId: string;
  total: number;
  open: number;
  byStatus: Record<Status, number>;
  byCategory: Record<string, number>;
  byDeviceType: Record<string, number>;
  byDevice?: Record<string, number>;
  byShutdown?: Record<keyof typeof shutdownStates, number>;
  byElapsed?: DurationCounts;
  averageElapsedSeconds?: number | null;
  byRecovery?: DurationCounts;
  averageRecoverySeconds?: number | null;
};

export function timeText(at?: string | null) {
  return at && Number.isFinite(Date.parse(at)) ? timestamp(at) : "未记录";
}

export function elapsedText(seconds?: number | null) {
  if (seconds == null || !Number.isSafeInteger(seconds) || seconds < 0) return "未知";
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return [hours && `${hours} 小时`, minutes && `${minutes} 分`, `${seconds % 60} 秒`].filter(Boolean).join(" ");
}

export function categoryLabel(item: Category | ManagedCategory, showType = true) {
  const prefix = showType ? `${item.deviceType} · ` : "";
  return prefix + item.name + ("enabled" in item && !item.enabled ? "（已停用）" : "");
}

export const categoryPath = (stationId: string, id: string) =>
  stationPath(stationId, `defects/categories/${encodeURIComponent(id)}`);

export function saveCategory(
  role: Role,
  stationId: string,
  signal: AbortSignal,
  values: Omit<Category, "id">,
  change?: { item: ManagedCategory; enabled: boolean; reason: string },
) {
  const { name, limitHours, deviceType } = values;
  if (!change) {
    return jsonRequest<ManagedCategory>(role, stationPath(stationId, "defects/categories"), signal, {
      method: "POST",
      body: { deviceType, name, limitHours },
    });
  }
  const { item, enabled, reason } = change;
  return jsonRequest<ManagedCategory>(role, categoryPath(stationId, item.id), signal, {
    method: "PUT",
    body: { name, limitHours, enabled, version: item.version, reason },
  });
}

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
  discoveredAt?: string;
};

export function reportDefect(role: Role, stationId: string, signal: AbortSignal, report: Report) {
  return jsonRequest<Detail>(role, stationPath(stationId, "defects"), signal, { method: "POST", body: report });
}

export function changeDefect(
  role: Role,
  item: Detail,
  signal: AbortSignal,
  action: Action,
  note: string,
  recoveredAt?: string,
) {
  return jsonRequest<Detail>(role, `${detailPath(item.stationId, item.id)}/actions`, signal, {
    method: "POST",
    body: {
      action,
      note: note.trim(),
      version: item.version,
      ...(action === "submit" && recoveredAt ? { recoveredAt } : {}),
    },
  });
}
