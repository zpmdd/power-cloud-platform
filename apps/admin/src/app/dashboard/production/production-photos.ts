import {
  type Account,
  ApiError,
  checkExpiry,
  errorMessage,
  fetchFile,
  identityState,
  localIdentity,
  stationPath,
} from "@/lib/api";
import type { PhotoRef, Role } from "@/lib/power";

import type { ProductionTask } from "./production";

export type ProductionPhoto = PhotoRef & { sha256: string };
type PhotoHistory = {
  photosUnavailable?: boolean;
  history?: ({ action: string; photos?: ProductionPhoto[] } | null)[] | null;
};

function validRef(photo: ProductionPhoto | null) {
  return (
    !!photo &&
    typeof photo === "object" &&
    typeof photo.id === "string" &&
    /^[a-f0-9]{32}$/.test(photo.id) &&
    typeof photo.sha256 === "string" &&
    /^[a-f0-9]{64}$/.test(photo.sha256) &&
    (photo.mime === "image/png" || photo.mime === "image/jpeg") &&
    Number.isSafeInteger(photo.size) &&
    photo.size > 0 &&
    photo.size <= 512 * 1024 &&
    typeof photo.name === "string" &&
    !!photo.name &&
    photo.name.trim() === photo.name &&
    Array.from(photo.name).length <= 100 &&
    !/^([a-z]:|\.{1,2}$)/i.test(photo.name) &&
    !/[/\\\p{C}\p{Z}]/u.test(photo.name.replaceAll(" ", "")) &&
    !("dataUrl" in photo)
  );
}

function samePhoto(a: ProductionPhoto, b: ProductionPhoto) {
  return a.id === b.id && a.name === b.name && a.size === b.size && a.mime === b.mime && a.sha256 === b.sha256;
}

export function validPhotoGroup(photos: ProductionPhoto[]) {
  return (
    Array.isArray(photos) &&
    photos.length >= 1 &&
    photos.length <= 3 &&
    photos.every(validRef) &&
    new Set(photos.map((p) => p.id)).size === photos.length
  );
}

// 无图提交会结束上一轮的复用范围。曾经出现过的图号不能跳过一轮再出现。
export function photoIssue(task: PhotoHistory) {
  if (task.photosUnavailable) return "原图缺失、损坏或与提交记录不符。";
  if (!Array.isArray(task.history)) return;
  const seen = new Map<string, ProductionPhoto>();
  let previous = new Set<string>();
  for (const [index, entry] of task.history.entries()) {
    if (!entry) continue;
    if (entry.photos !== undefined && (entry.action !== "submit" || !validPhotoGroup(entry.photos)))
      return `V${index + 1} 的附图记录不完整或格式有误。`;
    if (entry.action !== "submit") continue;
    const current = new Set<string>();
    for (const photo of entry.photos ?? []) {
      const past = seen.get(photo.id);
      if (past && (!previous.has(photo.id) || !samePhoto(photo, past)))
        return `V${index + 1} 复用的原图与上次提交不符。`;
      current.add(photo.id);
      seen.set(photo.id, photo);
    }
    previous = current;
  }
}

// 核对同一版本的列表和详情，也核对写入回执中的旧版本，保留每一轮的原始顺序。
export function retainsPhotos(before: ProductionTask, after: ProductionTask) {
  return before.history.every((entry, index) => {
    const old = entry.photos ?? [];
    const next = after.history[index]?.photos ?? [];
    return old.length === next.length && old.every((photo, i) => samePhoto(photo, next[i]));
  });
}

function requireScope(account: Account | undefined, signal: AbortSignal, role: Role, stationId: string) {
  signal.throwIfAborted();
  checkExpiry();
  if (
    identityState.getState().account !== account ||
    (localIdentity && (!account || account.role !== role || !account.stations.includes(stationId)))
  )
    throw new ApiError("登录身份或授权站点已变更，请重新打开工单。", 403);
}

function signature(bytes: Uint8Array, mime: ProductionPhoto["mime"]) {
  if (mime === "image/jpeg")
    return (
      bytes.length > 4 &&
      bytes[0] === 255 &&
      bytes[1] === 216 &&
      bytes[2] === 255 &&
      bytes.at(-2) === 255 &&
      bytes.at(-1) === 217
    );
  return (
    bytes.length >= 45 &&
    [137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82].every((n, i) => bytes[i] === n) &&
    [0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130].every((n, i) => bytes[bytes.length - 12 + i] === n)
  );
}

export async function readProductionPhoto(
  signal: AbortSignal,
  role: Role,
  stationId: string,
  task: ProductionTask,
  version: number,
  position: number,
) {
  const { account } = identityState.getState();
  requireScope(account, signal, role, stationId);
  if (stationId !== task.stationId) throw new ApiError("所选工单不属于当前站点。", 403);
  const event = task.history[version - 1];
  const photo = event?.photos?.[position - 1];
  if (task.photosUnavailable || event?.action !== "submit" || !photo || !validRef(photo))
    throw new ApiError("本次提交的附图记录无效，请刷新工单后核对。", 409);
  const path = stationPath(stationId, `production/tasks/${encodeURIComponent(task.id)}/photos/${photo.id}`);
  const blob = await fetchFile(role, path, signal);
  requireScope(account, signal, role, stationId);
  if (blob.type !== photo.mime || blob.size !== photo.size) throw new ApiError("原图类型或字节数与提交记录不符。", 409);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  signal.throwIfAborted();
  if (!signature(bytes, photo.mime)) throw new ApiError("原图格式不符或文件不完整。", 409);
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  requireScope(account, signal, role, stationId);
  const actual = Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, "0")).join("");
  if (actual !== photo.sha256) throw new ApiError("原图 SHA-256 摘要与本次提交不符。", 409);
  if (typeof createImageBitmap === "function") {
    try {
      (await createImageBitmap(blob)).close();
    } catch {
      throw new ApiError("浏览器无法解码此原图，请核对文件是否损坏。", 409);
    }
    requireScope(account, signal, role, stationId);
  }
  return blob;
}

// 单笔与批量复核走相同检查。只在同一工单内对相同原件去重，不复用此前预览的缓存。
export async function withVerifiedPhotos<T>(
  signal: AbortSignal,
  role: Role,
  stationId: string,
  tasks: ProductionTask[],
  write: () => Promise<T>,
) {
  const { account } = identityState.getState();
  if (role !== "reviewer" || tasks.some((task) => task.stationId !== stationId))
    throw new ApiError("仅审核员可复核本站工单。", 403);
  for (const task of tasks) {
    const checked = new Set<string>();
    for (const [index, event] of task.history.entries()) {
      for (const [position, photo] of (event.photos ?? []).entries()) {
        if (checked.has(photo.id)) continue;
        try {
          requireScope(account, signal, role, stationId);
          await readProductionPhoto(signal, role, stationId, task, index + 1, position + 1);
        } catch (error) {
          signal.throwIfAborted();
          throw new ApiError(
            `工单 ${task.id} · V${index + 1} 第 ${position + 1} 张原图未通过核对。${errorMessage(error)} 未发送审核，请刷新后核实。`,
            409,
          );
        }
        checked.add(photo.id);
      }
    }
  }
  requireScope(account, signal, role, stationId);
  return write();
}
