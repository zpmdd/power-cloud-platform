import { ApiError, fetchFile, isSnapshot, stationPath } from "@/lib/api";
import { downloadName } from "@/lib/download-name";
import type { Role } from "@/lib/power";

import { type Detail, queryFor, statuses } from "../../defects/defects";
import {
  type Batch,
  type Case,
  channels,
  includesDevice,
  type Mark,
  type Overview,
  type Step,
  states,
  validId,
  validName,
  validNote,
  validPoint,
  validTaskDevices,
} from "../_imagery/records";

export const findings = { clear: "正常", abnormal: "异常", unknown: "未判读" };
export const defectStates = { ...statuses, none: "未建单" };
export type Filters = Partial<
  Record<"taskId" | "deviceId" | "caseId" | "startMonth" | "endMonth" | "status" | "finding" | "defectStatus", string>
>;
type Task = Overview["tasks"][number] & {
  version: number;
  planId?: string;
  planVersion?: number;
  plannedDate?: string;
  templateId?: string;
  templateVersion?: number;
  templateName?: string;
  nestId: string;
  droneId: string;
  note: string;
  reviewNote: string | null;
  count: number;
};
type Linked = Pick<Detail, "id" | "categoryName" | "status" | "version" | "reportedAt" | "result" | "history"> & {
  categoryId: string;
};
type Event = (Batch | Mark | { action: "return" | "approve"; note: string }) & Pick<Step, "version" | "at" | "role">;
export type Item = Omit<Case, "simulation" | "history" | "allowedActions"> & {
  recaptureTaskId: string | null;
  capturedAt: string;
  updatedAt: string;
  initialFinding: Mark["finding"] | null;
  finding: Mark["finding"] | null;
  returnCount: number;
  history: Event[];
  defect: Linked | null;
};
type Summary = {
  total: number;
  coveredTasks: number;
  completedTasks: number;
  coveredDevices: number;
  availableDevices: number;
  paired: number;
  approved: number;
  returns: number;
  defects: number;
  archived: number;
  byStatus: Record<keyof typeof states, number>;
  byInitial: Record<keyof typeof findings, number>;
  byFinding: Record<keyof typeof findings, number>;
  byDefectStatus: Record<keyof typeof defectStates, number>;
  byCategory: { categoryId: string; categoryName: string; count: number }[];
};
export type Report = Pick<Overview, "stationId" | "simulation" | "notice"> & {
  filters: Filters;
  tasks: Task[];
  devices: (Overview["devices"][number] & { count: number })[];
  items: Item[];
  summary: Summary;
  periods: (Summary & { month: string })[];
  snapshot: string;
  exportBlocked: string | null;
};

export function monthError({ startMonth, endMonth }: Filters): string | undefined {
  if ([startMonth, endMonth].some((m) => m && !/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(m))) return "月份请填写为 YYYY-MM。";
  if (startMonth && endMonth && startMonth > endMonth) return "首批起月不能晚于止月。";
  return undefined;
}

export function surveyPath(sid: string, filters: Filters, snapshot?: string) {
  return stationPath(
    sid,
    snapshot ? `survey-reports/export${queryFor({ ...filters, snapshot })}` : `survey-reports${queryFor(filters)}`,
  );
}

const text = (v: unknown): v is string => typeof v === "string" && !!v.trim();
const instant = (at: string) => text(at) && Number.isFinite(Date.parse(at));
const distinct = (rows: unknown) =>
  Array.isArray(rows) && rows.every((r) => text(r?.id)) && new Set(rows.map((r) => r.id)).size === rows.length;
const outcome = {
  capture: "pending",
  interpret: "interpreted",
  recapture: "paired",
  compare: "submitted",
  return: "returned",
  approve: "approved",
} as const;
const after = {
  capture: ["interpret"],
  interpret: ["recapture"],
  recapture: ["compare"],
  compare: ["return", "approve"],
  return: ["compare"],
  approve: [],
} satisfies Record<Event["action"], string[]>;

function validHistory(row: Item) {
  if (!Array.isArray(row.history) || !row.history.length || row.history.length !== row.version) return false;
  let initial = null,
    latest = null,
    returns = 0,
    second = null;
  const originals = new Set<string>();
  const hashes = new Set<string>();
  for (const [i, s] of row.history.entries()) {
    const allowed: string[] = i ? after[row.history[i - 1].action] : ["capture"];
    if (
      !s ||
      !allowed.includes(s.action) ||
      s.version !== i + 1 ||
      !instant(s.at) ||
      s.role !== (s.action === "return" || s.action === "approve" ? "reviewer" : "operator")
    )
      return false;
    if (s.action === "capture" || s.action === "recapture") {
      if (s.deviceId !== row.deviceId || !validId(s.taskId)) return false;
      if (s.action === "recapture") second = s.taskId;
      else if (s.taskId !== row.taskId) return false;
      for (const key of channels) {
        const file = s[key];
        if (
          !validId(file?.id) ||
          originals.has(file.id) ||
          !validName(file.name) ||
          !isSnapshot(file.sha256) ||
          hashes.has(file.sha256) ||
          !["image/png", "image/jpeg"].includes(file.mime) ||
          !Number.isSafeInteger(file.size) ||
          file.size <= 0 ||
          file.size > 512 * 1024
        )
          return false;
        originals.add(file.id);
        hashes.add(file.sha256);
      }
    } else {
      if ("visible" in s || "thermal" in s || !("note" in s) || !validNote(s.note)) return false;
      if (s.action === "return") returns++;
      if (s.action === "interpret" || s.action === "compare") {
        if (!validPoint(s) || (s.finding !== "clear" && s.finding !== "abnormal")) return false;
        if (s.action === "interpret") initial = s.finding;
        else latest = s.finding;
        if (s.action === "compare" && s.finding === "abnormal") {
          if (!text(s.categoryId) || !text(s.categoryName)) return false;
        } else if ("categoryName" in s) return false;
      } else if ("finding" in s) return false;
    }
  }
  const last = row.history[row.version - 1];
  return (
    row.capturedAt === row.history[0].at &&
    row.updatedAt === last.at &&
    outcome[last.action] === row.status &&
    row.returnCount === returns &&
    row.initialFinding === initial &&
    row.finding === latest &&
    row.recaptureTaskId === second
  );
}

export const actions = {
  report: "建立工单",
  start: "开始处理",
  progress: "处理进展",
  submit: "提交消缺",
  return: "退回",
  archive: "归档",
};
function validDefectHistory(steps: Linked["history"]) {
  let started = false;
  for (const [i, s] of steps.entries()) {
    if (s?.version !== i + 1 || !instant(s.at) || typeof s.note !== "string") return false;
    if (i === 0) {
      if (s.action !== "report" || s.role !== "reviewer" || s.status !== "reported") return false;
      continue;
    }
    const previous = steps[i - 1].status;
    if (previous === "submitted") {
      if (s.role !== "reviewer") return false;
      if (s.action === "return") {
        if (s.status !== "returned" || !text(s.note)) return false;
      } else if (s.action !== "archive" || s.status !== "archived") return false;
      continue;
    }
    if ((previous !== "reported" && previous !== "returned") || s.role !== "operator") return false;
    if (s.action === "start") {
      if (started || s.status !== previous) return false;
      started = true;
    } else if (s.action === "progress") {
      if (!text(s.note) || s.status !== previous) return false;
    } else if (s.action !== "submit" || s.status !== "submitted" || !text(s.note)) return false;
  }
  return true;
}

function validLink(row: Item) {
  const d = row.defect;
  if (row.status !== "approved" || row.finding !== "abnormal") return d === null && row.defectId === null;
  const mark = row.history[row.version - 2];
  if (
    !d ||
    mark.action !== "compare" ||
    !validId(d.id) ||
    d.id !== row.defectId ||
    d.categoryId !== mark.categoryId ||
    d.categoryName !== mark.categoryName ||
    d.reportedAt !== row.updatedAt ||
    !Array.isArray(d.history) ||
    !d.history.length ||
    d.version !== d.history.length
  )
    return false;
  return (
    validDefectHistory(d.history) &&
    d.history[0].at === d.reportedAt &&
    d.history.at(-1)?.status === d.status &&
    d.result === (d.history.findLast((s) => s.action === "submit")?.note ?? "")
  );
}

function validSummary(s: Summary | undefined, rows: Item[], report: Report) {
  const { taskId, deviceId } = report.filters;
  const tasks = new Set(
    rows.flatMap((row) => (row.recaptureTaskId ? [row.taskId, row.recaptureTaskId] : [row.taskId])),
  );
  const count = (test: (row: Item) => boolean) => rows.filter(test).length;
  function matches<K extends string>(
    labels: Record<K, string>,
    totals: Record<K, number> | undefined,
    pick: (r: Item) => K,
  ) {
    return (Object.keys(labels) as K[]).every((key) => totals?.[key] === count((row) => pick(row) === key));
  }
  return (
    s?.total === rows.length &&
    s.completedTasks === (taskId ? 1 : report.tasks.length) &&
    s.availableDevices === (deviceId ? 1 : report.devices.length) &&
    s.coveredTasks === (taskId ? Number(tasks.has(taskId)) : tasks.size) &&
    s.coveredDevices === new Set(rows.map((row) => row.deviceId)).size &&
    matches(states, s.byStatus, (row) => row.status) &&
    matches(findings, s.byInitial, (row) => row.initialFinding ?? "unknown") &&
    matches(findings, s.byFinding, (row) => row.finding ?? "unknown") &&
    matches(defectStates, s.byDefectStatus, (row) => row.defect?.status ?? "none") &&
    s.paired === count((row) => !!row.recaptureTaskId) &&
    s.approved === s.byStatus.approved &&
    s.returns === rows.reduce((n, row) => n + row.returnCount, 0) &&
    s.defects === rows.length - s.byDefectStatus.none &&
    s.archived === s.byDefectStatus.archived &&
    Array.isArray(s.byCategory) &&
    s.byCategory.every(
      (c) =>
        c &&
        text(c.categoryId) &&
        text(c.categoryName) &&
        c.count > 0 &&
        c.count === count((r) => r.defect?.categoryId === c.categoryId && r.defect?.categoryName === c.categoryName),
    ) &&
    s.byCategory.reduce((n, c) => n + c.count, 0) === s.defects
  );
}

function validTaskScope(task: Task, sid: string) {
  const { deviceIds, planId, planVersion, plannedDate, templateId, templateVersion, templateName } = task;
  if (deviceIds === undefined)
    return [planId, planVersion, plannedDate, templateId, templateVersion, templateName].every((v) => v === undefined);
  return (
    validTaskDevices(deviceIds, sid) &&
    validId(planId) &&
    validId(templateId) &&
    text(templateName) &&
    Number.isSafeInteger(planVersion) &&
    (planVersion ?? 0) > 0 &&
    Number.isSafeInteger(templateVersion) &&
    (templateVersion ?? 0) > 0 &&
    text(plannedDate) &&
    /^[1-9]\d{3}-\d{2}-\d{2}$/.test(plannedDate) &&
    instant(plannedDate) &&
    new Date(plannedDate).toISOString().slice(0, 10) === plannedDate
  );
}

export function validReport(data: Report | null, sid: string, filters: Filters) {
  if (
    data?.stationId !== sid ||
    data.simulation !== true ||
    !text(data.notice) ||
    !isSnapshot(data.snapshot) ||
    (data.exportBlocked !== null && !text(data.exportBlocked)) ||
    !data.filters ||
    typeof data.filters !== "object" ||
    Array.isArray(data.filters) ||
    monthError(filters) ||
    Object.keys(data.filters).length !== Object.values(filters).filter(Boolean).length ||
    !Object.entries(data.filters).every(([key, v]) => text(v) && filters[key as keyof Filters] === v) ||
    !distinct(data.tasks) ||
    !distinct(data.devices) ||
    !distinct(data.items) ||
    !Array.isArray(data.periods)
  )
    return false;
  const taskById = new Map(data.tasks.map((t) => [t.id, t]));
  const tasks = new Map(data.tasks.map((t) => [t.id, 0])),
    devices = new Map(data.devices.map((d) => [d.id, 0]));
  if ((filters.taskId && !tasks.has(filters.taskId)) || (filters.deviceId && !devices.has(filters.deviceId)))
    return false;
  const months = new Map<string, Item[]>();
  for (const row of data.items) {
    if (
      row.stationId !== sid ||
      !validId(row.id) ||
      !devices.has(row.deviceId) ||
      !validHistory(row) ||
      !validLink(row)
    )
      return false;
    const ids = new Set([row.taskId]);
    if (row.recaptureTaskId) ids.add(row.recaptureTaskId);
    const month = row.capturedAt.slice(0, 7);
    if (
      (filters.caseId && filters.caseId !== row.id) ||
      (filters.deviceId && filters.deviceId !== row.deviceId) ||
      (filters.taskId && !ids.has(filters.taskId)) ||
      (filters.startMonth && filters.startMonth > month) ||
      (filters.endMonth && filters.endMonth < month) ||
      (filters.status && filters.status !== row.status) ||
      (filters.finding && filters.finding !== (row.finding ?? "unknown")) ||
      (filters.defectStatus && filters.defectStatus !== (row.defect?.status ?? "none"))
    )
      return false;
    for (const id of ids) {
      const task = taskById.get(id);
      if (!task || !includesDevice(task, row.deviceId)) return false;
      tasks.set(id, (tasks.get(id) ?? 0) + 1);
    }
    devices.set(row.deviceId, (devices.get(row.deviceId) ?? 0) + 1);
    if (!months.has(month)) months.set(month, []);
    months.get(month)?.push(row);
  }
  const ordered = [...months.keys()].sort();
  return (
    data.tasks.every(
      (t) =>
        validId(t.id) &&
        validTaskScope(t, sid) &&
        text(t.code) &&
        text(t.name) &&
        text(t.note) &&
        (t.reviewNote === null || text(t.reviewNote)) &&
        Number.isSafeInteger(t.version) &&
        t.version > 0 &&
        tasks.get(t.id) === t.count,
    ) &&
    data.devices.every(
      (d) => d.id.startsWith(`${sid}-`) && text(d.name) && text(d.type) && devices.get(d.id) === d.count,
    ) &&
    validSummary(data.summary, data.items, data) &&
    data.periods.length === ordered.length &&
    data.periods.every((p, i) => p && p.month === ordered[i] && validSummary(p, months.get(p.month) ?? [], data)) &&
    (data.exportBlocked !== null || (data.items.length > 0 && data.summary.paired === data.items.length))
  );
}

export async function fetchArchive(role: Role, sid: string, filters: Filters, report: Report, signal: AbortSignal) {
  if (!validReport(report, sid, filters)) throw new ApiError("报告与本站或当前条件不符，请重新查询。", 409);
  if (report.exportBlocked) throw new ApiError(report.exportBlocked, 409);
  const blob = await fetchFile(role, surveyPath(sid, filters, report.snapshot), signal);
  const header = new DataView(await blob.slice(0, 4).arrayBuffer());
  signal.throwIfAborted();
  // 每个可导出的报告至少有一组图件，应当以 ZIP 文件条目开头。
  if (blob.type !== "application/zip" || header.byteLength !== 4 || header.getUint32(0) !== 0x504b0304)
    throw new ApiError("返回的文件不是航巡报告 ZIP，请重新查询。", 502);
  // 生成端将 64 个 ASCII 字符的完整快照写入 ZIP 注释，紧跟 22 字节的目录结束记录。
  const end = new DataView(await blob.slice(-(22 + 64)).arrayBuffer());
  signal.throwIfAborted();
  if (
    end.byteLength !== 22 + 64 ||
    end.getUint32(0) !== 0x504b0506 ||
    end.getUint16(20, true) !== 64 ||
    new TextDecoder().decode(new Uint8Array(end.buffer, 22)) !== report.snapshot
  )
    throw new ApiError("文件快照与查询结果不符，请重新查询后下载。", 502);
  return { blob, name: downloadName(`航巡报告-${sid}-虚构-${report.snapshot.slice(0, 8)}.zip`) };
}
