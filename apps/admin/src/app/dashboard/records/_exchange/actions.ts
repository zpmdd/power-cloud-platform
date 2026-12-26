import { ApiError, jsonRequest, requireCurrentActor, stationPath } from "@/lib/api";
import type { Role } from "@/lib/power";

import {
  type BusinessSample,
  type EnergySample,
  findCandidate,
  type Kind,
  type Message,
  type Overview,
  type Publication,
  type Sample,
  type Subscription,
  sameAttempt,
  sameLinks,
  validMessage,
  validNumber,
  validPublication,
  validReading,
  validSubscription,
  validTime,
} from "./protocol";

export type Request =
  | { kind: "messages"; body: Sample }
  | { kind: "subscriptions"; body: { source: string; subscriber: string } }
  | { kind: "publications"; body: { messageId: string; subscriptionId: string; simulateFailure: boolean } }
  | { kind: "retry"; id: string; body: { version: number; simulateFailure: boolean } };

export type EnergyDraft = Omit<EnergySample, "kwh"> & { reading: string };
export type Draft = EnergyDraft | BusinessSample;

// 下拉选择和服务预填值不算输入。对照表单初始时间，刷新总览不能把旧的默认时间误判为编辑。
export function hasCaptureInput(draft: Draft, initialTime?: string) {
  return Boolean(
    draft.messageNo ||
      draft.correctsId !== null ||
      draft.occurredAt !== initialTime ||
      ("reading" in draft ? draft.reading : draft.value === "demo-mismatch"),
  );
}

export type Selection = { source: string; subscriber: string; messageId: string };
export function selectMessage(data: Overview, message?: Message): Selection {
  const source = message?.source ?? data.sources[0] ?? "";
  const subscription = data.subscriptions.find((s) => s.source === source);
  return { source, subscriber: subscription?.subscriber ?? data.subscribers[0] ?? "", messageId: message?.id ?? "" };
}

export function publicationFor(data: Overview, selection: Selection) {
  const { source, subscriber, messageId } = selection;
  const options = data.messages.filter((m) => m.status === "accepted" && m.source === source);
  const subscription = data.subscriptions.find((s) => s.source === source && s.subscriber === subscriber);
  const pair =
    subscription && options.some((m) => m.id === messageId) ? { messageId, subscriptionId: subscription.id } : null;
  const sent = pair
    ? data.publications.find((p) => p.messageId === messageId && p.subscriptionId === pair.subscriptionId)
    : undefined;
  return { options, subscription, pair, sent };
}

// 旧无时间电量重放和纠正均不得补类别、发生时间；其他消息保留原发生时间。
export function replaySample(m: Message): Sample | null {
  if (m.status !== "accepted") return null;
  const { source, messageNo, correctsId, occurredAt } = m;
  if ("recordId" in m) {
    const { kind, recordId, recordVersion, value } = m;
    return value !== null && occurredAt
      ? { kind, source, messageNo, recordId, recordVersion, value, occurredAt, correctsId }
      : null;
  }
  const { date, dailyVersion, deviceId, defectId, taskId, kwh } = m;
  if (kwh === null) return null;
  const body = { source, messageNo, date, dailyVersion, deviceId, defectId, taskId, correctsId, kwh };
  return occurredAt ? { ...body, kind: "energy", occurredAt } : body;
}

export function timePreset(data: Overview, late: boolean) {
  if (!data.serverTime || !data.delayThresholdSeconds) return "";
  if (!late) return data.serverTime;
  const when = Date.parse(data.serverTime) - (data.delayThresholdSeconds + 1) * 1000;
  const local = new Date(when + 8 * 3_600_000);
  if (!Number.isFinite(local.getTime())) return "";
  return `${local.toISOString().slice(0, 19)}+08:00`;
}

export function draftFor(data: Overview, old?: Message, kind: Kind = old?.kind ?? "energy"): Draft {
  const common = {
    source: old?.source ?? data.sources[0] ?? "",
    messageNo: "",
    correctsId: old?.status === "rejected" ? old.id : null,
  };
  if (kind !== "energy") {
    const id =
      old && "recordId" in old ? old.recordId : (data.candidates?.find((c) => c.kind === kind)?.recordId ?? "");
    const record = findCandidate(data, kind, id);
    return {
      ...common,
      kind,
      recordId: id,
      recordVersion: record?.recordVersion ?? 0,
      value: record?.value ?? "",
      occurredAt: timePreset(data, false),
    };
  }
  const original = old && "deviceId" in old ? old : undefined;
  const day = original ? data.days.find((d) => d.date === original.date) : data.days[0];
  const draft: EnergyDraft = {
    ...common,
    deviceId: original?.deviceId ?? data.devices[0]?.id ?? "",
    defectId: original?.defectId ?? null,
    taskId: original?.taskId ?? null,
    date: day?.date ?? "",
    dailyVersion: day?.version ?? 0,
    reading: original?.kwh?.toString() ?? "",
  };
  if (!data.serverTime || (original && !original.occurredAt)) return draft;
  return { ...draft, kind: "energy", occurredAt: timePreset(data, false) };
}

export function sampleFor(data: Overview, draft: Draft) {
  if ("recordId" in draft) return checkedSample(data, draft);
  const { reading, ...fields } = draft;
  if (!/^-?\d+(\.\d+)?$/.test(reading)) return { error: "请填写数字读数，或填入坏读数样例。" };
  const kwh = Number(reading);
  if (Number.isInteger(kwh) && /\.\d*[1-9]/.test(reading)) return { error: "读数小数位过多，请核对精度。" };
  return checkedSample(data, { ...fields, kwh });
}

function matchesSample(m: Message, b: Sample) {
  if (
    !sameLinks(m, b) ||
    m.messageNo !== b.messageNo ||
    m.correctsId !== b.correctsId ||
    (m.occurredAt ?? undefined) !== b.occurredAt
  )
    return false;
  if ("recordId" in m)
    return (
      "recordId" in b &&
      m.recordVersion === b.recordVersion &&
      (m.status === "accepted" ? m.value === b.value : b.value !== m.expectedValue)
    );
  return (
    "kwh" in b &&
    m.dailyVersion === b.dailyVersion &&
    (m.status === "accepted" ? m.kwh === b.kwh : !validReading(b.kwh))
  );
}

function energyIssue(data: Overview, b: EnergySample): string | undefined {
  if (!Number.isFinite(b.kwh)) return "读数超出可提交范围，请重新填写。";
  if (!data.devices.some((d) => d.id === b.deviceId)) return "请选择本站设备。";
  const day = data.days.find((d) => d.date === b.date);
  if (!day || day.version !== b.dailyVersion) return "日报已变更，请重新选择并核对版本。";
  if (b.defectId !== null && !data.defects.some((d) => d.deviceId === b.deviceId && d.id === b.defectId))
    return "缺陷与当前设备不符，请重新选择。";
  if (b.taskId !== null && !data.tasks.some((t) => t.id === b.taskId)) return "请核对本站巡检工单。";
  if (b.correctsId !== null && !validReading(b.kwh)) return "纠正读数须为 0 至 1000000000 的整数。";
  return undefined;
}

function checkedSample(data: Overview, b: Sample): { error: string } | { body: Sample } {
  if (!data.sources.includes(b.source)) return { error: "请选择本站来源。" };
  if (!validNumber(b.messageNo))
    return { error: "消息号须以字母或数字开头，限 1–40 位，可用英文字母、数字、短横线和下划线。" };
  if (b.kind !== undefined) {
    if (!data.serverTime || !validTime(b.occurredAt) || b.occurredAt > data.serverTime)
      return { error: "请选择不晚于总览服务时间的东八区整秒时间，或刷新后重新选择。" };
  } else if (b.occurredAt !== undefined || (data.serverTime && !b.correctsId)) return { error: "新消息需要发生时间。" };
  if ("recordId" in b) {
    const record = findCandidate(data, b.kind, b.recordId);
    if (!record || record.recordVersion !== b.recordVersion)
      return { error: "业务记录或版本已变更，请核对当前原值和版本。" };
    if (!b.value || (b.correctsId !== null && b.value !== record.value))
      return { error: "请使用当前业务版本的原值纠正。" };
  } else {
    const error = energyIssue(data, b);
    if (error) return { error };
  }
  const duplicate = data.messages.find((m) => m.source === b.source && m.messageNo === b.messageNo);
  if (b.correctsId !== null) {
    const old = data.messages.find((m) => m.id === b.correctsId);
    if (old?.status !== "rejected" || !sameLinks(old, b) || data.messages.some((m) => m.correctsId === old.id))
      return { error: "原拒收记录已恢复或关联不符，请取消纠正后核对。" };
    if (duplicate) return { error: "纠正须使用该来源下的新消息号。" };
  } else if (duplicate && !matchesSample(duplicate, b))
    return { error: "该来源的消息号已使用。换类别、时间或内容请用新号。" };
  return { body: b };
}

export function canRetry(p: Publication) {
  return p.status === "failed" && p.retriesLeft > 0;
}

export function allowed(data: Overview, request: Request) {
  const { messages, subscriptions, publications } = data;
  switch (request.kind) {
    case "messages": {
      const b = request.body;
      const old = messages.find((m) => m.source === b.source && m.messageNo === b.messageNo);
      return old ? matchesSample(old, b) : "body" in checkedSample(data, b);
    }
    case "subscriptions":
      return data.sources.includes(request.body.source) && data.subscribers.includes(request.body.subscriber);
    case "publications": {
      const m = messages.find((x) => x.id === request.body.messageId);
      const s = subscriptions.find((x) => x.id === request.body.subscriptionId);
      if (m?.status !== "accepted" || s?.source !== m.source) return false;
      const sent = publications.find((p) => p.messageId === m.id && p.subscriptionId === s.id);
      return !sent || (sent.history[0].status === "failed") === request.body.simulateFailure;
    }
    case "retry":
      return publications.some((p) => p.id === request.id && p.version === request.body.version && canRetry(p));
  }
}

export type Receipt = (Message | Subscription | Publication) & { replayed: boolean };

export function matchingReceipt(
  data: Overview,
  request: Request,
  value: unknown,
  actorId: string | null | undefined,
): value is Receipt {
  const row = value as Receipt | null;
  if (typeof row?.replayed !== "boolean" || (!row.replayed && actorId !== undefined && row.actorId !== actorId))
    return false;
  if (request.kind === "messages") {
    const b = request.body;
    if (!("messageNo" in row) || row.kind !== b.kind || !validMessage(data, row) || !matchesSample(row, b))
      return false;
    const old = data.messages.find(
      (m) => m.id === row.id || (m.source === row.source && m.messageNo === row.messageNo),
    );
    if (!old) {
      const seq = row.sequence;
      return !seq || !data.messages.some((m) => m.sequence && (m.sequence >= seq || m.at > row.at));
    }
    const sameSnapshot =
      "recordId" in old
        ? "recordId" in row && old.expectedValue === row.expectedValue
        : "dailyKwh" in row && old.dailyKwh === row.dailyKwh;
    return (
      row.replayed &&
      old.id === row.id &&
      old.at === row.at &&
      old.actorId === row.actorId &&
      old.status === row.status &&
      old.reason === row.reason &&
      sameSnapshot &&
      matchesSample(old, b) &&
      (old.sequence ?? null) === (row.sequence ?? null)
    );
  }
  if (request.kind === "subscriptions") {
    if (
      !("subscriber" in row) ||
      !validSubscription(data, row) ||
      row.source !== request.body.source ||
      row.subscriber !== request.body.subscriber
    )
      return false;
    const old = data.subscriptions.find(
      (s) => s.id === row.id || (s.source === row.source && s.subscriber === row.subscriber),
    );
    return (
      !old ||
      (row.replayed &&
        old.id === row.id &&
        old.source === row.source &&
        old.subscriber === row.subscriber &&
        old.at === row.at &&
        old.actorId === row.actorId)
    );
  }
  if (!("history" in row) || !validPublication(data, row)) return false;
  const status = request.body.simulateFailure ? "failed" : "delivered";
  const prev = data.publications.find(
    (p) => p.id === row.id || (p.messageId === row.messageId && p.subscriptionId === row.subscriptionId),
  );
  if (
    prev &&
    (prev.id !== row.id ||
      prev.messageId !== row.messageId ||
      prev.subscriptionId !== row.subscriptionId ||
      prev.version > row.version ||
      !prev.history.every((a, i) => sameAttempt(a, row.history[i])))
  )
    return false;
  if (request.kind === "retry")
    return (
      !!prev &&
      !row.replayed &&
      row.id === request.id &&
      row.version === request.body.version + 1 &&
      prev.version === request.body.version &&
      row.status === status
    );
  return (
    row.messageId === request.body.messageId &&
    row.subscriptionId === request.body.subscriptionId &&
    row.history[0].status === status &&
    (row.replayed || (!prev && row.version === 1))
  );
}

type Scope = { station: { id: string }; role: Role; actorId?: string; username?: string };
export async function submit(scope: Scope, data: Overview, request: Request, signal: AbortSignal) {
  const { role, station } = scope;
  if (role !== "operator" || station.id !== data.stationId || !data.simulation)
    throw new ApiError("仅本站运行员可操作演练。", 403);
  requireCurrentActor({ role, stationId: station.id, actorId: scope.actorId }, signal);
  if (!allowed(data, request)) throw new ApiError("当前记录或操作条件已变更，请刷新核对。", 409);
  const path = request.kind === "retry" ? `publications/${encodeURIComponent(request.id)}/retry` : request.kind;
  const response = await jsonRequest<unknown>(role, stationPath(station.id, `exchange/${path}`), signal, {
    method: "POST",
    body: request.body,
  });
  if (!matchingReceipt(data, request, response, scope.actorId ?? (scope.username ? undefined : null)))
    throw new ApiError("回执与本站请求不符，结果未确认。请刷新核对后再操作。", 409);
  return response;
}

export function receiptText(row: Receipt) {
  const prefix = row.replayed ? "已重放原请求，未新增记录。" : "";
  if ("subscriber" in row) return `${prefix}已订阅本地收件箱 · ${row.subscriber}`;
  if ("messageNo" in row) {
    if (row.status === "rejected")
      return `${prefix}${row.messageNo} 已拒收 · ${row.reason}。请在告警记录中核对恢复状态。`;
    const accepted = row.correctsId ? "已纠正，原拒收告警已恢复。" : "已接收，可选择订阅发布。";
    const timing = row.delayed ? `本次延迟 ${row.delaySeconds} 秒，请核对延迟告警。` : "";
    return `${prefix}${row.messageNo} ${accepted}${timing}`;
  }
  if (row.status === "delivered") return `${prefix}已送达本地收件箱 · V${row.version}`;
  return `${prefix + row.reason} · 剩余 ${row.retriesLeft} 次人工重试`;
}
