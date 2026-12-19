import { type Account, ApiError, checkExpiry, fetchFile, identityState, localIdentity, stationPath } from "@/lib/api";
import type { PhotoRef, Role, Task } from "@/lib/power";

import { validPhotoGroup } from "./photo-checks";

// 仅在本页这张任务存活期间记住已读旧图的摘要。避免把本次响应的摘要当成提交时的凭据。
const observed = new WeakMap<Task, Map<string, string>>();

export function requireTaskScope(account: Account | undefined, role: Role, stationId: string, signal: AbortSignal) {
  signal.throwIfAborted();
  checkExpiry();
  if (
    identityState.getState().account !== account ||
    (localIdentity && (!account || account.role !== role || !account.stations.includes(stationId)))
  )
    throw new ApiError("登录身份或授权站点已变更，请重新核对巡检任务。", 403);
}

function hasImageFormat(bytes: Uint8Array, mime: PhotoRef["mime"]) {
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

export async function readTaskPhoto(
  role: Role,
  stationId: string,
  taskId: string,
  photo: PhotoRef,
  signal: AbortSignal,
  task?: Task,
  sent?: string,
) {
  const { account } = identityState.getState();
  requireTaskScope(account, role, stationId, signal);
  if (task && (task.stationId !== stationId || task.id !== taskId))
    throw new ApiError("原图不属于当前站点或巡检任务。", 403);
  if (!validPhotoGroup([photo])) throw new ApiError("原图引用无效，请核对记录。", 409);
  if (photo.sha256 && !globalThis.crypto?.subtle) throw new ApiError("当前环境无法核对原图摘要。", 409);
  const path = stationPath(stationId, `evidence/${encodeURIComponent(taskId)}/${encodeURIComponent(photo.id)}`);
  const blob = await fetchFile(role, path, signal);
  requireTaskScope(account, role, stationId, signal);
  if (blob.type !== photo.mime || blob.size !== photo.size) throw new ApiError("原图类型或字节数与提交记录不符。", 409);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  signal.throwIfAborted();
  if (!hasImageFormat(bytes, photo.mime)) throw new ApiError("原图格式不符或文件不完整。", 409);
  if (sent !== undefined) {
    const original = atob(sent.slice(sent.indexOf(",") + 1));
    if (bytes.length !== original.length || bytes.some((value, i) => value !== original.charCodeAt(i)))
      throw new ApiError("原图与本次选图的内容不符。", 409);
  }
  let digest: string | undefined;
  if (globalThis.crypto?.subtle) {
    const hash = await crypto.subtle.digest("SHA-256", bytes);
    signal.throwIfAborted();
    digest = Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
  }
  if (photo.sha256 && photo.sha256 !== digest) throw new ApiError("原图 SHA-256 摘要与提交记录不符。", 409);
  if (typeof createImageBitmap === "function") {
    try {
      (await createImageBitmap(blob)).close();
    } catch {
      signal.throwIfAborted();
      throw new ApiError("原图无法解码，请核对文件是否损坏。", 409);
    }
  }
  requireTaskScope(account, role, stationId, signal);
  if (task && !photo.sha256) {
    const known = observed.get(task) ?? new Map<string, string>();
    const prior = known.get(photo.id);
    if (prior && prior !== digest) throw new ApiError("原图与本页先前读取的内容不符。", 409);
    if (digest) {
      known.set(photo.id, digest);
      observed.set(task, known);
    }
  }
  return blob;
}
