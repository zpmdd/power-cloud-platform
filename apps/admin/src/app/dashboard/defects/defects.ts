import { ApiError, fetchFile, jsonRequest, requireCurrentActor, stationPath } from "@/lib/api";
import { type PhotoRef, type Role, validReading } from "@/lib/power";
import { stripServiceText, trimFormText } from "@/lib/service-text";

import { photoReceiptMatches, uploadedBytesMatch } from "../tasks/_components/photo-checks";
import type { StepImage } from "./defect-photos";
import { firstRecovery, instant, localTimeText } from "./elapsed";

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
  action: "seed" | "create" | "update" | "remove";
  role: "system" | "operator";
  at: string;
  reason: string;
};
export type RemovedCategory = CategoryRevision & { action: "remove"; enabled: false };
type ReportDetails = {
  discoveredBy?: string;
  affectedPowerKw?: number;
  safetyMeasures?: string;
  reportReviewType?: string;
};

export type HistoricalResult = {
  qualified: boolean | null;
  completedLate: boolean | null;
  sourceNote: string;
};

export type DepartmentMark = { value: boolean | null; sourceNote: string };

export type Withdrawal = { previousVersion: number; version: number; role: Role; at: string; reason: string };

export type Defect = ReportDetails & {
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
  historicalResult?: Omit<HistoricalResult, "sourceNote"> & { version: number; recordedAt: string };
  status: Status;
  version: number;
  result: string;
  withdrawal?: Withdrawal;
};
type ReportText = Pick<Defect, "description" | "location">;
export type Correction = { before: ReportText; after: ReportText };
// 旧调用方（含关联来源单）的事件集合保持原样。原单按号读回另含订正和撤回。
export type Detail<Extra extends "correct" | "withdraw" = never> = Defect & {
  imageryId?: string;
  history: (Pick<Defect, "version" | "status" | "discoveredAt" | "recoveredAt" | "recoverySeconds"> & {
    action: "report" | Action | Extra;
    correction?: Correction;
    before?: Defect;
    role: Role;
    at: string;
    note: string;
    proposedLostKwh?: number;
    confirmedLostKwh?: number;
    historicalResult?: HistoricalResult;
    departmentMark?: DepartmentMark;
    photos?: PhotoRef[];
  })[];
};
export type OrderDetail = Detail<"correct" | "withdraw">;
type DurationCounts = Record<Exclude<keyof typeof elapsedRanges, "known">, number>;
export type Stats = {
  stationId: string;
  monthQualification?: { month: string; completed: number; recorded: number; qualified: number | null };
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
  return localTimeText(at) ?? "时刻或时区不明";
}

export function elapsedText(seconds?: number | null) {
  if (seconds == null || !Number.isSafeInteger(seconds) || seconds < 0) return "未知";
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return [hours && `${hours} 小时`, minutes && `${minutes} 分`, `${seconds % 60} 秒`].filter(Boolean).join(" ");
}

export function categoryStatus(item: ManagedCategory) {
  if ("action" in item && item.action === "remove") return "已移出";
  return item.enabled ? "已启用" : "已停用";
}

export function categoryLabel(item: Category | ManagedCategory, showType = true) {
  const prefix = showType ? `${item.deviceType} · ` : "";
  const status = "enabled" in item && !item.enabled ? `（${categoryStatus(item)}）` : "";
  return `${prefix}「${item.name}」${status}`;
}

export const categoryPath = (stationId: string, id: string) =>
  stationPath(stationId, `defects/categories/${encodeURIComponent(id)}`);

type RemovalRequest = ManagedCategory & { stationId: string; confirmed: true; reason: string };
export type CategoryRemovalResult = { request: RemovalRequest; at: string };

export function categoryRemovalRequest(
  stationId: string,
  item: ManagedCategory,
  confirmed: boolean,
  reason: string,
): RemovalRequest | undefined {
  const why = trimFormText(reason);
  if (!confirmed || !why || Array.from(why).length > 1000 || !validCategoryRows([item], false)) return;
  const { id, name, deviceType, limitHours, enabled, version } = item;
  return { stationId, id, name, deviceType, limitHours, enabled, version, confirmed, reason: why };
}

export function matchesCategoryRemoval(request: RemovalRequest, row?: RemovedCategory | null): row is RemovedCategory {
  return (
    row?.id === request.id &&
    row.name === request.name &&
    row.deviceType === request.deviceType &&
    row.limitHours === request.limitHours &&
    Number.isSafeInteger(row.version) &&
    row.version === request.version + 1 &&
    row.enabled === false &&
    row.action === "remove" &&
    row.reason === request.reason &&
    row.role === "operator" &&
    instant(row.at) !== null &&
    row.at.endsWith("+08:00")
  );
}

export async function removeCategory(
  role: Role,
  request: RemovalRequest,
  signal: AbortSignal,
  actorId?: string,
): Promise<CategoryRemovalResult> {
  const { stationId, id } = request;
  requireCurrentActor({ stationId, role, actorId }, signal);
  const saved = await jsonRequest<RemovedCategory | null>(role, `${categoryPath(stationId, id)}/remove`, signal, {
    method: "POST",
    body: request,
  });
  if (!matchesCategoryRemoval(request, saved)) throw new ApiError("未能核对类别移出回执。", 409);
  return { request, at: saved.at };
}

export function saveCategory(
  role: Role,
  stationId: string,
  signal: AbortSignal,
  values: Omit<Category, "id">,
  change?: { item: ManagedCategory; enabled: boolean; reason: string },
  actorId?: string | null,
) {
  requireCurrentActor({ stationId, role, actorId }, signal);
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
export function lossForReview(item: OrderDetail): { amount?: number; error?: string } {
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

export function parseReviewType(value: string) {
  const text = trimFormText(value);
  return [...text].length <= 80 && !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(text) ? text : null;
}

export function reportDetails(person: string, power: string, measures: string, reviewType = ""): ReportDetails | null {
  const discoveredBy = trimFormText(person);
  const kw = power.trim();
  const safetyMeasures = trimFormText(measures);
  const reportReviewType = parseReviewType(reviewType);
  if (reportReviewType === null) return null;
  if (kw && !/^\d{1,12}(?:\.\d{1,3})?$/.test(kw)) return null;
  return {
    ...(discoveredBy && { discoveredBy }),
    ...(kw && { affectedPowerKw: Number(kw) }),
    ...(safetyMeasures && { safetyMeasures }),
    ...(reportReviewType && { reportReviewType }),
  };
}

export function powerText(value?: number) {
  return typeof value === "number" && Number.isFinite(value) ? value.toFixed(3) : "—";
}

type Report = ReportDetails &
  Pick<Defect, "description" | "location" | "level" | "shutdown"> & {
    deviceId: string;
    categoryId: string;
    categoryVersion?: number;
    lostKwh?: number;
    discoveredAt?: string;
  };

export function validCategoryRows(rows: unknown, legacy: boolean): rows is (Category & { version?: number })[] {
  if (!Array.isArray(rows)) return false;
  const ids = new Set<string>();
  for (const row of rows) {
    if (
      typeof row?.id !== "string" ||
      !row.id.trim() ||
      ids.has(row.id) ||
      typeof row.name !== "string" ||
      !row.name.trim() ||
      typeof row.deviceType !== "string" ||
      !Number.isSafeInteger(row.limitHours) ||
      row.limitHours < 1 ||
      (legacy ? "version" in row : !Number.isSafeInteger(row.version) || row.version < 1)
    ) {
      return false;
    }
    ids.add(row.id);
  }
  return true;
}

export function validReportCategories(rows: unknown, legacy: boolean): rows is (Category & { version?: number })[] {
  return (
    validCategoryRows(rows, legacy) &&
    rows.every((row) => !("action" in row && row.action === "remove") && !("enabled" in row && row.enabled === false))
  );
}

export function reportDefect(
  role: Role,
  stationId: string,
  signal: AbortSignal,
  report: Report,
  actorId?: string | null,
) {
  requireCurrentActor({ stationId, role, actorId }, signal);
  return jsonRequest<Detail | null>(role, stationPath(stationId, "defects"), signal, { method: "POST", body: report });
}

type Event = OrderDetail["history"][number];

function sameResult(a?: HistoricalResult, b?: HistoricalResult) {
  if (!a || !b) return a === b;
  return a.qualified === b.qualified && a.completedLate === b.completedLate && a.sourceNote === b.sourceNote;
}

function sameMark(a?: DepartmentMark, b?: DepartmentMark) {
  if (!a || !b) return a === b;
  return a.value === b.value && a.sourceNote === b.sourceNote;
}

function sameText(a?: ReportText, b?: ReportText) {
  if (!a || !b) return a === b;
  return a.description === b.description && (a.location ?? "") === (b.location ?? "");
}

// 只允许追加一步。逐字段比对原始记录，照片按原顺序核对全部引用，不依赖对象属性顺序。
function retainsStep(previous: Event, saved: Event | undefined, version: number) {
  return (
    previous.version === version &&
    saved?.version === version &&
    saved.action === previous.action &&
    saved.status === previous.status &&
    saved.role === previous.role &&
    saved.at === previous.at &&
    saved.note === previous.note &&
    saved.discoveredAt === previous.discoveredAt &&
    saved.recoveredAt === previous.recoveredAt &&
    saved.recoverySeconds === previous.recoverySeconds &&
    saved.proposedLostKwh === previous.proposedLostKwh &&
    saved.confirmedLostKwh === previous.confirmedLostKwh &&
    sameText(previous.correction?.before, saved.correction?.before) &&
    sameText(previous.correction?.after, saved.correction?.after) &&
    sameResult(previous.historicalResult, saved.historicalResult) &&
    sameMark(previous.departmentMark, saved.departmentMark) &&
    photoReceiptMatches(previous.photos ?? [], saved.photos, [])
  );
}

export function confirmedCorrection(item: OrderDetail, after: ReportText, reason: string, saved: OrderDetail | null) {
  if (!saved || !Array.isArray(saved.history) || saved.history.length !== item.version + 1) return false;
  const step = saved.history.at(-1);
  return (
    saved.stationId === item.stationId &&
    saved.id === item.id &&
    saved.version === item.version + 1 &&
    saved.status === "reported" &&
    saved.deviceId === item.deviceId &&
    saved.categoryId === item.categoryId &&
    saved.reportedAt === item.reportedAt &&
    saved.discoveredAt === item.discoveredAt &&
    saved.discoveredBy === item.discoveredBy &&
    saved.affectedPowerKw === item.affectedPowerKw &&
    saved.safetyMeasures === item.safetyMeasures &&
    saved.reportReviewType === item.reportReviewType &&
    saved.shutdown === item.shutdown &&
    saved.lostKwh === item.lostKwh &&
    saved.level === item.level &&
    sameText(saved, after) &&
    item.history.every((previous, index) => retainsStep(previous, saved.history[index], index + 1)) &&
    step?.version === saved.version &&
    step.action === "correct" &&
    step.role === "operator" &&
    step.status === saved.status &&
    instant(step.at) !== null &&
    step.note === reason &&
    sameText(item, step.correction?.before) &&
    sameText(after, step.correction?.after)
  );
}

export async function correctDefect(
  role: Role,
  item: OrderDetail,
  signal: AbortSignal,
  after: ReportText,
  reason: string,
  actorId?: string,
) {
  requireCurrentActor({ role, stationId: item.stationId, actorId }, signal);
  const saved = await jsonRequest<OrderDetail | null>(role, `${detailPath(item.stationId, item.id)}/actions`, signal, {
    method: "POST",
    body: {
      action: "correct",
      version: item.version,
      description: after.description,
      location: after.location,
      reason,
    },
  });
  if (!saved || !confirmedCorrection(item, after, reason, saved)) {
    throw new ApiError("未能核对订正结果，请重新加载后查看原单履历。", 409);
  }
  return saved;
}

// 比较原单的业务值，版本和新增事件单独核对。
function sameReport(a: Defect, b: Defect) {
  const fields = [
    "stationId",
    "id",
    "deviceId",
    "deviceName",
    "deviceType",
    "categoryId",
    "categoryName",
    "description",
    "location",
    "level",
    "shutdown",
    "lostKwh",
    "reportedAt",
    "discoveredAt",
    "discoveredBy",
    "affectedPowerKw",
    "safetyMeasures",
    "reportReviewType",
    "status",
    "result",
    "startedAt",
    "recoveredAt",
    "recoverySeconds",
    "archivedAt",
    "elapsedSeconds",
  ] as const;
  return fields.every((field) => a[field] === b[field]);
}

export function matchesWithdrawalTarget(target: Defect, item: OrderDetail) {
  return (
    !item.withdrawal &&
    !item.imageryId &&
    item.status === "reported" &&
    target.version === item.version &&
    sameReport(target, item) &&
    Array.isArray(item.history) &&
    item.history.length === item.version &&
    item.history.every((step, index) => step.version === index + 1 && step.action === (index ? "correct" : "report"))
  );
}

export function withdrawalBefore(item: OrderDetail) {
  const mark = item.withdrawal;
  if (!Array.isArray(item.history)) return;
  const last = item.history.at(-1);
  if (
    mark &&
    item.status === "reported" &&
    mark.version === item.version &&
    mark.previousVersion === item.version - 1 &&
    item.history.length === item.version &&
    item.history.every((event, index) => event.version === index + 1) &&
    last?.action === "withdraw" &&
    last.version === item.version &&
    last.status === item.status &&
    last.role === mark.role &&
    last.at === mark.at &&
    instant(mark.at) !== null &&
    last.note === mark.reason &&
    mark.reason &&
    last.before?.version === mark.previousVersion &&
    sameReport(last.before, item)
  )
    return last.before;
}

export function confirmedWithdrawal(item: OrderDetail, reason: string, saved: OrderDetail | null) {
  if (
    !saved ||
    saved.version !== item.version + 1 ||
    saved.withdrawal?.reason !== reason ||
    saved.withdrawal.role !== "operator"
  )
    return false;
  const before = withdrawalBefore(saved);
  return (
    !!before &&
    sameReport(item, before) &&
    item.history.length === item.version &&
    item.history.every((step, index) => retainsStep(step, saved.history[index], index + 1))
  );
}

export async function withdrawDefect(
  role: Role,
  item: OrderDetail,
  signal: AbortSignal,
  reason: string,
  actorId?: string,
) {
  requireCurrentActor({ role, stationId: item.stationId, actorId }, signal);
  const saved = await jsonRequest<OrderDetail | null>(role, `${detailPath(item.stationId, item.id)}/actions`, signal, {
    method: "POST",
    body: { action: "withdraw", version: item.version, reason },
  });
  if (!saved || !confirmedWithdrawal(item, reason, saved)) {
    throw new ApiError("未能核对撤回结果，请按原单号查阅履历，勿重复提交。", 409);
  }
  return saved;
}

function recoveryMatches(step: Event, item: OrderDetail, recoveredAt?: string) {
  const local = recoveredAt?.replace(/\+08:00$/, "");
  const expected = local ? `${local}${local.length === 16 ? ":00" : ""}+08:00` : null;
  const start = firstRecovery(item.discoveredAt);
  const end = instant(expected);
  const seconds = start !== null && end !== null && end >= start ? Math.floor((end - start) / 1000) : null;
  return (
    (step.recoveredAt ?? null) === expected &&
    (item.recoveredAt ?? null) === expected &&
    (step.recoverySeconds ?? null) === seconds &&
    (item.recoverySeconds ?? null) === seconds
  );
}

export async function changeDefect(
  role: Role,
  item: OrderDetail,
  signal: AbortSignal,
  action: Action,
  note: string,
  recoveredAt?: string,
  photos: StepImage[] = [],
  {
    actorId,
    proposedLostKwh,
    confirmLostKwh,
    historicalResult,
    departmentMark,
  }: {
    actorId?: string | null;
    proposedLostKwh?: number;
    confirmLostKwh?: number;
    historicalResult?: HistoricalResult;
    departmentMark?: DepartmentMark;
  } = {},
) {
  if (
    [historicalResult, departmentMark].some(
      (entry) => entry && (action !== "progress" || !trimFormText(entry.sourceNote)),
    )
  ) {
    throw new ApiError("仅记录进展时可补录虚构历史资料，请填写来源说明。", 400);
  }
  if (
    proposedLostKwh !== undefined &&
    (action !== "submit" || !canProposeLoss(role, item) || !validLoss(proposedLostKwh))
  ) {
    throw new ApiError("仅运行员提交消缺结果时可补报未知损失电量，请填写 0 至 1,000,000,000 的整数。", 400);
  }
  const review = action === "archive" || action === "return";
  if (permission(role, item.status) !== (review ? "review" : "submit")) {
    throw new ApiError("当前身份或工单状态不能办理此操作。", 403);
  }
  if (action === "archive") {
    const { amount, error } = lossForReview(item);
    if (error || amount !== confirmLostKwh) {
      throw new ApiError(error ?? "请核对并确认本次提交的补报损失电量。", 409);
    }
  } else if (confirmLostKwh !== undefined) {
    throw new ApiError("仅审核归档时可确认补报损失电量。", 400);
  }
  if (photos.length && action !== "progress" && action !== "submit") {
    throw new ApiError("仅记录进展和提交处理结果时可以附图。", 400);
  }
  const scope = { stationId: item.stationId, role, actorId };
  const path = detailPath(item.stationId, item.id);
  const content = note.trim();
  requireCurrentActor(scope, signal);
  const updated = await jsonRequest<OrderDetail | null>(role, `${path}/actions`, signal, {
    method: "POST",
    body: {
      action,
      note: content,
      version: item.version,
      ...(proposedLostKwh !== undefined ? { proposedLostKwh } : {}),
      ...(confirmLostKwh !== undefined ? { confirmLostKwh } : {}),
      ...(historicalResult ? { historicalResult } : {}),
      ...(departmentMark ? { departmentMark } : {}),
      ...(action === "submit" && recoveredAt ? { recoveredAt } : {}),
      ...(photos.length ? { photos: photos.map(({ name, dataUrl }) => ({ name, dataUrl })) } : {}),
    },
  }).catch((error) => {
    if (
      (historicalResult || departmentMark || proposedLostKwh !== undefined || confirmLostKwh !== undefined) &&
      error instanceof ApiError &&
      error.status === 400 &&
      error.message === "当前操作不支持该字段"
    ) {
      const feature = historicalResult || departmentMark ? "虚构历史资料补录" : "损失电量补报";
      throw new ApiError(`当前服务不支持${feature}，请更新服务后重试。本次填写和选图已保留。`, 400);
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
    updated.discoveredBy !== item.discoveredBy ||
    updated.affectedPowerKw !== item.affectedPowerKw ||
    updated.safetyMeasures !== item.safetyMeasures ||
    updated.reportReviewType !== item.reportReviewType ||
    (updated.discoveredAt ?? null) !== (item.discoveredAt ?? null) ||
    updated.version !== item.version + 1
  ) {
    throw new ApiError("返回的工单或版本与本次操作不一致，请重新加载核对。", 409);
  }
  const last = updated.history.at(-1);
  const status = {
    start: item.status,
    progress: item.status,
    submit: "submitted",
    return: "returned",
    archive: "archived",
  }[action];
  const remark = stripServiceText(content);
  if (
    item.history.length !== item.version ||
    updated.history.length !== updated.version ||
    !item.history.every((step, index) => retainsStep(step, updated.history[index], index + 1)) ||
    last?.version !== updated.version ||
    last.action !== action ||
    last.role !== role ||
    last.status !== status ||
    updated.status !== status ||
    last.note !== remark ||
    !sameResult(last.historicalResult, historicalResult) ||
    !sameMark(last.departmentMark, departmentMark) ||
    instant(last.at) === null ||
    last.discoveredAt !== undefined ||
    (action !== "submit" && (last.recoveredAt !== undefined || last.recoverySeconds !== undefined)) ||
    updated.result !== (action === "submit" ? remark : item.result) ||
    (action === "submit" && !recoveryMatches(last, updated, recoveredAt)) ||
    (action === "start" && updated.startedAt !== last.at) ||
    (action === "archive" && updated.archivedAt !== last.at)
  ) {
    throw new ApiError("工单回执与原历史或本次操作不一致，请重新加载核对，避免重复提交。", 409);
  }
  if (
    updated.lostKwh !== (confirmLostKwh ?? item.lostKwh) ||
    last.proposedLostKwh !== proposedLostKwh ||
    last.confirmedLostKwh !== confirmLostKwh
  ) {
    throw new ApiError("损失电量回执与本次操作不一致，请重新加载核对历次记录，避免重复提交。", 409);
  }
  if (!photoReceiptMatches(photos, last.photos, item.history)) {
    throw new ApiError("服务未确认本步的全部附图，请重新加载核对处理记录，避免重复提交。", 409);
  }
  if (photos.length) {
    const verified = await uploadedBytesMatch(photos, last.photos, signal, (id, lifetime) => {
      requireCurrentActor(scope, lifetime);
      return fetchFile(role, `${path}/photos/${encodeURIComponent(id)}`, lifetime);
    });
    if (!verified) throw new ApiError("本步可能已保存，未能按编号核对新附图。请重新加载后查看，勿重复提交。", 409);
  }
  return updated;
}
