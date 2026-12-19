import { ApiError, fetchFile, jsonRequest, stationPath } from "@/lib/api";
import { type PhotoRef, type Role, timestamp, validReading } from "@/lib/power";

import { photoReceiptMatches, uploadedBytesMatch } from "../tasks/_components/photo-checks";
import type { StepImage } from "./defect-photos";
import { instant } from "./elapsed";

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
  deviceId: string | null;
  deviceName: string;
  deviceType: string | null;
  categoryId: string | null;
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
  imageryId?: string;
  history: (Pick<Defect, "version" | "status" | "discoveredAt" | "recoveredAt" | "recoverySeconds"> & {
    action: "report" | Action;
    role: Role;
    at: string;
    note: string;
    proposedLostKwh?: number;
    confirmedLostKwh?: number;
    photos?: PhotoRef[];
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
  if (!at) return "未记录";
  return instant(at) === null ? "时刻或时区不明" : timestamp(at);
}

export function elapsedText(seconds?: number | null) {
  if (seconds == null || !Number.isSafeInteger(seconds) || seconds < 0) return "未知";
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return [hours && `${hours} 小时`, minutes && `${minutes} 分`, `${seconds % 60} 秒`].filter(Boolean).join(" ");
}

export function categoryLabel(item: Category | ManagedCategory, showType = true) {
  const prefix = showType ? `${item.deviceType} · ` : "";
  const status = "enabled" in item && !item.enabled ? "（已停用）" : "";
  return `${prefix}「${item.name}」${status}`;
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

export function canProposeLoss(role: Role, item: Defect) {
  return item.lostKwh === null && permission(role, item.status) === "submit";
}

export function validLoss(value: number) {
  return Number.isSafeInteger(value) && validReading(String(value));
}

export function parseLossInput(value: string) {
  const text = value.trim();
  if (!text) return undefined;
  return validReading(text) ? Number(text) : null;
}

// 只认待审末版。退回前的补报仅供历史对照，不能作为本轮确认值。
export function lossForReview(item: Detail): { amount?: number; error?: string } {
  if (item.status !== "submitted") return {};
  const step = item.history.at(-1);
  if (
    step?.action !== "submit" ||
    step.version !== item.version ||
    step.status !== "submitted" ||
    step.role !== "operator" ||
    (step.proposedLostKwh !== undefined && (item.lostKwh !== null || !validLoss(step.proposedLostKwh)))
  ) {
    return { error: "待审核版本或补报电量异常，请重新加载核对后再归档。" };
  }
  return { amount: step.proposedLostKwh };
}

export const detailPath = (stationId: string, id: string) =>
  stationPath(stationId, `defects/${encodeURIComponent(id)}`);

type Report = Pick<Defect, "description" | "location" | "level" | "shutdown"> & {
  deviceId: string;
  categoryId: string;
  lostKwh?: number;
  discoveredAt?: string;
};

export function reportDefect(role: Role, stationId: string, signal: AbortSignal, report: Report) {
  return jsonRequest<Detail>(role, stationPath(stationId, "defects"), signal, { method: "POST", body: report });
}

export async function changeDefect(
  role: Role,
  item: Detail,
  signal: AbortSignal,
  action: Action,
  note: string,
  recoveredAt?: string,
  photos: StepImage[] = [],
  { proposedLostKwh, confirmLostKwh }: { proposedLostKwh?: number; confirmLostKwh?: number } = {},
) {
  if (
    proposedLostKwh !== undefined &&
    (action !== "submit" || !canProposeLoss(role, item) || !validLoss(proposedLostKwh))
  ) {
    throw new ApiError("仅运行员提交消缺结果时可补报未知损失电量，请填写 0 至 1,000,000,000 的整数。", 400);
  }
  if (action === "archive") {
    const { amount, error } = lossForReview(item);
    if (permission(role, item.status) !== "review") throw new ApiError("当前身份或状态不能归档。", 403);
    if (error || amount !== confirmLostKwh) {
      throw new ApiError(error ?? "请核对并确认本次提交的补报损失电量。", 409);
    }
  } else if (confirmLostKwh !== undefined) {
    throw new ApiError("仅审核归档时可确认补报损失电量。", 400);
  }
  if (photos.length && action !== "progress" && action !== "submit") {
    throw new ApiError("仅记录进展和提交处理结果时可以附图。", 400);
  }
  const updated = await jsonRequest<Detail | null>(role, `${detailPath(item.stationId, item.id)}/actions`, signal, {
    method: "POST",
    body: {
      action,
      note: note.trim(),
      version: item.version,
      ...(proposedLostKwh !== undefined ? { proposedLostKwh } : {}),
      ...(confirmLostKwh !== undefined ? { confirmLostKwh } : {}),
      ...(action === "submit" && recoveredAt ? { recoveredAt } : {}),
      ...(photos.length ? { photos: photos.map(({ name, dataUrl }) => ({ name, dataUrl })) } : {}),
    },
  }).catch((error) => {
    if (
      (proposedLostKwh !== undefined || confirmLostKwh !== undefined) &&
      error instanceof ApiError &&
      error.status === 400 &&
      error.message === "当前操作不支持该字段"
    ) {
      throw new ApiError("当前服务不支持损失电量补报，请更新服务后重试。本次填写和选图已保留。", 400);
    }
    if (photos.length && error instanceof ApiError && error.status === 400) {
      const message =
        error.message === "当前操作不支持该字段"
          ? "当前服务不支持消缺附图，请更新服务后重试"
          : `${error.message}，请核对后重试`;
      throw new ApiError(`${message}。文字和选图已保留。`, 400);
    }
    throw error;
  });
  if (
    !updated ||
    !Array.isArray(updated.history) ||
    updated.stationId !== item.stationId ||
    updated.id !== item.id ||
    updated.version !== item.version + 1
  ) {
    throw new ApiError("返回的工单或版本与本次操作不一致，请重新加载核对。", 409);
  }
  const last = updated.history.at(-1);
  const priorLossChanged = item.history.some((step, index) => {
    const saved = updated.history[index];
    return (
      step.proposedLostKwh !== saved?.proposedLostKwh ||
      (step.proposedLostKwh !== undefined && (saved.version !== step.version || saved.action !== "submit"))
    );
  });
  if (
    priorLossChanged ||
    updated.lostKwh !== (confirmLostKwh ?? item.lostKwh) ||
    last?.proposedLostKwh !== proposedLostKwh ||
    last?.confirmedLostKwh !== confirmLostKwh ||
    ((proposedLostKwh !== undefined || confirmLostKwh !== undefined) &&
      (updated.history.length !== item.history.length + 1 ||
        last?.version !== updated.version ||
        last.action !== action ||
        last.role !== role ||
        last.status !== updated.status ||
        updated.status !== (action === "submit" ? "submitted" : "archived")))
  ) {
    throw new ApiError("损失电量回执与本次操作不一致，请重新加载核对历次记录，避免重复提交。", 409);
  }
  if (action === "progress" || action === "submit") {
    const steps = updated.history.filter((event) => event && event.version === updated.version);
    if (
      steps.length !== 1 ||
      steps[0].action !== action ||
      !photoReceiptMatches(photos, steps[0].photos, item.history)
    ) {
      throw new ApiError("服务未确认本步的全部附图，请重新加载核对处理记录，避免重复提交。", 409);
    }
    const verified = await uploadedBytesMatch(photos, steps[0].photos, signal, (id, lifetime) =>
      fetchFile(role, `${detailPath(item.stationId, item.id)}/photos/${encodeURIComponent(id)}`, lifetime),
    );
    if (!verified) throw new ApiError("本步可能已保存，未能按编号核对新附图。请重新加载后查看，勿重复提交。", 409);
  }
  return updated;
}
