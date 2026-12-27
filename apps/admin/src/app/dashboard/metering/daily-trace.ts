import { useResource } from "@/hooks/use-resource";
import { ApiError, isSnapshot, jsonRequest, requireCurrentActor, stationPath } from "@/lib/api";
import type { Role } from "@/lib/power";
import { trimFormText } from "@/lib/service-text";

import { useStation } from "../_components/scope";
import { detailKeys } from "./daily-details";
import type { DailyResult, Filters } from "./daily-range";
import { dailyFields, type Reading, type Values } from "./metering";

type Entry = { version: number; role: Role | null; reason: string | null; at: string | null };
type Movement = Entry & { action: "withdraw" | "reentry"; reentryOf?: number };
type Receipt = Movement & { stationId: string; period: string; source: "independent" };
export type DailyTrace = {
  stationId: string;
  period: string;
  source?: "independent";
  supportsWithdrawalAndReentry?: boolean;
  manualHistoryVerified: boolean;
  withdrawalCandidate: boolean;
  latestVersion: number;
  activeVersion: number | null;
  firstVersion: number | null;
  reentryOf: number | null;
  versions: (Entry & { values: Values })[];
  events: (Movement & { before: Values | null; after: Values | null })[];
};

function sameValues(a: Values, b: Values) {
  return (
    dailyFields.every((key) => a[key] === b[key]) &&
    a.limited === b.limited &&
    detailKeys.every((key) => (a.details?.[key] ?? null) === (b.details?.[key] ?? null))
  );
}

function hasValues(values: Values) {
  return (
    dailyFields.some((key) => values[key] != null) ||
    values.limited != null ||
    detailKeys.some((key) => values.details?.[key] != null)
  );
}

function manual(entry: Entry) {
  return (
    entry.role === "operator" &&
    typeof entry.reason === "string" &&
    !!trimFormText(entry.reason) &&
    typeof entry.at === "string" &&
    /(?:Z|[+-]\d\d:\d\d)$/.test(entry.at) &&
    Number.isFinite(Date.parse(entry.at))
  );
}

function sameEntry(a: Entry, b: Entry) {
  return a.version === b.version && a.at === b.at && a.reason === b.reason && a.role === b.role;
}

function original(trace: DailyTrace | null | undefined, stationId: string, period: string): trace is DailyTrace {
  return (
    trace?.stationId === stationId &&
    trace.period === period &&
    (trace.source === "independent" ||
      (trace.source === undefined && trace.supportsWithdrawalAndReentry === undefined)) &&
    Number.isSafeInteger(trace.latestVersion) &&
    trace.latestVersion >= 0 &&
    Array.isArray(trace.versions) &&
    trace.versions.every(
      (row: DailyTrace["versions"][number] | null) => row?.values && Number.isSafeInteger(row.version),
    ) &&
    Array.isArray(trace.events) &&
    trace.events.every((event: Movement | null) => event?.action === "withdraw" || event?.action === "reentry")
  );
}

// 仅完整的人工数值链可办理。撤回指原版，重录才增加版号，两个事件可落在同一数值版。
function verified(trace: DailyTrace) {
  if (
    trace.source !== "independent" ||
    trace.supportsWithdrawalAndReentry !== true ||
    trace.manualHistoryVerified !== true ||
    trace.latestVersion < 1 ||
    trace.versions.length !== trace.latestVersion
  )
    return false;
  let first: number | null = 1;
  let index = 0;
  for (const [i, row] of trace.versions.entries()) {
    if (row.version !== i + 1 || !manual(row) || !hasValues(row.values)) return false;
    if (first === null) {
      const entry = trace.events[index++];
      if (
        entry?.action !== "reentry" ||
        entry.reentryOf !== i ||
        !sameEntry(row, entry) ||
        entry.before !== null ||
        !entry.after ||
        !sameValues(row.values, entry.after)
      )
        return false;
      first = row.version;
    }
    const event = trace.events[index];
    if (event?.action === "withdraw" && event.version === row.version) {
      if (!manual(event) || !event.before || !sameValues(row.values, event.before) || event.after !== null)
        return false;
      first = null;
      index++;
    }
  }
  return (
    index === trace.events.length &&
    first === trace.firstVersion &&
    trace.activeVersion === (first === null ? null : trace.latestVersion) &&
    trace.reentryOf === (first === null ? trace.latestVersion : null)
  );
}

export function fillMode(trace: DailyTrace) {
  if (
    trace.latestVersion === 0 &&
    !trace.versions.length &&
    !trace.events.length &&
    [trace.activeVersion, trace.firstVersion, trace.reentryOf].every((version) => version === null)
  )
    return "initial";
  if (trace.activeVersion === null && verified(trace)) return "reentry";
  return "unavailable";
}

export function canWithdraw(trace: DailyTrace, day: Reading) {
  const latest = trace.versions.at(-1);
  return (
    trace.period === day.date &&
    trace.withdrawalCandidate === true &&
    day.version !== null &&
    validDay(day) &&
    day.version === trace.activeVersion &&
    !!latest &&
    sameValues(latest.values, day) &&
    verified(trace)
  );
}

export function useDailyTrace(period?: string) {
  const { station, role, actorId } = useStation();
  const result = useResource<DailyTrace | null>(
    role,
    period ? stationPath(station.id, `metering/daily/${period}/trace`) : null,
    actorId,
  );
  // 仅旧路由确实不存在时保留原操作，读取失败不代表从未填报。
  const legacy = result.errorStatus === 404 && result.error === "资源不存在";
  const valid = period && original(result.data, station.id, period);
  return {
    legacy,
    trace: valid ? result.data : undefined,
    reload: result.reload,
    error: result.data !== undefined && !valid ? "原日留痕的电站、日期或版本信息不符，请刷新核对。" : result.error,
  };
}

function dayPath(stationId: string, period: string) {
  return stationPath(stationId, `metering/daily?startDate=${period}&endDate=${period}`);
}

function dayMatches(data: DailyResult | null, stationId: string, period: string): data is DailyResult {
  return (
    data?.stationId === stationId &&
    data.startDate === period &&
    data.endDate === period &&
    isSnapshot(data.snapshot) &&
    Array.isArray(data.days) &&
    (data.days.length === 0 || (data.days.length === 1 && data.days[0]?.date === period && validDay(data.days[0])))
  );
}

function validDay(day: Reading) {
  const generation =
    day.generationVersion === null
      ? day.generationKwh === null
      : Number.isSafeInteger(day.generationVersion) && day.generationVersion > 0 && Number.isFinite(day.generationKwh);
  if (
    !generation ||
    !dailyFields.every((key) => day[key] === null || Number.isFinite(day[key])) ||
    (day.limited !== null && typeof day.limited !== "boolean")
  )
    return false;
  return day.version === null
    ? day.generationVersion !== null && !hasValues(day)
    : Number.isSafeInteger(day.version) && day.version > 0 && hasValues(day);
}

export function useOriginalDay(period?: string) {
  const { station, role, actorId } = useStation();
  const result = useResource<DailyResult | null>(role, period ? dayPath(station.id, period) : null, actorId);
  const valid = period && result.data !== undefined && dayMatches(result.data, station.id, period);
  return {
    ready: !!valid,
    day: valid ? result.data?.days[0] : undefined,
    reload: result.reload,
    error: result.data !== undefined && !valid ? "无法核对原日两项来源，请刷新。" : result.error,
  };
}

function sameGeneration(a?: Reading, b?: Reading) {
  return (
    (a?.generationVersion ?? null) === (b?.generationVersion ?? null) &&
    (a?.generationKwh ?? null) === (b?.generationKwh ?? null)
  );
}

export function sameDay(a?: Reading, b?: Reading) {
  return (
    a === b || (!!a && !!b && a.date === b.date && a.version === b.version && sameGeneration(a, b) && sameValues(a, b))
  );
}

type Change = { action: "withdraw"; day: Reading } | { action: "reentry"; day?: Reading; values: Values };

export function confirmedChange(
  before: DailyTrace,
  change: Change,
  reason: string,
  receipt: Receipt | null,
  after: DailyTrace,
  day?: Reading,
) {
  const { action } = change;
  const last = after.events.at(-1);
  const version = before.latestVersion + Number(action === "reentry");
  if (
    !receipt ||
    receipt.stationId !== before.stationId ||
    receipt.period !== before.period ||
    receipt.source !== "independent" ||
    receipt.action !== action ||
    receipt.version !== version ||
    receipt.reason !== reason ||
    !manual(receipt) ||
    after.stationId !== before.stationId ||
    after.period !== before.period ||
    (day && (day.date !== before.period || !validDay(day))) ||
    after.latestVersion !== version ||
    after.events.length !== before.events.length + 1 ||
    !verified(after) ||
    !last ||
    last.action !== action ||
    !sameEntry(receipt, last) ||
    !sameGeneration(change.day, day) ||
    !before.versions.every(
      (row, i) => sameEntry(row, after.versions[i]) && sameValues(row.values, after.versions[i].values),
    ) ||
    !before.events.every((event, i) => sameEntry(event, after.events[i]) && event.action === after.events[i].action)
  )
    return false;
  if (action === "withdraw") {
    return (
      after.reentryOf === version &&
      after.activeVersion === null &&
      after.withdrawalCandidate === false &&
      (change.day.generationVersion === null ? day === undefined : day?.version === null && !hasValues(day))
    );
  }
  return (
    receipt.reentryOf === before.reentryOf &&
    last.reentryOf === receipt.reentryOf &&
    after.firstVersion === version &&
    after.activeVersion === version &&
    after.withdrawalCandidate === true &&
    day?.version === version &&
    !!last.after &&
    sameValues(last.after, change.values) &&
    sameValues(day, change.values)
  );
}

export type DailyListCheck = {
  limit: Filters["limit"];
  read: (signal: AbortSignal) => Promise<DailyResult>;
  apply: (result: DailyResult, period: string) => void;
};

export async function saveDailyChange(
  scope: { station: { id: string }; role: Role; actorId?: string },
  trace: DailyTrace,
  change: Change,
  reason: string,
  confirmed: boolean,
  signal: AbortSignal,
  list?: DailyListCheck,
) {
  const { role, actorId } = scope;
  const { stationId, period, source, latestVersion: version } = trace;
  const why = trimFormText(reason);
  const valid =
    change.action === "withdraw"
      ? canWithdraw(trace, change.day)
      : fillMode(trace) === "reentry" &&
        hasValues(change.values) &&
        (!change.day || (change.day.date === period && change.day.version === null));
  if (
    !confirmed ||
    !why ||
    Array.from(why).length > 1000 ||
    !valid ||
    scope.station.id !== stationId ||
    role !== "operator"
  )
    throw new ApiError("请重新核对原日独立日报和版本。", 409);
  requireCurrentActor({ stationId, role, actorId }, signal);
  const path = stationPath(stationId, `metering/daily/${period}`);
  const fields =
    change.action === "withdraw"
      ? { firstVersion: trace.firstVersion }
      : { ...change.values, reentryOf: trace.reentryOf };
  const uncertain = new ApiError("未能核对办理结果，请刷新并按原日期查阅留痕，勿重复提交。", 409);
  try {
    const receipt = await jsonRequest<Receipt | null>(role, `${path}/${change.action}`, signal, {
      method: "POST",
      body: { stationId, period, source, version, confirmed, reason: why, ...fields },
    });
    const [after, result] = await Promise.all([
      jsonRequest<DailyTrace>(role, `${path}/trace`, signal),
      list?.limit === "all" ? list.read(signal) : jsonRequest<DailyResult>(role, dayPath(stationId, period), signal),
    ]);
    if (!original(after, stationId, period) || (list?.limit !== "all" && !dayMatches(result, stationId, period)))
      throw uncertain;
    const day = result.days.find((row) => row.date === period);
    if (!confirmedChange(trace, change, why, receipt, after, day)) throw uncertain;
    if (!list || list.limit === "all") return result;
    // 限电条件可能隐藏该日，先核实无筛选的两项来源，再核对实际列表。
    const filtered = await list.read(signal);
    const expected = day && String(day.limited) === list.limit ? day : undefined;
    if (
      !sameDay(
        expected,
        filtered.days.find((row) => row.date === period),
      )
    )
      throw uncertain;
    return filtered;
  } catch (error) {
    if (error instanceof ApiError && error.status === 409) throw error;
    throw uncertain;
  }
}
