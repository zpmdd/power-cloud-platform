import { ApiError, checkExpiry, fetchFile, identityState, jsonRequest, localIdentity, stationPath } from "@/lib/api";
import type { Role } from "@/lib/power";

import {
  canAppendOriginals,
  type LessonDetail,
  matchesAppend,
  type PhotoDetail,
  photoLimit,
  type SelectedPhoto,
  sameOriginal,
  type TrainingPhoto,
  uploadedOriginals,
  verifyOriginal,
} from "./training-photo";

export function detailPath(station: string, id: string) {
  return stationPath(station, `training/records/${encodeURIComponent(id)}`);
}

// 文件选择器和本地摘要计算也可能跨越一次退出和重新登录。
export function photoSession(role: Role, station: string) {
  const { account } = identityState.getState();
  function current(signal: AbortSignal) {
    checkExpiry();
    return (
      !signal.aborted &&
      account === identityState.getState().account &&
      (!localIdentity || (account?.role === role && account.stations.includes(station)))
    );
  }
  function guard(item: PhotoDetail, signal: AbortSignal) {
    signal.throwIfAborted();
    if (!current(signal) || item.stationId !== station)
      throw new ApiError("登录或站点已切换，请重新打开培训详情。", 403);
  }

  async function read(item: PhotoDetail, photo: TrainingPhoto, signal: AbortSignal) {
    guard(item, signal);
    const resource = photo.mime === "application/pdf" ? "pdfs" : "photos";
    if (!item[resource]?.some((row) => sameOriginal(row, photo))) throw new ApiError("此原件不在当前培训记录中。", 404);
    const path = `${detailPath(station, item.id)}/${resource}/${encodeURIComponent(photo.id)}`;
    const blob = await fetchFile(role, path, signal);
    guard(item, signal);
    const original = await verifyOriginal(blob, photo, signal);
    guard(item, signal);
    return original;
  }

  function batch(item: PhotoDetail, selected: SelectedPhoto[]) {
    const path = detailPath(station, item.id);
    const pdf = selected.some((file) => file.mime === "application/pdf");
    let sent = false;

    async function readBack(signal: AbortSignal, receipt?: PhotoDetail) {
      guard(item, signal);
      const next = await jsonRequest<LessonDetail>(role, item.pdfs ? `${path}/originals` : path, signal);
      guard(item, signal);
      if (
        !matchesAppend(item, selected, next) ||
        (receipt && !receipt.photos.every((row, i) => sameOriginal(row, next.photos[i]))) ||
        (receipt?.pdfs && !receipt.pdfs.every((row, i) => next.pdfs?.[i] && sameOriginal(row, next.pdfs[i])))
      ) {
        throw new ApiError("重读的培训版本、记录或原件清单与本次追加不符。", 409);
      }
      // 按编号读回本轮每份原件，核对内容。
      for (const photo of uploadedOriginals(next).slice(-selected.length)) {
        await read(next, photo, signal);
      }
      guard(next, signal);
      return next;
    }

    // 一次核对只允许一次写入。提交后即使连接中断，也只能通过只读请求核实。
    async function submit(signal: AbortSignal) {
      guard(item, signal);
      if (sent) throw new ApiError("本次已发出，请只读核对。", 409);
      if (role !== "operator") throw new ApiError("仅本站运行员可追加培训原件。", 403);
      if (!canAppendOriginals(item)) throw new ApiError("当前培训原件清单只读，请重新查看培训详情。", 409);
      if (selected.length < 1 || selected.length > photoLimit) throw new ApiError("每次请选择 1 至 3 张图片。", 400);
      if (pdf && (!item.pdfs || selected.length !== 1)) throw new ApiError("请单独选择一份 PDF 原件。", 400);
      const files = selected.map(({ name, dataUrl }) => ({ name, dataUrl }));
      sent = true;
      const response = await jsonRequest<LessonDetail>(role, `${path}/${pdf ? "pdfs" : "photos"}`, signal, {
        method: "POST",
        body: pdf ? { version: item.version, ...files[0] } : { version: item.version, photos: files },
      });
      guard(item, signal);
      const prior = pdf ? item : { ...item, pdfs: undefined };
      if (!matchesAppend(prior, selected, response)) throw new ApiError("追加回执与培训记录或所选原件不符。", 502);
      try {
        return await readBack(signal, response);
      } catch (error) {
        guard(item, signal);
        throw new ApiError(error instanceof ApiError ? error.message : "未能重读培训详情。", 502);
      }
    }
    // 自动重读先比对回执。若两者冲突，手工核对用最新详情和本轮原件独立确认，不沿用可疑回执。
    return { submit, check: (signal: AbortSignal) => readBack(signal) };
  }
  return { current, read, batch };
}

export type PhotoSession = ReturnType<typeof photoSession>;
