import {
  calendarDay,
  type Device,
  inCatalog,
  type Order,
  type TemplateRef,
  templateRef,
  validDevice,
  validOrder,
} from "./order";
import { type Common, identifier, matches, type Overview, planned, type Task, timestamp, validId } from "./records";

type Entry = Omit<Common, "action"> & { action: "register" | "revise" };
export type Template = Entry & Order & { kind: "template" };
export type Plan = Entry &
  TemplateRef & {
    kind: "plan";
    schedule: "once" | "interval";
    startDate: string;
    endDate: string;
    intervalDays: number | null;
    enabled: boolean;
    nestId: string;
    droneId: string;
    bindingVersion: number;
  };
export type Revision = Plan | Template;
type Due = {
  planId: string;
  planVersion: number;
  date: string;
  taskId: string | null;
  status: "registered" | "ready" | "blocked";
  reason: string | null;
};
export type Planning = {
  stationId: string;
  simulation: true;
  date: string;
  devices: Device[];
  templates: Template[];
  plans: Plan[];
  due: Due[];
};
export const collection = { template: "templates", plan: "plans" } as const;

export function scheduleValid(row: Pick<Plan, "schedule" | "startDate" | "endDate" | "intervalDays">) {
  if (!calendarDay(row.startDate) || !calendarDay(row.endDate) || row.endDate < row.startDate) return false;
  if (row.schedule === "once") return row.startDate === row.endDate && row.intervalDays === null;
  const step = row.intervalDays;
  return row.schedule === "interval" && step !== null && Number.isInteger(step) && step >= 1 && step <= 365;
}

export function dueOn(row: Plan, date: string) {
  if (!row.enabled || date < row.startDate || date > row.endDate) return false;
  return (
    row.schedule === "once" ||
    (row.intervalDays !== null && ((Date.parse(date) - Date.parse(row.startDate)) / 86400000) % row.intervalDays === 0)
  );
}

function version(value: number) {
  return Number.isSafeInteger(value) && value > 0;
}
function name(value: string) {
  return typeof value === "string" && !!value.trim() && [...value].length <= 60;
}

export function validRevision(row: Revision, sid: string, kind: Revision["kind"]) {
  if (
    !row ||
    row.kind !== kind ||
    row.stationId !== sid ||
    row.simulation !== true ||
    !validId(row.id) ||
    !version(row.version) ||
    row.sequence !== 0 ||
    row.messageId !== null ||
    row.action !== (row.version === 1 ? "register" : "revise") ||
    row.role !== "operator" ||
    (row.actorId !== null && !validId(row.actorId)) ||
    !timestamp(row.at) ||
    typeof row.code !== "string" ||
    row.code.length > 32 ||
    !identifier.test(row.code) ||
    row.code !== row.code.toUpperCase() ||
    !name(row.name) ||
    !validOrder(row, sid)
  )
    return false;
  if (row.kind === "template") return true;
  return (
    scheduleValid(row) &&
    typeof row.enabled === "boolean" &&
    validId(row.templateId) &&
    version(row.templateVersion) &&
    name(row.templateName) &&
    validId(row.nestId) &&
    validId(row.droneId) &&
    version(row.bindingVersion)
  );
}

export function revisionHistory(rows: Revision[], current: Revision) {
  return (
    Array.isArray(rows) &&
    rows.length === current.version &&
    rows.every(
      (row, index) =>
        validRevision(row, current.stationId, current.kind) &&
        row.id === current.id &&
        row.code === current.code &&
        row.version === index + 1,
    ) &&
    matches(rows[rows.length - 1], current)
  );
}

export function occurrence(data: Overview, plan: Plan, date: string) {
  return data.tasks.find((task) => task.planId === plan.id && task.plannedDate === date);
}

export function planSnapshot(plan: Plan, date: string) {
  return {
    ...templateRef(plan),
    planId: plan.id,
    planVersion: plan.version,
    plannedDate: date,
    nestId: plan.nestId,
    droneId: plan.droneId,
  };
}

export function planWarning(row: Plan, list: Planning, data: Overview) {
  const template = list.templates.find((item) => item.id === row.templateId);
  if (template?.version !== row.templateVersion) return "模板已改版";
  const drone = data.drones.find((item) => item.id === row.droneId);
  if (!drone || drone.nestId !== row.nestId || (drone.action !== "telemetry" && drone.version !== row.bindingVersion))
    return "无人机关联已变化";
  if (!inCatalog(row, list.devices)) return "设备档案已变化";
}

function validOccurrence(task: Task, row: Plan, date: string) {
  return (
    planned(task) &&
    task.planVersion <= row.version &&
    (task.planVersion < row.version || matches(task, planSnapshot(row, date)))
  );
}

export function validPlanning(list: Planning | null, data: Overview, date: string) {
  if (
    list?.simulation !== true ||
    list.stationId !== data.stationId ||
    list.date !== date ||
    !calendarDay(date) ||
    !Array.isArray(list.devices) ||
    !Array.isArray(list.due) ||
    !Array.isArray(list.plans) ||
    !Array.isArray(list.templates) ||
    list.devices.some((d) => !validDevice(d, data.stationId)) ||
    new Set(list.devices.map((d) => d.id)).size !== list.devices.length
  )
    return false;
  const ids = new Set([...data.nests, ...data.drones, ...data.tasks].map((row) => row.id));
  const codes = new Set<string>();
  for (const kind of ["template", "plan"] as const) {
    for (const row of list[collection[kind]]) {
      if (!validRevision(row, data.stationId, kind) || ids.has(row.id) || codes.has(kind + row.code)) return false;
      ids.add(row.id);
      codes.add(kind + row.code);
    }
  }
  if (list.due.some((item) => !item)) return false;
  const due = new Map(list.due.map((item) => [item.planId, item]));
  if (due.size !== list.due.length) return false;
  for (const task of data.tasks) {
    if (!planned(task)) continue;
    const row = list.plans.find((plan) => plan.id === task.planId);
    if (
      !row ||
      !validOccurrence(task, row, task.plannedDate) ||
      (row.version === task.planVersion && !dueOn(row, task.plannedDate))
    )
      return false;
  }
  for (const row of list.plans) {
    const template = list.templates.find((t) => t.id === row.templateId);
    const drone = data.drones.find((d) => d.id === row.droneId);
    if (
      !template ||
      row.templateVersion > template.version ||
      !drone ||
      row.bindingVersion > drone.version ||
      !data.nests.some((n) => n.id === row.nestId) ||
      (row.templateVersion === template.version &&
        (row.templateName !== template.name || !matches(row, { devices: template.devices })))
    )
      return false;
    const existing = occurrence(data, row, date);
    if (!dueOn(row, date)) continue;
    const entry = due.get(row.id);
    if (!entry || entry.planVersion !== row.version || entry.date !== date) return false;
    due.delete(row.id);
    if (existing) {
      if (entry.status !== "registered" || entry.taskId !== existing.id || entry.reason !== null) return false;
    } else if (entry.taskId !== null) return false;
    else if (entry.status === "blocked") {
      if (typeof entry.reason !== "string" || !entry.reason.trim()) return false;
    } else if (entry.status !== "ready" || entry.reason !== null || planWarning(row, list, data)) return false;
  }
  return !due.size;
}
