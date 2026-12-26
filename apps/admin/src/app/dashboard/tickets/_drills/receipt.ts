import { ApiError, fetchFile, isSnapshot, requireCurrentActor, stationPath } from "@/lib/api";

import { types } from "../archive-filters";
import { type Context, drillId, type Flow, notice, type ReceiptStep, sameStep, states, validFlow } from "./records";

export const receiptNotice = `电力云平台 · ${notice}`;
export const initial = { id: "", type: "", status: "", deviceId: "" };
export type Filters = typeof initial;
type Round = { before: ReceiptStep; returned: ReceiptStep; after: ReceiptStep | null };
export type Receipt = Flow & { corrections: Round[] };
export type ReceiptView = {
  stationId: string;
  notice: string;
  filters: Partial<Filters>;
  recordCount: number;
  stepCount: number;
  snapshot: string;
  csvSha256: string;
  items: Receipt[];
};

export function filterError(ctx: Context, filters: Filters): string | undefined {
  if (filters.id && !drillId.test(filters.id)) return "请输入完整记录号（drill- 后接 32 位小写十六进制字符）。";
  if (filters.deviceId && !ctx.devices.has(filters.deviceId)) return "请选择本站当前设备。";
  if (
    (filters.type && !Object.hasOwn(types, filters.type)) ||
    (filters.status && !Object.hasOwn(states, filters.status))
  )
    return "请核对票种和当前状态。";
}

function conditions(filters: Filters) {
  return (Object.keys(initial) as (keyof Filters)[]).filter((key) => filters[key] !== "");
}

export function receiptPath(sid: string, filters: Filters, snapshot?: string) {
  const params = new URLSearchParams();
  for (const key of conditions(filters)) params.set(key, filters[key]);
  if (snapshot !== undefined) params.set("snapshot", snapshot);
  const base = stationPath(sid, snapshot === undefined ? "permit-drills/receipts" : "permit-drills/receipts/export");
  return params.size ? `${base}?${params}` : base;
}

// 只读回执限于八项公开步骤字段，不接受原办理记录中的身份和请求号。
function publicStep(step: ReceiptStep, expected: ReceiptStep) {
  return Boolean(step && Object.keys(step).length === 8 && sameStep(step, expected));
}

function validRounds(row: Receipt) {
  if (!Array.isArray(row.corrections) || "allowedActions" in row) return false;
  let rounds = 0;
  for (const [i, step] of row.history.entries()) {
    if (Object.keys(step).length !== 8) return false;
    if (step.action !== "return") continue;
    const round = row.corrections[rounds++];
    const after = row.history[i + 1];
    if (
      !round ||
      !publicStep(round.before, row.history[i - 1]) ||
      !publicStep(round.returned, step) ||
      (after ? !round.after || !publicStep(round.after, after) : round.after !== null)
    )
      return false;
  }
  return rounds === row.corrections.length;
}

export function validReceipts(ctx: Context, filters: Filters, view: ReceiptView) {
  const keys = conditions(filters);
  if (
    !view ||
    filterError(ctx, filters) ||
    view.stationId !== ctx.stationId ||
    view.notice !== receiptNotice ||
    !view.filters ||
    typeof view.filters !== "object" ||
    Array.isArray(view.filters) ||
    Object.keys(view.filters).length !== keys.length ||
    keys.some((k) => view.filters[k] !== filters[k]) ||
    !isSnapshot(view.snapshot) ||
    !isSnapshot(view.csvSha256) ||
    !Array.isArray(view.items) ||
    view.recordCount !== view.items.length ||
    view.recordCount > 200 ||
    !Number.isSafeInteger(view.stepCount) ||
    view.stepCount > 1000
  )
    return false;
  const ids = new Set<string>();
  let count = 0;
  for (const item of view.items) {
    if (!validFlow(ctx, item) || keys.some((k) => item[k] !== filters[k]) || ids.has(item.id) || !validRounds(item))
      return false;
    ids.add(item.id);
    count += item.version;
  }
  return count === view.stepCount;
}

export function receiptFilename(view: ReceiptView) {
  return `电力云平台-两票虚构演练回执-${view.stationId}-${view.snapshot.slice(0, 12)}.csv`;
}

export async function fetchReceipt(ctx: Context, filters: Filters, view: ReceiptView, signal: AbortSignal) {
  requireCurrentActor(ctx, signal);
  if (!validReceipts(ctx, filters, view)) throw new ApiError("回执与站点、筛选或流转记录不符，请重新查询。", 409);
  const path = receiptPath(ctx.stationId, filters, view.snapshot);
  const blob = await fetchFile(ctx.role, path, signal, view.csvSha256);
  requireCurrentActor(ctx, signal);
  if (!/^text\/csv(?:;\s*charset=(?:utf-8|"utf-8"))?$/i.test(blob.type) || !blob.size || blob.size > 2 * 1024 * 1024)
    throw new ApiError("演练回执的文件类型或大小异常，已取消下载，请重新查询。", 502);
  return { blob, name: receiptFilename(view) };
}
