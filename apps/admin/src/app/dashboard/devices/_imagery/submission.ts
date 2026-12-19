import { ApiError, checkExpiry, identityState, jsonRequest, localIdentity, stationPath } from "@/lib/api";

import type { Pair, Selected } from "./photos";
import {
  type Action,
  type Case,
  can,
  channels,
  includesDevice,
  isBatch,
  type Mark,
  type Overview,
  type Point,
  type Scope,
  validCase,
  validNote,
  validOverview,
  validPoint,
} from "./records";

export type Draft = {
  deviceId: string;
  taskId: string;
  photos: Partial<Pair>;
  point?: Point;
  finding: Mark["finding"] | "";
  note: string;
  categoryId: string;
  categoryVersion?: number;
};

function requireInput(ok: unknown, message: string): asserts ok {
  if (!ok) throw new ApiError(message, 400);
}

function photo(file: Selected) {
  return { name: file.name, dataUrl: file.dataUrl };
}
export function prepare(scope: Scope, data: Overview, row: Case | undefined, action: Action, draft: Draft) {
  if (scope.stationId !== data.stationId || !can(scope, action, row))
    throw new ApiError("当前身份或步骤不允许此操作。", 403);
  const { deviceId, taskId, point, finding, photos } = draft;
  const base = stationPath(scope.stationId, "imagery");
  const requestId = crypto.randomUUID();
  const body: Record<string, unknown> = { requestId };
  const expected: Record<string, unknown> = {
    requestId,
    action,
    role: scope.role,
    actorId: scope.actorId,
    version: (row?.version ?? 0) + 1,
  };
  let path = base;
  if (row) {
    body.version = row.version;
    path += `/${row.id}/${action === "recapture" ? "recapture" : "actions"}`;
  }
  if (action === "capture" || action === "recapture") {
    const task = data.tasks.find((t) => t.id === taskId);
    requireInput(task, "请选择已完成的本站航巡任务。");
    requireInput(
      data.devices.some((d) => d.id === deviceId) && (!row || row.deviceId === deviceId),
      "请选择本站设备，两批必须为同一设备。",
    );
    requireInput(
      !!row || !data.items.some((r) => r.taskId === taskId && r.deviceId === deviceId),
      "本任务的该设备已有首批影像，请打开已有记录。",
    );
    requireInput(includesDevice(task, deviceId), "请核对任务登记时的设备清单。");
    requireInput(photos.visible && photos.thermal, "请选择可见光和红外两张虚构图片。");
    const prior = row?.history.filter(isBatch).flatMap((b) => channels.map((k) => b[k].sha256)) ?? [];
    const hashes = [...prior, photos.visible.sha256, photos.thermal.sha256];
    requireInput(new Set(hashes).size === hashes.length, "同一单的各通道及两批须使用不同内容的图片。");
    Object.assign(body, { deviceId, taskId, visible: photo(photos.visible), thermal: photo(photos.thermal) });
    Object.assign(expected, { deviceId, taskId });
    for (const k of channels) {
      const file = photos[k] as Selected;
      expected[k] = { name: file.name, mime: file.mime, size: file.size, sha256: file.sha256 };
    }
  } else {
    const note = draft.note.trim();
    requireInput(validNote(note), "请填写 1 至 300 字的单行虚构说明。");
    const fields: Record<string, unknown> = { action, note };
    if (action === "interpret" || action === "compare") {
      requireInput(point && validPoint(point), "请在图上标记判读位置。");
      requireInput(finding === "clear" || finding === "abnormal", "请选择判读结论。");
      Object.assign(fields, { finding, x: point.x, y: point.y });
      if (action === "compare" && finding === "abnormal") {
        const type = data.devices.find((d) => d.id === row?.deviceId)?.type;
        const category = data.categories.find(
          (c) => c.id === draft.categoryId && c.version === draft.categoryVersion && c.deviceType === type,
        );
        requireInput(category, "请核对并选择当前设备类型的启用类别。");
        Object.assign(fields, { categoryId: category.id, categoryVersion: category.version });
        expected.categoryName = category.name;
      }
    }
    Object.assign(body, fields);
    Object.assign(expected, fields);
  }
  return { scope, data, row, base, path, body, expected, requestId, action };
}
export type Submission = ReturnType<typeof prepare> & { receipt?: Case };

// 重放可能返回更高版本。本次请求必须恰好命中原版本之后的那一步。
function matches(actual: unknown, expected: unknown): boolean {
  if (actual === expected) return true;
  if (!actual || !expected || typeof actual !== "object" || typeof expected !== "object") return false;
  return Object.entries(expected).every(
    ([key, value]) => Object.hasOwn(actual, key) && matches(Reflect.get(actual, key), value),
  );
}
function extendsHistory(row: Case, before: Case) {
  return (
    row.id === before.id &&
    row.version >= before.version &&
    before.history.every((s, i) => matches(row.history[i], s)) &&
    (!before.defectId || row.defectId === before.defectId)
  );
}
export function confirmed(request: Submission, row: Case) {
  const index = request.row?.version ?? 0;
  return (
    validCase(row, request.data) &&
    (!request.row || extendsHistory(row, request.row)) &&
    matches(row.history[index], request.expected)
  );
}

function checkScope(scope: Scope, signal: AbortSignal) {
  signal.throwIfAborted();
  checkExpiry();
  const account = identityState.getState().account;
  if (
    localIdentity &&
    (!account ||
      account.actorId !== scope.actorId ||
      account.role !== scope.role ||
      !account.stations.includes(scope.stationId))
  )
    throw new ApiError("当前账号或站点授权已变化，请重新进入影像演练。", 403);
}
export async function recheck(request: Submission, signal: AbortSignal, receipt = request.receipt) {
  const { scope, base, requestId, row, body } = request;
  checkScope(scope, signal);
  const data = await jsonRequest<Overview>(scope.role, base, signal);
  checkScope(scope, signal);
  if (!validOverview(data, scope.stationId)) throw new ApiError("重读的影像清单与本站不符。", 502);
  const found = data.items.find((r) => r.history.some((s) => s.requestId === requestId));
  if (found && confirmed(request, found) && (!receipt || extendsHistory(found, receipt))) return { data, saved: found };
  if (receipt || found) throw new ApiError("本站历史与请求号、回执或提交内容不符，请核对原记录。", 502);
  const current = row
    ? data.items.find((r) => r.id === row.id)
    : data.items.find((r) => r.deviceId === body.deviceId && r.taskId === body.taskId);
  if (row ? !current || current.version !== row.version || !extendsHistory(current, row) : !!current)
    throw new ApiError("该设备的影像记录已变化，请保留所需内容后重载，核对最新版本。", 409);
  return { data, saved: undefined };
}

export async function submit(request: Submission, signal: AbortSignal, received?: (receipt: Case) => void) {
  const { scope, path, body } = request;
  checkScope(scope, signal);
  const receipt = await jsonRequest<Case>(scope.role, path, signal, { method: "POST", body });
  checkScope(scope, signal);
  if (!confirmed(request, receipt)) throw new ApiError("回执与本站影像、身份或操作不符，请按原请求号重读核对。", 502);
  received?.(receipt);
  try {
    return await recheck(request, signal, receipt);
  } catch (error) {
    signal.throwIfAborted();
    throw new ApiError(error instanceof ApiError ? error.message : "已收到回执，暂时无法核实本站历史。", 502);
  }
}
