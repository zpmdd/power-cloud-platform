import { isSnapshot } from "@/lib/api";
import type { Device, PhotoRef, Role } from "@/lib/power";

export const states = {
  pending: "待初判",
  interpreted: "待复检图",
  paired: "待比对",
  submitted: "待复核",
  returned: "待更正",
  approved: "已复核",
};
export const labels = {
  capture: "登记首批",
  interpret: "初判",
  recapture: "登记复检批",
  compare: "复检比对",
  return: "退回更正",
  approve: "复核通过",
};
export const channels = ["visible", "thermal"] as const;
export const channelName = { visible: "可见光", thermal: "红外示意" };
export type Channel = (typeof channels)[number];
export type Action = keyof typeof labels;
export type Scope = { stationId: string; role: Role; actorId: string | null | undefined };
export type Original = Required<PhotoRef>;
export type Point = { x: number; y: number };
export type Batch = {
  action: "capture" | "recapture";
  deviceId: string;
  taskId: string;
  visible: Original;
  thermal: Original;
};
export type Mark = Point & {
  action: "interpret" | "compare";
  finding: "clear" | "abnormal";
  note: string;
  categoryId?: string;
  categoryName?: string;
  categoryVersion?: number;
};
export type Step = (Batch | Mark | { action: "return" | "approve"; note: string }) & {
  version: number;
  requestId: string;
  role: "operator" | "reviewer";
  actorId: string | null;
  at: string;
};
export type Case = {
  id: string;
  stationId: string;
  simulation: true;
  deviceId: string;
  taskId: string;
  version: number;
  status: keyof typeof states;
  history: Step[];
  allowedActions: Action[];
  defectId: string | null;
};
export type Overview = {
  stationId: string;
  simulation: true;
  notice: string;
  tasks: { id: string; code: string; name: string; deviceIds?: string[] }[];
  devices: Pick<Device, "id" | "type" | "name">[];
  categories: { id: string; deviceType: string; name: string; version: number }[];
  items: Case[];
};

const next: Record<Case["status"], Action[]> = {
  pending: ["interpret"],
  interpreted: ["recapture"],
  paired: ["compare"],
  returned: ["compare"],
  submitted: ["return", "approve"],
  approved: [],
};
const outcome: Record<Action, Case["status"]> = {
  capture: "pending",
  interpret: "interpreted",
  recapture: "paired",
  compare: "submitted",
  return: "returned",
  approve: "approved",
};
const who = (action: Action) => (action === "return" || action === "approve" ? "reviewer" : "operator");
export const validId = (id: unknown): id is string => typeof id === "string" && /^[a-f0-9]{32}$/.test(id);
const text = (v: unknown): v is string => typeof v === "string" && !!v.trim();
const positive = (v: number) => Number.isSafeInteger(v) && v > 0;
const distinct = (rows: unknown) =>
  Array.isArray(rows) && rows.every((r) => text(r?.id)) && new Set(rows.map((r) => r.id)).size === rows.length;
export const validPoint = ({ x, y }: Point) => [x, y].every((n) => Number.isInteger(n) && n >= 0 && n <= 1000);
export const validName = (name: string) =>
  text(name) &&
  name.trim() === name &&
  Array.from(name).length <= 100 &&
  !/[\\/\p{C}\p{Z}]/u.test(name.replaceAll(" ", ""));
export const validNote = (note: string) =>
  text(note) && Array.from(note).length <= 300 && !/[\p{C}\p{Z}]/u.test(note.replaceAll(" ", ""));
export const isBatch = (s: Step): s is Step & Batch => s.action === "capture" || s.action === "recapture";
export const isMark = (s: Step): s is Step & Mark => s.action === "interpret" || s.action === "compare";
export const conclusion = (m: Mark) => (m.finding === "clear" ? "正常" : "异常");
export function can(scope: Scope, action: Action, row?: Case) {
  const { role, actorId, stationId } = scope;
  if (who(action) !== role || (actorId !== null && !validId(actorId))) return false;
  if (!row) return action === "capture";
  return (
    row.stationId === stationId &&
    next[row.status].includes(action) &&
    row.allowedActions.includes(action) &&
    row.history.every(
      (s) => (s.actorId === null) === (actorId === null) && (!actorId || s.actorId !== actorId || s.role === role),
    )
  );
}
export function validTaskDevices(ids: string[] | undefined, sid: string) {
  return (
    ids === undefined ||
    (Array.isArray(ids) &&
      ids.length > 0 &&
      ids.length <= 99 &&
      new Set(ids).size === ids.length &&
      ids.every((id) => text(id) && id.startsWith(`${sid}-`)))
  );
}

export function includesDevice(task: Overview["tasks"][number], deviceId: string) {
  return task.deviceIds === undefined || (Array.isArray(task.deviceIds) && task.deviceIds.includes(deviceId));
}

export function taskName(data: Overview, id: string) {
  const task = data.tasks.find((t) => t.id === id);
  return task ? `${task.code} · ${task.name}` : id;
}

export function validCase(row: Case | null, data: Overview) {
  if (
    row?.simulation !== true ||
    row.stationId !== data.stationId ||
    !validId(row.id) ||
    !data.devices.some((d) => d.id === row.deviceId) ||
    !Array.isArray(row.history) ||
    !positive(row.version) ||
    row.version !== row.history.length ||
    !Array.isArray(row.allowedActions)
  )
    return false;
  const images = new Set<string>(),
    hashes = new Set<string>(),
    requests = new Set<string>();
  const actors = new Map<string, Role>();
  let status: Case["status"] | undefined;
  let abnormal = false;
  for (const [index, s] of row.history.entries()) {
    if (
      !s ||
      s.version !== index + 1 ||
      !(status ? next[status].includes(s.action) : s.action === "capture") ||
      s.role !== who(s.action) ||
      !text(s.at) ||
      !Number.isFinite(Date.parse(s.at)) ||
      !text(s.requestId) ||
      !/^[\w-]{1,96}$/.test(s.requestId) ||
      requests.has(s.requestId) ||
      (s.actorId === null) !== (row.history[0].actorId === null)
    )
      return false;
    requests.add(s.requestId);
    if (s.actorId !== null) {
      if (!validId(s.actorId) || (actors.has(s.actorId) && actors.get(s.actorId) !== s.role)) return false;
      actors.set(s.actorId, s.role);
    }
    status = outcome[s.action];
    if (isBatch(s)) {
      if (
        s.deviceId !== row.deviceId ||
        (!index && s.taskId !== row.taskId) ||
        !data.tasks.some((t) => t.id === s.taskId && includesDevice(t, row.deviceId))
      )
        return false;
      for (const key of channels) {
        const file = s[key];
        if (
          !validId(file?.id) ||
          !validName(file.name) ||
          !positive(file.size) ||
          file.size > 512 * 1024 ||
          !["image/png", "image/jpeg"].includes(file.mime) ||
          !isSnapshot(file.sha256) ||
          images.has(file.id) ||
          hashes.has(file.sha256)
        )
          return false;
        images.add(file.id);
        hashes.add(file.sha256);
      }
    } else {
      if (!validNote(s.note)) return false;
      if (isMark(s)) {
        if (!validPoint(s) || !["clear", "abnormal"].includes(s.finding)) return false;
        abnormal = s.action === "compare" && s.finding === "abnormal";
        if (
          abnormal
            ? !(text(s.categoryId) && positive(s.categoryVersion ?? 0) && text(s.categoryName))
            : "categoryId" in s || "categoryVersion" in s || "categoryName" in s
        )
          return false;
      }
    }
  }
  return (
    !!status &&
    row.status === status &&
    row.allowedActions.every((a) => next[row.status].includes(a)) &&
    (status === "approved" && abnormal ? validId(row.defectId) : row.defectId === null)
  );
}
export function validOverview(data: Overview, sid: string) {
  return (
    !!data &&
    data.simulation === true &&
    data.stationId === sid &&
    text(data.notice) &&
    distinct(data.tasks) &&
    data.tasks.every((t) => validId(t.id) && text(t.name) && text(t.code) && validTaskDevices(t.deviceIds, sid)) &&
    distinct(data.devices) &&
    data.devices.every((d) => d.id.startsWith(`${sid}-`) && text(d.name) && text(d.type)) &&
    distinct(data.categories) &&
    data.categories.every((c) => positive(c.version) && text(c.name) && text(c.deviceType)) &&
    distinct(data.items) &&
    data.items.every((row) => validCase(row, data))
  );
}
