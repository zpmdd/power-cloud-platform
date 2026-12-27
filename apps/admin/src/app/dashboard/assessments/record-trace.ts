import type { Role } from "@/lib/power";

import type { Assessment, Detail } from "./assessments";

type Event = Detail["history"][number];
export type RecordTrace = {
  stationId: string;
  recordId: string;
  month: string;
  record: Detail;
  active: boolean;
  source: "manual" | "unknown";
  initial: Assessment | null;
  registration: Event | null;
  withdrawal: { version: number; role: Role; at: string; reason: string } | null;
  supportsWithdrawal?: boolean;
  withdrawalCandidate: boolean;
  withdrawalBlockReason?: string | null;
};

export function matchesTrace(trace: RecordTrace, stationId: string, recordId: string, month?: string) {
  const { record } = trace;
  return (
    trace.stationId === stationId &&
    trace.recordId === recordId &&
    record.stationId === stationId &&
    record.id === recordId &&
    record.month === trace.month &&
    (!month || trace.month === month) &&
    /^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(trace.month) &&
    Number.isSafeInteger(record.version) &&
    record.version > 0 &&
    Array.isArray(record.history)
  );
}

function sameValues(a: Assessment, b: Assessment) {
  return (
    a.stationId === b.stationId &&
    a.id === b.id &&
    a.month === b.month &&
    a.registeredAt === b.registeredAt &&
    a.itemId === b.itemId &&
    a.itemName === b.itemName &&
    a.kind === b.kind &&
    a.value === b.value &&
    a.unit === b.unit &&
    a.amountFen === b.amountFen &&
    a.status === b.status
  );
}

function sameRegistration(a: Event, b: Event) {
  return (
    a.action === "register" &&
    b.action === a.action &&
    a.version === 1 &&
    b.version === a.version &&
    a.role === "operator" &&
    b.role === a.role &&
    a.at === b.at &&
    !!a.note.trim() &&
    a.note === b.note
  );
}

export function withdrawalBlock(trace: RecordTrace, row: Assessment, role: Role, supported: boolean) {
  const { record, initial, registration } = trace;
  if (trace.withdrawalBlockReason) return trace.withdrawalBlockReason;
  if (trace.active !== true || trace.withdrawal !== null) return "该笔已退出，仅供查阅。";
  if (!supported || trace.supportsWithdrawal !== true) return "当前服务仅支持按原号查阅。";
  if (role !== "operator") return "仅运行员可撤回单笔考核误录。";
  if (
    !matchesTrace(trace, row.stationId, row.id, row.month) ||
    row.version !== record.version ||
    !sameValues(row, record)
  )
    return "所选笔或版本已变化，请刷新列表后核对。";
  if (trace.source !== "manual" || !initial || !registration) return "缺少可核的人工初登依据。";
  if (record.status !== "pending") return "仅待处理的初登可撤回。";
  if (
    initial.hasSupplement !== false ||
    row.hasSupplement ||
    row.original ||
    row.groupProgress ||
    record.supplement ||
    record.original ||
    record.groupProgress
  )
    return "已有补充材料、原单或关联进度，仅供查阅。";
  if (
    trace.withdrawalCandidate !== true ||
    trace.withdrawalBlockReason !== null ||
    initial.version !== 1 ||
    record.version !== 1 ||
    !sameValues(initial, record) ||
    record.history.length !== 1 ||
    registration.at !== record.registeredAt ||
    !sameRegistration(registration, record.history[0])
  )
    return "该笔未核清独立初登依据，仅供查阅。";
}

export function withdrawalRequest(trace: RecordTrace, reason: string, confirmed: boolean) {
  const { stationId, month, recordId, record } = trace;
  return { stationId, month, recordId, version: record.version, reason: reason.trim(), confirmed };
}

export function withdrawalRecorded(
  before: RecordTrace,
  saved: RecordTrace,
  body: ReturnType<typeof withdrawalRequest>,
) {
  const { record, registration, initial, withdrawal } = saved;
  const version = body.version + 1;
  if (
    !matchesTrace(saved, body.stationId, body.recordId, body.month) ||
    !withdrawal ||
    !registration ||
    !before.registration ||
    !initial ||
    record.history.length !== 2
  )
    return false;
  const [first, last] = record.history;
  return (
    saved.active === false &&
    saved.withdrawalCandidate === false &&
    saved.source === "manual" &&
    record.version === version &&
    withdrawal.version === version &&
    last.version === version &&
    sameValues(record, before.record) &&
    !record.supplement &&
    !record.original &&
    !record.groupProgress &&
    initial.version === 1 &&
    initial.hasSupplement === false &&
    sameValues(initial, before.record) &&
    sameRegistration(before.registration, registration) &&
    sameRegistration(registration, first) &&
    last.action === "withdraw" &&
    last.role === "operator" &&
    withdrawal.role === last.role &&
    !!last.at &&
    last.at === withdrawal.at &&
    last.note === body.reason &&
    withdrawal.reason === body.reason
  );
}
