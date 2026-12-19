import type { DeviceDetail, Role } from "@/lib/power";
import { stripServiceText } from "@/lib/service-text";

import { types } from "../archive-filters";

export const notice = "仅供本机虚构演练，不构成作业许可。";
export const states = {
  pending: "待审核",
  returned: "已退回",
  approved: "已审核",
  issued: "已模拟签发",
  permitted: "已模拟许可",
  executed: "已模拟执行",
  finished: "已终结",
  archived: "演练已归档",
};
export const steps = {
  fill: { from: null, role: "operator", to: "pending", label: "填票送审" },
  return: { from: "pending", role: "reviewer", to: "returned", label: "审核退回" },
  resubmit: { from: "returned", role: "operator", to: "pending", label: "更正重送" },
  approve: { from: "pending", role: "reviewer", to: "approved", label: "审核通过" },
  issue: { from: "approved", role: "reviewer", to: "issued", label: "模拟签发" },
  permit: { from: "issued", role: "reviewer", to: "permitted", label: "模拟许可" },
  execute: { from: "permitted", role: "operator", to: "executed", label: "模拟执行" },
  finish: { from: "executed", role: "operator", to: "finished", label: "终结" },
  archive: { from: "finished", role: "reviewer", to: "archived", label: "演练归档" },
} as const;

export type Action = keyof typeof steps;
type Version = {
  version: number;
  requestId: string;
  action: Action;
  status: keyof typeof states;
  role: Role;
  actorId: string | null;
  at: string;
  deviceId: string;
  title: string;
  note: string;
};
export type Drill = Pick<Version, "version" | "status" | "deviceId" | "title"> & {
  stationId: string;
  id: string;
  type: keyof typeof types;
  createdAt: string;
  updatedAt: string;
  notice: string;
  allowedActions: Action[];
  history: Version[];
};
export type List = { stationId: string; notice: string; items: Drill[] };
export type Context = {
  stationId: string;
  role: Role;
  // null 是演示角色，undefined 表示账号服务未提供稳定身份。
  actorId: string | null | undefined;
  devices: Map<string, string>;
};

export function deviceNames(rows: DeviceDetail[], stationId: string) {
  if (!Array.isArray(rows)) return;
  const names = new Map<string, string>();
  for (const row of rows) {
    if (
      !row ||
      row.stationId !== stationId ||
      typeof row.id !== "string" ||
      !row.id.startsWith(`${stationId}-`) ||
      names.has(row.id) ||
      typeof row.name !== "string" ||
      !row.name.trim()
    )
      return;
    names.set(row.id, row.name);
  }
  return names;
}

export function allowed(ctx: Context, row: Drill | null): Action[] {
  if (ctx.role === "manager" || ctx.actorId === undefined) return [];
  if (!row) return ctx.role === "operator" && ctx.devices.size ? ["fill"] : [];
  if (
    row.stationId !== ctx.stationId ||
    (row.history[0].actorId === null) !== (ctx.actorId === null) ||
    row.history.some((event) => ctx.actorId !== null && event.actorId === ctx.actorId && event.role !== ctx.role)
  )
    return [];
  return row.allowedActions.filter((action) => steps[action].role === ctx.role && steps[action].from === row.status);
}

export function validText(value: string, max: number, required: boolean) {
  return (
    typeof value === "string" &&
    Array.from(value).length <= max &&
    (!required || Boolean(stripServiceText(value))) &&
    !/[\p{C}\p{Z}]/u.test(value.replace(/[ \r\n\t\u3000]/g, ""))
  );
}

function validTime(at: string) {
  if (typeof at !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+08:00$/.test(at)) return false;
  const local = new Date(`${at.slice(0, 19)}Z`);
  return Number.isFinite(local.getTime()) && local.toISOString().slice(0, 19) === at.slice(0, 19);
}

export type ReceiptStep = Omit<Version, "requestId" | "actorId">;
export type Flow = Omit<Drill, "notice" | "allowedActions" | "history"> & { history: ReceiptStep[] };
export const drillId = /^drill-[0-9a-f]{32}$/;

export function sameStep(a: ReceiptStep, b: ReceiptStep) {
  return (
    a.version === b.version &&
    a.action === b.action &&
    a.status === b.status &&
    a.role === b.role &&
    a.at === b.at &&
    a.title === b.title &&
    a.deviceId === b.deviceId &&
    a.note === b.note
  );
}

// 流转回查只提供岗位，和办理页共用相同的状态、设备及逐版内容校验。
export function validFlow(ctx: Context, row: Flow) {
  if (
    !row ||
    row.stationId !== ctx.stationId ||
    typeof row.id !== "string" ||
    !drillId.test(row.id) ||
    typeof row.type !== "string" ||
    !Object.hasOwn(types, row.type) ||
    !Array.isArray(row.history) ||
    !row.history.length ||
    row.version !== row.history.length
  )
    return false;

  let last: ReceiptStep | undefined;
  for (const [i, event] of row.history.entries()) {
    if (
      !event ||
      event.version !== i + 1 ||
      typeof event.action !== "string" ||
      !Object.hasOwn(steps, event.action) ||
      steps[event.action].from !== (last?.status ?? null) ||
      steps[event.action].role !== event.role ||
      steps[event.action].to !== event.status ||
      !validTime(event.at) ||
      !ctx.devices.has(event.deviceId) ||
      !validText(event.title, 100, true) ||
      event.title !== stripServiceText(event.title) ||
      !validText(event.note, 500, event.action === "return") ||
      event.note !== stripServiceText(event.note) ||
      (last &&
        (last.at > event.at ||
          (event.action !== "resubmit" && (last.deviceId !== event.deviceId || last.title !== event.title))))
    )
      return false;
    last = event;
  }
  return (
    last?.status === row.status &&
    row.createdAt === row.history[0].at &&
    row.updatedAt === last.at &&
    row.title === last.title &&
    row.deviceId === last.deviceId
  );
}

// 明细可能比列表新，但已展示的每一版都应保留，身份与请求号也必须一致。
export function validRecord(ctx: Context, row: Drill, before?: Drill | null) {
  if (
    !validFlow(ctx, row) ||
    row.notice !== notice ||
    !Array.isArray(row.allowedActions) ||
    new Set(row.allowedActions).size !== row.allowedActions.length ||
    row.allowedActions.some((a) => typeof a !== "string" || !Object.hasOwn(steps, a) || steps[a].from !== row.status) ||
    (before && (row.id !== before.id || row.type !== before.type || row.version < before.version))
  )
    return false;

  const actors = new Map<string, Role>();
  const requests = new Set<string>();
  for (const [i, event] of row.history.entries()) {
    const prior = before?.history[i];
    if (
      typeof event.requestId !== "string" ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(event.requestId) ||
      requests.has(event.requestId) ||
      (event.actorId === null) !== (row.history[0].actorId === null) ||
      (prior && (prior.actorId !== event.actorId || prior.requestId !== event.requestId || !sameStep(prior, event)))
    )
      return false;
    if (event.actorId !== null) {
      if (
        typeof event.actorId !== "string" ||
        !/^[a-f0-9]{32}$/.test(event.actorId) ||
        (actors.has(event.actorId) && actors.get(event.actorId) !== event.role)
      )
        return false;
      actors.set(event.actorId, event.role);
    }
    requests.add(event.requestId);
  }
  return ctx.actorId === undefined || allowed(ctx, row).length === row.allowedActions.length;
}

export function validList(ctx: Context, data: List) {
  if (!data || data.stationId !== ctx.stationId || data.notice !== notice || !Array.isArray(data.items)) return false;
  const ids = new Set<string>();
  const requests = new Set<string>();
  for (const row of data.items) {
    if (!validRecord(ctx, row) || ids.has(row.id)) return false;
    ids.add(row.id);
    for (const step of row.history) {
      if (requests.has(step.requestId)) return false;
      requests.add(step.requestId);
    }
  }
  return true;
}
