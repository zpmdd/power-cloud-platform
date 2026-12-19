import { ApiError, errorMessage, jsonRequest, requireCurrentActor, stationPath } from "@/lib/api";
import { stripServiceText } from "@/lib/service-text";

import {
  type Action,
  allowed,
  type Context,
  type Drill,
  type List,
  validList,
  validRecord,
  validText,
} from "./records";

export type Draft = Pick<Drill, "type" | "title" | "deviceId"> & { note: string };
export type Submission = {
  before: Drill | null;
  stationId: string;
  actorId: Context["actorId"];
  role: Context["role"];
  action: Action;
  expected: Draft;
  body: { requestId: string; note: string } & Record<string, unknown>;
};

export function prepare(ctx: Context, before: Drill | null, action: Action, draft: Draft): Submission | string {
  if (!allowed(ctx, before).includes(action)) return "当前身份或版本不能执行这一步，请重新核对。";
  if (!validText(draft.note, 500, action === "return"))
    return "说明限 500 字，退回时必须填写原因，请勿使用不可显示字符。";
  const editing = action === "fill" || action === "resubmit";
  const { deviceId, title } = editing || !before ? draft : before;
  const type = before?.type ?? draft.type;
  if (type !== "work" && type !== "operation") return "请选择演练票种。";
  if (!ctx.devices.has(deviceId)) return "请选择本站设备。";
  if (!validText(title, 100, true)) return "请填写 1 至 100 字的虚构主题，请勿使用不可显示字符。";
  const body = {
    requestId: crypto.randomUUID(),
    ...(before ? { version: before.version, action } : { type }),
    ...(editing ? { deviceId, title } : {}),
    note: draft.note,
  };
  return {
    before,
    action,
    body,
    stationId: ctx.stationId,
    actorId: ctx.actorId,
    role: ctx.role,
    expected: { type, deviceId, title: stripServiceText(title), note: stripServiceText(draft.note) },
  };
}

// 原请求重试可能已到后续版本。核对原版本的下一步，不能只看当前状态。
export function matchesReceipt(ctx: Context, request: Submission, row: Drill) {
  const { before, expected } = request;
  if (!validRecord(ctx, row, before) || row.type !== expected.type || row.stationId !== request.stationId) return false;
  const saved = row.history[before?.version ?? 0];
  return (
    saved?.requestId === request.body.requestId &&
    saved.action === request.action &&
    saved.actorId === request.actorId &&
    saved.role === request.role &&
    saved.title === expected.title &&
    saved.deviceId === expected.deviceId &&
    saved.note === expected.note
  );
}

export type Result = { kind: "saved"; row: Drill } | { kind: "edit" | "uncertain" | "conflict"; message: string };

export async function resolveRequest(
  ctx: Context,
  request: Submission,
  signal: AbortSignal,
  checkOnly: boolean,
): Promise<Result> {
  const { before, body } = request;
  if (
    ctx.stationId !== request.stationId ||
    ctx.role !== request.role ||
    ctx.actorId !== request.actorId ||
    !allowed(ctx, before).includes(request.action)
  )
    return { kind: "conflict", message: "站点、身份或可操作步骤已变化，请重新读取演练。" };
  try {
    requireCurrentActor(ctx, signal);
  } catch (error) {
    if (error instanceof ApiError) return { kind: "conflict", message: error.message };
    throw error;
  }
  const base = stationPath(ctx.stationId, "permit-drills");
  const target = before ? `${base}/${encodeURIComponent(before.id)}` : base;
  try {
    let row: Drill;
    if (checkOnly && !before) {
      const list = await jsonRequest<List>(ctx.role, base, signal);
      if (!validList(ctx, list)) return { kind: "uncertain", message: "演练清单与本站资料不符，无法核对。" };
      const found = list.items.find((item) => item.history[0].requestId === body.requestId);
      if (!found) return { kind: "uncertain", message: "清单中尚未找到本次填票回执。" };
      row = found;
    } else {
      row = checkOnly
        ? await jsonRequest<Drill>(ctx.role, target, signal)
        : await jsonRequest<Drill>(ctx.role, before ? `${target}/actions` : target, signal, { method: "POST", body });
    }
    if (matchesReceipt(ctx, request, row)) return { kind: "saved", row };
    if (checkOnly && before && validRecord(ctx, row, before) && row.version > before.version) {
      return { kind: "conflict", message: `记录已更新到 V${row.version}，未匹配本次操作。请重新读取最新版本。` };
    }
    return { kind: "uncertain", message: "未核对到与本次提交一致的回执，暂未确认成功。" };
  } catch (error) {
    signal.throwIfAborted();
    const message = errorMessage(error) || "演练请求失败，请重试。";
    if (error instanceof ApiError && error.status === 409) return { kind: "conflict", message };
    if (!checkOnly && error instanceof ApiError && [400, 403, 404, 405].includes(error.status))
      return { kind: "edit", message };
    return { kind: "uncertain", message };
  }
}
