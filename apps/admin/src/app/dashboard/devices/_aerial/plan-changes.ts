import { ApiError, jsonRequest, requireCurrentActor, stationPath } from "@/lib/api";

import { type Operator, requireField, text } from "./actions";
import { inCatalog, templateRef } from "./order";
import {
  collection,
  type Plan,
  type Planning,
  type Revision,
  revisionHistory,
  scheduleValid,
  type Template,
  validPlanning,
  validRevision,
} from "./planning";
import { type Item, identifier, matches, type Overview, validHistory, validId } from "./records";

export type Change = { kind: "template"; row?: Template } | { kind: "plan"; row?: Plan; disable?: boolean };

export function draftFor(change: Change, date: string) {
  const plan = change.kind === "plan" ? change.row : undefined;
  return {
    name: change.row?.name ?? "",
    code: change.row?.code ?? "",
    deviceIds: change.row?.deviceIds ?? [],
    templateId: plan?.templateId ?? "",
    droneId: plan?.droneId ?? "",
    schedule: plan?.schedule ?? "once",
    startDate: plan?.startDate ?? date,
    endDate: plan?.endDate ?? date,
    intervalDays: String(plan?.intervalDays ?? 1),
  };
}
export type PlanDraft = ReturnType<typeof draftFor>;

export function moveDevice(ids: string[], index: number, step: 1 | -1) {
  const next = index + step;
  if (index < 0 || index >= ids.length || next < 0 || next >= ids.length) return ids;
  const result = ids.slice();
  [result[index], result[next]] = [result[next], result[index]];
  return result;
}

export function bindingVersion(data: Overview, droneId: string, history?: Item[]) {
  const drone = data.drones.find((d) => d.id === droneId);
  if (!drone) return;
  if (drone.action !== "telemetry") return drone.version;
  if (history && validHistory(history, drone, data))
    return history.findLast((r) => r.action === "register" || r.action === "bind")?.version;
}

export function prepareChange(
  identity: Operator,
  data: Overview,
  list: Planning,
  change: Change,
  draft: PlanDraft,
  history?: Item[],
) {
  const { role, actorId, stationId } = identity;
  if (role !== "operator" || (actorId !== undefined && !validId(actorId)) || data.stationId !== stationId)
    throw new ApiError("无本站演练登记权限。", 403);
  const { kind, row } = change;
  const entries = list[collection[kind]];
  if (!validPlanning(list, data, list.date) || (row && !entries.some((entry) => matches(entry, row))))
    throw new ApiError("本站资料或版本已变化，请刷新。", 409);
  const base = stationPath(stationId, `aerial/${collection[kind]}`);
  const path = row ? `${base}/${row.id}/revisions` : base;
  const code = row?.code ?? text(draft.code, 32, "编码").toUpperCase();
  if (!row) {
    requireField(identifier.test(draft.code.trim()), "编码须以字母或数字开头，仅可含英文字母、数字、短横线和下划线。");
    requireField(!entries.some((item) => item.code === code), "本站已有同类编码，请更换。");
  }
  const body: Record<string, unknown> = row ? { version: row.version } : { code };
  body.name = text(draft.name, 60, "名称");
  const expected: Record<string, unknown> = { stationId, role, actorId: actorId ?? null, code };
  if (row) expected.id = row.id;
  if (change.kind === "template") {
    const ids = draft.deviceIds;
    requireField(
      ids.length && ids.length <= 99 && new Set(ids).size === ids.length,
      "请按次序选择 1–99 个不同的本站设备。",
    );
    const devices = ids.map((id) => list.devices.find((device) => device.id === id));
    requireField(devices.every(Boolean), "原清单中有设备已不在本站目录，请移除后再保存。");
    body.deviceIds = ids;
    expected.devices = devices;
  } else if (change.disable) {
    const old = change.row;
    requireField(old?.enabled, "请选择当前启用的计划。");
    const {
      name,
      templateId,
      templateVersion,
      droneId,
      nestId,
      schedule,
      startDate,
      endDate,
      intervalDays,
      bindingVersion,
    } = old;
    Object.assign(body, {
      name,
      templateId,
      templateVersion,
      droneId,
      nestId,
      schedule,
      startDate,
      endDate,
      intervalDays,
      enabled: false,
    });
    Object.assign(expected, templateRef(old), { bindingVersion });
  } else {
    const template = list.templates.find((t) => t.id === draft.templateId);
    const drone = data.drones.find((d) => d.id === draft.droneId);
    requireField(template && drone, "请选择本站的模板和无人机。");
    requireField(inCatalog(template, list.devices), "设备资料已变化，请先复核并改版模板。");
    const binding = bindingVersion(data, drone.id, history);
    requireField(binding, "当前机巢关联版本未核实，请刷新。");
    const { startDate, schedule } = draft;
    const once = schedule === "once";
    const endDate = once ? startDate : draft.endDate;
    const intervalDays = once ? null : Number(draft.intervalDays);
    requireField(
      (once || /^\d+$/.test(draft.intervalDays)) && scheduleValid({ startDate, endDate, schedule, intervalDays }),
      "请核对起止日期，周期须为 1–365 天的整数，结束日期不得早于开始日期。",
    );
    Object.assign(body, {
      templateId: template.id,
      templateVersion: template.version,
      droneId: drone.id,
      nestId: drone.nestId,
      schedule,
      startDate,
      endDate,
      intervalDays,
      enabled: true,
    });
    Object.assign(expected, {
      bindingVersion: binding,
      templateName: template.name,
      devices: template.devices,
      deviceIds: template.deviceIds,
    });
  }
  const version = (row?.version ?? 0) + 1;
  Object.assign(expected, body, { version });
  return { stationId, role, actorId, kind, path, base, body, expected, version, code, id: row?.id };
}
export type Request = ReturnType<typeof prepareChange>;

export async function checkChange(request: Request, signal: AbortSignal, reply?: Revision) {
  const { role, base, stationId, kind, version, code } = request;
  requireCurrentActor(request, signal);
  const rows = await jsonRequest<Revision[]>(role, base, signal);
  if (
    !Array.isArray(rows) ||
    rows.some((r) => !validRevision(r, stationId, kind)) ||
    new Set(rows.map((r) => r.code)).size !== rows.length ||
    new Set(rows.map((r) => r.id)).size !== rows.length
  )
    throw new ApiError("清单与本站记录不匹配，请重新核对。", 502);
  const current = rows.find((r) => r.code === code);
  if (!current || current.version < version || current.id !== (reply?.id ?? request.id ?? current.id))
    return { current, confirmed: false };
  let recorded = current;
  if (current.version > version) {
    requireCurrentActor(request, signal);
    const history = await jsonRequest<Revision[]>(role, `${base}/${current.id}/history`, signal);
    if (!revisionHistory(history, current)) throw new ApiError("记录历史不完整，请刷新后核对。", 502);
    recorded = history[version - 1];
  }
  return { current, confirmed: matches(recorded, request.expected) && (!reply || matches(recorded, reply)) };
}

export async function saveChange(request: Request, signal: AbortSignal) {
  requireCurrentActor(request, signal);
  const reply = await jsonRequest<Revision>(request.role, request.path, signal, { method: "POST", body: request.body });
  if (!validRevision(reply, request.stationId, request.kind) || !matches(reply, request.expected))
    throw new ApiError("服务回执与本站提交内容不符。", 502);
  try {
    const result = await checkChange(request, signal, reply);
    if (result.confirmed && result.current) return result.current;
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof ApiError) throw new ApiError(error.message, 502);
  }
  throw new ApiError("暂未从本站清单核实提交结果。", 502);
}
