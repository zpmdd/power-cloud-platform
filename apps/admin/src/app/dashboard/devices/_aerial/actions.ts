import { ApiError, jsonRequest, requireCurrentActor, stationPath } from "@/lib/api";
import type { Role } from "@/lib/power";

import { taskSnapshot } from "./order";
import { type Plan, type Planning, planSnapshot, validPlanning } from "./planning";
import {
  collections,
  type Equipment,
  ended,
  findItem,
  type Item,
  identifier,
  type Kind,
  matches,
  nextDevice,
  type Overview,
  type PlannedTask,
  planned,
  type Task,
  validHistory,
  validId,
  validItem,
  validOverview,
} from "./records";

export type Edit =
  | { action: "register"; kind: Kind; occurrence?: { plan: Plan; list: Planning } }
  | { action: "arrival"; target: PlannedTask }
  | { action: "telemetry" | "bind"; target: Equipment }
  | { action: "receipt" | "review"; target: Task };
export type Operator = { stationId: string; role: Role; actorId?: string };
export type Draft = {
  name: string;
  code: string;
  nestId: string;
  droneId: string;
  messageId: string;
  online: boolean;
  battery: string;
  signal: string;
  status: "inProgress" | "failed" | "completed";
  progress: string;
  note: string;
};
export function initialDraft(edit: Edit): Draft {
  const message = edit.action === "telemetry" || edit.action === "receipt" || edit.action === "arrival";
  const task = edit.action === "receipt" ? edit.target : undefined;
  const plan = task && planned(task);
  let status: Draft["status"] = task?.progress === 99 ? "completed" : "inProgress";
  if (task && plan) status = nextDevice(task) ? "failed" : "completed";
  return {
    code: "",
    name: "",
    nestId: "",
    droneId: "",
    note: "",
    online: true,
    battery: "",
    signal: "",
    progress: plan && task ? String(task.progress) : "",
    status,
    messageId: message ? crypto.randomUUID() : "",
  };
}

export function bindingBlock(data: Overview, row: Equipment): string | undefined {
  if (data.tasks.some((task) => task.droneId === row.id && !ended(task))) return "关联任务尚未结束，暂不能改巢";
  if (data.nests.length < 2) return "登记另一机巢后可改关联";
}

// 冲突期间所选无人机可能已经改巢。保留原输入供核对，继续编辑时让用户重新选择。
export function associationChanged(data: Overview, draft: Draft) {
  return !!draft.droneId && data.drones.find((row) => row.id === draft.droneId)?.nestId !== draft.nestId;
}

export function requireField(condition: unknown, error: string): asserts condition {
  if (!condition) throw new ApiError(error, 400);
}
function percent(value: string, label: string) {
  requireField(/^\d+$/.test(value.trim()) && Number(value) <= 100, `${label}须为 0–100 的整数`);
  return Number(value);
}
export function text(value: string, length: number, label: string) {
  const trimmed = value.trim();
  requireField(
    trimmed && [...trimmed].length <= length && !/[\p{C}\p{Zl}\p{Zp}]/u.test(value),
    `${label}须为 1–${length} 个可打印字符`,
  );
  return trimmed;
}

export function prepare(data: Overview, identity: Operator, edit: Edit, draft: Draft) {
  const { role, stationId, actorId } = identity;
  const { action } = edit;
  if (role !== (action === "review" ? "reviewer" : "operator") || (actorId !== undefined && !validId(actorId)))
    throw new ApiError("无此操作权限，请核对当前身份。", 403);
  if (stationId !== data.stationId || !data.simulation) throw new ApiError("站点不匹配，请刷新。", 403);
  const target = edit.action === "register" ? undefined : edit.target;
  const kind = edit.action === "register" ? edit.kind : edit.target.kind;
  const base = stationPath(stationId, "aerial");
  let path = `${base}/${collections[kind]}`;
  const body: Record<string, unknown> = {};
  const expected: Record<string, unknown> = {
    role,
    actorId: actorId ?? null,
    action: action === "arrival" ? "receipt" : action,
    kind,
    stationId,
    simulation: true,
    messageId: null,
  };
  if (target && action !== "register") {
    const current = findItem(data, kind, target.id);
    if (!current || !matches(current, target)) throw new ApiError("目标或版本已变化，请刷新。", 409);
    const method = {
      bind: "binding",
      telemetry: "telemetry",
      receipt: "receipts",
      review: "review",
      arrival: "arrivals",
    }[action];
    path += `/${target.id}/${method}`;
    body.version = target.version;
    Object.assign(expected, {
      id: target.id,
      name: target.name,
      code: target.code,
      nestId: target.nestId,
      version: target.version + 1,
      sequence: target.sequence,
    });
    if (target.kind === "task") {
      expected.droneId = target.droneId;
      if (planned(target))
        Object.assign(expected, taskSnapshot(target), {
          visitedDeviceIds: target.visitedDeviceIds,
          arrivedDeviceId: null,
        });
    }
    if (action === "telemetry" || action === "receipt" || action === "arrival") {
      const messageId = text(draft.messageId, 64, "消息号");
      requireField(identifier.test(messageId), "消息号须以英文字母或数字开头，仅可含英文字母、数字、短横线和下划线。");
      Object.assign(body, { messageId, sequence: target.sequence + 1 });
    }
  }
  switch (edit.action) {
    case "register": {
      const code = text(draft.code, 32, "编码");
      requireField(identifier.test(code), "编码须以英文字母或数字开头，仅可含英文字母、数字、短横线和下划线。");
      body.code = code.toUpperCase();
      body.name = text(draft.name, 60, "名称");
      requireField(!data[collections[kind]].some((row) => row.code === body.code), "本站已有同类编码，请更换编码。");
      if (kind === "drone") {
        requireField(findItem(data, "nest", draft.nestId), "请选择本站机巢。");
        body.nestId = draft.nestId;
      }
      if (edit.occurrence) {
        const { plan, list } = edit.occurrence;
        const active = list.plans.find((row) => row.id === plan.id);
        const due = list.due.find((entry) => entry.planId === plan.id);
        requireField(
          kind === "task" && validPlanning(list, data, list.date) && active && matches(active, plan),
          "所选计划或版本无效，请刷新。",
        );
        requireField(due?.status === "ready", due?.reason || "计划未到期、已停用或本期已有任务。");
        path = `${base}/plans/${plan.id}/tasks`;
        Object.assign(body, { version: plan.version, date: list.date });
        Object.assign(expected, planSnapshot(plan, list.date), { visitedDeviceIds: [], arrivedDeviceId: null });
      } else if (kind === "task") {
        requireField(draft.droneId && !associationChanged(data, draft), "请重新选择本站无人机和对应机巢。");
        Object.assign(body, { droneId: draft.droneId, nestId: draft.nestId });
      }
      Object.assign(expected, { version: 1, sequence: 0 });
      break;
    }
    case "bind": {
      const row = edit.target;
      const reason = bindingBlock(data, row);
      requireField(row.kind === "drone", "仅无人机可改巢。");
      if (reason) throw new ApiError(reason, 400);
      requireField(row.nestId !== draft.nestId && findItem(data, "nest", draft.nestId), "请选择本站另一机巢。");
      body.nestId = draft.nestId;
      Object.assign(expected, {
        online: row.online,
        battery: row.battery,
        signal: row.signal,
        status: row.status,
        activeAlerts: row.activeAlerts,
      });
      break;
    }
    case "telemetry": {
      body.online = draft.online;
      body.battery = draft.online ? percent(draft.battery, "电量") : null;
      body.signal = draft.online ? percent(draft.signal, "信号") : null;
      if (!draft.online)
        expected.activeAlerts = edit.target.activeAlerts.includes("lowBattery")
          ? ["lowBattery", "offline"]
          : ["offline"];
      break;
    }
    case "arrival": {
      const task = edit.target;
      const device = nextDevice(task);
      requireField(device, "任务已结束或设备已全部到点。");
      body.deviceId = device.id;
      body.note = text(draft.note, 200, "到点说明");
      const visitedDeviceIds = [...task.visitedDeviceIds, device.id];
      Object.assign(expected, {
        arrivedDeviceId: device.id,
        visitedDeviceIds,
        status: "inProgress",
        progress: Math.floor((99 * visitedDeviceIds.length) / task.deviceIds.length),
      });
      break;
    }
    case "receipt": {
      const row = edit.target;
      requireField(!ended(row), "任务已结束，不能再提交进度。");
      if (planned(row))
        requireField(
          draft.status === "failed" || (draft.status === "completed" && !nextDevice(row)),
          "请按任务快照逐台到点，到齐后才能完成。",
        );
      const progress = draft.status === "completed" ? 100 : percent(draft.progress, "进度");
      requireField(draft.status !== "completed" || row.status === "inProgress", "请先提交进行中的回执。");
      requireField(draft.status === "completed" || progress < 100, "仅完成回执可填 100%。");
      requireField(
        progress >= row.progress && !(draft.status === row.status && progress === row.progress),
        "进度不能倒退，进行中须递增。",
      );
      Object.assign(body, { progress, status: draft.status, note: text(draft.note, 200, "说明") });
      break;
    }
    case "review": {
      const row = edit.target;
      requireField(ended(row) && row.reviewNote === null, "仅可为已结束的任务登记一次处置说明。");
      body.note = text(draft.note, 200, "复核说明");
      Object.assign(expected, { reviewNote: body.note, note: row.note, status: row.status, progress: row.progress });
      break;
    }
  }
  for (const [key, value] of Object.entries(body)) {
    if (key !== "version" && key !== "date" && key !== "deviceId" && !(action === "review" && key === "note"))
      expected[key] = value;
  }
  return { role, stationId, actorId, kind, base, path, body, expected, target };
}
export type Submission = ReturnType<typeof prepare>;

function verified(row: Item, request: Submission) {
  if (!validItem(row, request.stationId, request.kind) || !matches(row, request.expected)) return false;
  return row.kind !== "task" || planned(row) === !!request.expected.planId;
}

export function historyPath(item: Item) {
  return stationPath(item.stationId, `aerial/${collections[item.kind]}/${item.id}/history`);
}

export type Recheck = { data: Overview; current?: Item; confirmed?: Item };
export async function checkResult(request: Submission, signal: AbortSignal, saved?: Item): Promise<Recheck> {
  const { role, base, stationId, kind, target, expected } = request;
  requireCurrentActor(request, signal);
  const data = await jsonRequest<Overview>(role, base, signal);
  if (!validOverview(data, stationId)) throw new ApiError("重读的航巡记录与本站不一致。", 502);
  const id = saved?.id ?? target?.id;
  const current = data[collections[kind]].find((row) => {
    if (id) return row.id === id;
    if (row.kind === "task" && expected.planId)
      return row.planId === expected.planId && row.plannedDate === expected.plannedDate;
    return row.code === expected.code;
  });
  if (!current) return { data };
  const version = target ? target.version + 1 : 1;
  let receipt = current;
  // 相同消息的重放返回原版，不能用它覆盖已经更新的概览。
  if (current.version > version) {
    requireCurrentActor(request, signal);
    const history = await jsonRequest<Item[]>(role, historyPath(current), signal);
    if (!validHistory(history, current, data)) throw new ApiError("版本历史与当前记录不符，请重新核对。", 502);
    receipt = history[version - 1];
  }
  const confirmed = verified(receipt, request) && (!saved || matches(receipt, saved));
  return { data, current, confirmed: confirmed ? receipt : undefined };
}

export async function save(request: Submission, signal: AbortSignal) {
  requireCurrentActor(request, signal);
  const saved = await jsonRequest<Item>(request.role, request.path, signal, { method: "POST", body: request.body });
  if (!verified(saved, request)) throw new ApiError("服务回执与当前站点、身份或提交内容不匹配。", 502);
  try {
    const result = await checkResult(request, signal, saved);
    if (result.confirmed) return result;
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof ApiError) throw new ApiError(error.message, 502);
  }
  throw new ApiError("已收到回执，暂未能从本站记录中核实。", 502);
}
