import { useResource } from "@/hooks/use-resource";
import { ApiError, jsonRequest, requireCurrentActor, stationPath } from "@/lib/api";
import type { Role } from "@/lib/power";
import { trimFormText } from "@/lib/service-text";

import { useStation } from "../_components/scope";
import type { GenerationMonth } from "../daily/generation-dialog";
import type { Monthly } from "./metering";
import type { PlanKind } from "./plan-rows";

export type PlanEntry = {
  version: number;
  reason: string | null;
  role: Role | null;
  at: string | null;
};
type Withdrawal = PlanEntry & { action: "withdraw"; before: { kwh: number }; after: null };
type PlanEvent =
  | Withdrawal
  | (PlanEntry & { action: "reentry"; before: null; after: { kwh: number }; reentryOf: number });
type Key = { stationId: string; source: PlanKind; period: string };
export type PlanTrace = Key & {
  supportsWithdrawalAndReentry?: boolean;
  manualHistoryVerified?: boolean;
  withdrawalCandidate?: boolean;
  originalKwh?: number | null;
  lastWithdrawal?: Withdrawal | null;
  reentryOf?: number | null;
  latestVersion: number;
  activeVersion: number | null;
  activeKwh: number | null;
  firstVersion: number | null;
  firstKwh: number | null;
  versions: (PlanEntry & { values: { kwh: number } })[];
  events: PlanEvent[];
};

function pathFor({ stationId, source, period }: Key) {
  return stationPath(stationId, `${source === "generation" ? "generation" : "metering"}/plans/${period}`);
}

function validKwh(value: number) {
  return Number.isSafeInteger(value) && value >= 0 && value <= 1_000_000_000;
}

function matches(key: Key, trace: PlanTrace | null | undefined): trace is PlanTrace {
  return (
    trace?.stationId === key.stationId &&
    trace.source === key.source &&
    trace.period === key.period &&
    (trace.activeKwh === null
      ? trace.activeVersion === null
      : validKwh(trace.activeKwh) && trace.activeVersion !== null && trace.activeVersion === trace.latestVersion) &&
    Array.isArray(trace.versions) &&
    (trace.versions.at(-1)?.version ?? 0) === trace.latestVersion &&
    trace.versions.every(
      (entry: PlanTrace["versions"][number] | null, i) =>
        entry !== null &&
        Number.isSafeInteger(entry.version) &&
        entry.version > (trace.versions[i - 1]?.version ?? 0) &&
        entry.values &&
        validKwh(entry.values.kwh),
    ) &&
    Array.isArray(trace.events) &&
    trace.events.every((event: PlanEvent | null) =>
      event?.action === "withdraw"
        ? event.before && validKwh(event.before.kwh)
        : event?.action === "reentry" && event.reentryOf === event.version - 1,
    )
  );
}

export function usePlanTrace(stationId: string, source: PlanKind, period?: string) {
  const { role, actorId } = useStation();
  const key = { stationId, source, period: period ?? "" };
  const path = pathFor(key);
  const result = useResource<PlanTrace | null>(role, period ? `${path}/trace` : null, actorId);
  const legacy =
    result.errorStatus === 404 && result.error === (source === "generation" ? "发电记录路径不存在" : "资源不存在");
  const trace = matches(key, result.data) ? result.data : undefined;
  return {
    path,
    legacy,
    trace,
    reload: result.reload,
    error: result.data !== undefined && !trace ? "计划与原月留痕不符，请刷新后重新核对。" : result.error,
  };
}

function monthPath({ stationId, source, period }: Key) {
  return stationPath(stationId, `${source === "generation" ? "generation" : "metering"}?month=${period}`);
}

type Month = Monthly | GenerationMonth;
function currentMonth(key: Key, month: Month | null | undefined) {
  if (month?.stationId !== key.stationId || month.month !== key.period) return;
  if (key.source === "generation" && "planVersion" in month && (month.planKwh !== null || month.planVersion === 0))
    return { kwh: month.planKwh, version: month.planVersion === 0 ? null : month.planVersion };
  if (key.source === "export" && "exportPlanVersion" in month)
    return { kwh: month.metrics.export.planKwh, version: month.exportPlanVersion };
}

export function usePlanMonth(key: Key, read: boolean) {
  const { role, actorId } = useStation();
  const result = useResource<Month | null>(role, read ? monthPath(key) : null, actorId);
  const current = currentMonth(key, result.data);
  return {
    current,
    reload: result.reload,
    error: result.data !== undefined && !current ? "计划电站、种类或月份与当前选择不符。" : result.error,
  };
}

function sameEntry(a: PlanEntry, b: PlanEntry) {
  return a.version === b.version && a.at === b.at && a.role === b.role && a.reason === b.reason;
}

function sameEvent(a: PlanEvent, b: PlanEvent) {
  if (!sameEntry(a, b)) return false;
  return a.action === "withdraw"
    ? b.action === "withdraw" && a.before?.kwh === b.before?.kwh && a.after === null && b.after === null
    : b.action === "reentry" &&
        a.reentryOf === b.reentryOf &&
        a.before === null &&
        b.before === null &&
        a.after?.kwh === b.after?.kwh;
}

function manual(entry: PlanEntry) {
  return (
    entry.role === "operator" &&
    !!entry.reason &&
    !!trimFormText(entry.reason) &&
    !!entry.at &&
    Number.isFinite(Date.parse(entry.at))
  );
}

// 撤回附在原数值版上，只有下一次从空白重录才增加版号并开始新段。
export function planMode(trace: PlanTrace) {
  const {
    latestVersion: version,
    versions,
    events,
    firstVersion,
    firstKwh,
    activeVersion,
    activeKwh,
    lastWithdrawal,
    reentryOf,
  } = trace;
  if (
    version === 0 &&
    trace.originalKwh == null &&
    !versions.length &&
    !events.length &&
    activeVersion === null &&
    activeKwh === null &&
    firstVersion === null &&
    firstKwh === null &&
    lastWithdrawal == null &&
    reentryOf == null
  )
    return "initial";
  if (
    trace.supportsWithdrawalAndReentry !== true ||
    trace.manualHistoryVerified !== true ||
    version < 1 ||
    versions.length !== version ||
    trace.originalKwh !== versions[0].values.kwh ||
    versions.some((entry, i) => entry.version !== i + 1 || !manual(entry))
  )
    return;
  let start: number | null = 1;
  let previous: Withdrawal | null = null;
  for (const event of events) {
    const row = versions[event.version - 1];
    if (!row || !manual(event)) return;
    if (event.action === "withdraw") {
      if (start === null || event.version < start || event.before.kwh !== row.values.kwh || event.after !== null)
        return;
      previous = event;
      start = null;
    } else {
      if (
        start !== null ||
        event.reentryOf !== previous?.version ||
        event.version !== event.reentryOf + 1 ||
        !sameEntry(event, row) ||
        event.before !== null ||
        event.after?.kwh !== row.values.kwh
      )
        return;
      start = event.version;
    }
  }
  if (previous ? !lastWithdrawal || !sameEvent(previous, lastWithdrawal) : lastWithdrawal !== null) return;
  if (start !== firstVersion || firstKwh !== (start ? versions[start - 1].values.kwh : null)) return;
  if (start === null) {
    if (
      activeVersion === null &&
      activeKwh === null &&
      previous?.version === version &&
      reentryOf === version &&
      trace.withdrawalCandidate === false
    )
      return "reentry";
  } else if (
    trace.withdrawalCandidate === true &&
    reentryOf === null &&
    activeVersion === version &&
    activeKwh === versions[version - 1].values.kwh
  )
    return "withdraw";
}

type PlanChange = { action: "withdraw" } | { action: "reentry"; kwh: number };

export function confirmedPlanChange(
  before: PlanTrace,
  change: PlanChange,
  reason: string,
  receipt: (Key & PlanEvent) | null,
  after: PlanTrace,
) {
  const event = after.events.at(-1);
  const version = before.latestVersion + Number(change.action === "reentry");
  if (
    !receipt ||
    !matches(before, after) ||
    planMode(before) !== change.action ||
    !event ||
    receipt.stationId !== before.stationId ||
    receipt.period !== before.period ||
    receipt.source !== before.source ||
    receipt.action !== change.action ||
    receipt.reason !== reason ||
    receipt.version !== version ||
    !sameEvent(event, receipt) ||
    after.latestVersion !== version ||
    after.events.length !== before.events.length + 1 ||
    !before.events.every((item, i) => sameEvent(item, after.events[i])) ||
    !before.versions.every(
      (row, i) =>
        after.versions[i] && sameEntry(row, after.versions[i]) && row.values.kwh === after.versions[i].values.kwh,
    )
  )
    return false;
  return change.action === "withdraw"
    ? planMode(after) === "reentry"
    : planMode(after) === "withdraw" && after.firstVersion === version && after.activeKwh === change.kwh;
}

export type PlanCheck = (trace: PlanTrace, signal: AbortSignal) => Promise<() => void>;

export async function savePlanChange(
  scope: { role: Role; actorId?: string },
  trace: PlanTrace,
  change: PlanChange,
  reason: string,
  confirmed: boolean,
  signal: AbortSignal,
  check?: PlanCheck,
) {
  const { role, actorId } = scope;
  const { stationId, source, period, latestVersion: version } = trace;
  const why = trimFormText(reason);
  if (
    role !== "operator" ||
    !confirmed ||
    !why ||
    reason.length > 1000 ||
    planMode(trace) !== change.action ||
    (change.action === "reentry" && !validKwh(change.kwh))
  )
    throw new ApiError("请核对所选月份的原值、版本和办理依据。", 409);
  requireCurrentActor({ stationId, role, actorId }, signal);
  const path = pathFor(trace);
  const fields =
    change.action === "withdraw"
      ? { firstVersion: trace.firstVersion, activeKwh: trace.activeKwh }
      : { reentryOf: trace.reentryOf, kwh: change.kwh };
  const uncertain = new ApiError("未能核实办理结果，请刷新并查看原月历史，勿重复提交。", 409);
  try {
    const receipt = await jsonRequest<Key & PlanEvent>(role, `${path}/${change.action}`, signal, {
      method: "POST",
      body: { stationId, source, period, version, ...fields, reason: why, confirmed },
    });
    const [after, month] = await Promise.all([
      jsonRequest<PlanTrace>(role, `${path}/trace`, signal),
      jsonRequest<Month>(role, monthPath(trace), signal),
    ]);
    const current = currentMonth(trace, month);
    if (
      !confirmedPlanChange(trace, change, why, receipt, after) ||
      !current ||
      current.kwh !== after.activeKwh ||
      current.version !== after.activeVersion
    )
      throw uncertain;
    const apply = await check?.(after, signal);
    requireCurrentActor({ stationId, role, actorId }, signal);
    return apply;
  } catch (error) {
    if (error instanceof ApiError && error.status === 409) throw error;
    throw uncertain;
  }
}
