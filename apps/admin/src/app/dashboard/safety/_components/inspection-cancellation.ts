import { ApiError, jsonRequest, requireCurrentActor } from "@/lib/api";
import type { Role } from "@/lib/power";
import { trimFormText } from "@/lib/service-text";

import { sameValue } from "../../production/task-items";
import { validDay } from "./hazard-ledger";
import { type Inspection, isInspection, planFields, retainedInspection, type SafetyRecord, safetyPath } from "./safety";

export const activePlans = "inspections?includeCancellation=1";
export const cancelledPlans = "inspections?scope=cancelled";

export function cancellationTarget(selected: SafetyRecord[], stationId: string) {
  const [row] = selected;
  if (
    selected.length !== 1 ||
    !isInspection(row) ||
    !row.id ||
    row.stationId !== stationId ||
    row.status !== "planned" ||
    row.cancelled !== false ||
    retainedInspection(row) ||
    row.supportsCancellation !== true ||
    row.cancellationCandidate !== true ||
    row.linkedHazardCount !== 0 ||
    row.checkedDate !== null ||
    row.archivedAt !== null ||
    row.result !== "" ||
    row.problemCount !== undefined ||
    row.rectifiedCount !== undefined ||
    !validDay(row.plannedDate) ||
    typeof row.unit !== "string" ||
    !row.unit.trim() ||
    typeof row.content !== "string" ||
    !row.content.trim() ||
    !Array.isArray(row.history) ||
    !row.history.length ||
    row.version !== row.history.length
  )
    return;
  // 首次排定原文没有版号。修订只能按连续的前后值回溯，旧计划允许未填检查人。
  let current = Object.fromEntries(planFields.map((key) => [key, row[key] ?? ""]));
  for (let index = row.history.length - 1; index >= 0; index--) {
    const step = row.history[index];
    if (
      step?.role !== "operator" ||
      typeof step.note !== "string" ||
      !step.note.trim() ||
      !Number.isFinite(Date.parse(step.at))
    )
      return;
    if (index === 0) return step.action === "plan" && step.note === current.content ? row : undefined;
    if (
      step.action !== "revise" ||
      step.version !== index + 1 ||
      !step.before ||
      !sameValue(current, { inspector: "", ...step.after })
    )
      return;
    current = { inspector: "", ...step.before };
  }
}

export function matchesCancellation(row: Inspection, reason: string, saved: Inspection) {
  const last = saved && Array.isArray(saved.history) && saved.history.at(-1);
  if (!last || !Number.isFinite(Date.parse(last.at))) return false;
  const version = row.version + 1;
  const before = Object.fromEntries(planFields.filter((key) => Object.hasOwn(row, key)).map((key) => [key, row[key]]));
  // 回执和两处原号读取均无候选提示，撤销前快照不补写旧记录未提供的检查人。
  const { supportsCancellation, cancellationCandidate, linkedHazardCount, ...original } = row;
  return sameValue(saved, {
    ...original,
    version,
    cancelled: true,
    readOnly: true,
    history: [
      ...row.history,
      {
        action: "cancel",
        version,
        previousVersion: row.version,
        confirmed: true,
        note: reason,
        role: "operator",
        at: last.at,
        before,
        linkedHazardCount: 0,
      },
    ],
  });
}

function validList(items: Inspection[], stationId: string) {
  return (
    Array.isArray(items) &&
    items.every((item) => item && item.stationId === stationId && item.id && isInspection(item)) &&
    new Set(items.map((item) => item.id)).size === items.length
  );
}

export function validArchive(items: Inspection[], stationId: string) {
  return (
    validList(items, stationId) &&
    items.every((item) => item.cancelled === true && item.readOnly === true && item.status === "planned")
  );
}

export function verifiedLists(saved: Inspection, current: Inspection, active: Inspection[], archive: Inspection[]) {
  return (
    sameValue(current, saved) &&
    validList(active, saved.stationId) &&
    active.every((item) => item.id !== saved.id && !retainedInspection(item)) &&
    validArchive(archive, saved.stationId) &&
    sameValue(
      archive.find((item) => item.id === saved.id),
      saved,
    )
  );
}

export async function cancelInspection(
  signal: AbortSignal,
  role: Role,
  actorId: string | undefined,
  stationId: string,
  row: Inspection,
  input: string,
  confirmed: boolean,
) {
  const reason = trimFormText(input);
  if (
    role !== "operator" ||
    !cancellationTarget([row], stationId) ||
    !reason ||
    Array.from(input).length > 1000 ||
    !confirmed
  )
    throw new ApiError("请核对待检查计划、撤销原因和确认项。", 409);
  const { id, version } = row;
  const path = safetyPath(stationId, `inspections/${encodeURIComponent(id)}`);
  requireCurrentActor({ role, actorId, stationId }, signal);
  const pending = new ApiError("撤销结果尚未核实。请按原号查看最新记录，勿重复提交。", 409);
  const saved = await jsonRequest<Inspection>(role, `${path}/actions`, signal, {
    method: "POST",
    body: { action: "cancel", stationId, id, version, reason, confirmed },
  }).catch((error: unknown) => {
    signal.throwIfAborted();
    if (error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 408) throw error;
    throw pending;
  });
  if (!matchesCancellation(row, reason, saved)) throw pending;
  const [current, active, archive] = await Promise.all([
    jsonRequest<Inspection>(role, path, signal),
    jsonRequest<Inspection[]>(role, safetyPath(stationId, activePlans), signal),
    jsonRequest<Inspection[]>(role, safetyPath(stationId, cancelledPlans), signal),
  ]).catch(() => {
    throw pending;
  });
  if (!verifiedLists(saved, current, active, archive)) throw pending;
  return { saved, active };
}
