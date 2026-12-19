import { ApiError, jsonRequest, stationPath } from "@/lib/api";
import type { Role } from "@/lib/power";

import {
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
} from "./protocol";

export type Request =
  | { kind: "messages"; body: Sample }
  | { kind: "subscriptions"; body: { source: string; subscriber: string } }
  | { kind: "publications"; body: { messageId: string; subscriptionId: string; simulateFailure: boolean } }
  | { kind: "retry"; id: string; body: { version: number; simulateFailure: boolean } };

export type Draft = Omit<Sample, "kwh"> & { reading: string };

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

// 只重放有原读数的已接收样例，沿用接收当时的日报版本。
export function replaySample(m: Message): Sample | null {
  if (m.status !== "accepted" || m.kwh === null) return null;
  const { source, messageNo, date, dailyVersion, deviceId, defectId, taskId, correctsId, kwh } = m;
  return { source, messageNo, date, dailyVersion, deviceId, defectId, taskId, correctsId, kwh };
}

export function draftFor(data: Overview, old?: Message): Draft {
  const day = old ? data.days.find((d) => d.date === old.date) : data.days[0];
  return {
    source: old?.source ?? data.sources[0] ?? "",
    deviceId: old?.deviceId ?? data.devices[0]?.id ?? "",
    defectId: old?.defectId ?? null,
    taskId: old?.taskId ?? null,
    correctsId: old?.id ?? null,
    date: day?.date ?? "",
    dailyVersion: day?.version ?? 0,
    messageNo: "",
    reading: "",
  };
}

export function sampleFor(data: Overview, draft: Draft) {
  const { reading, ...fields } = draft;
  if (!/^-?\d+(\.\d+)?$/.test(reading)) return { error: "请填写数字读数，或填入坏读数样例。" };
  const kwh = Number(reading);
  if (Number.isInteger(kwh) && /\.\d*[1-9]/.test(reading)) return { error: "读数小数位过多，请核对精度。" };
  return checkedSample(data, { ...fields, kwh });
}

function checkedSample(data: Overview, sample: Sample): { error: string } | { body: Sample } {
  const { kwh, ...fields } = sample;
  if (!Number.isFinite(kwh)) return { error: "读数超出可提交范围，请重新填写。" };
  if (!data.sources.includes(fields.source) || !data.devices.some((d) => d.id === fields.deviceId))
    return { error: "请选择本站来源和设备。" };
  const day = data.days.find((d) => d.date === fields.date);
  if (!day || day.version !== fields.dailyVersion) return { error: "日报已变更，请重新选择并核对版本。" };
  if (fields.defectId !== null && !data.defects.some((d) => d.deviceId === fields.deviceId && d.id === fields.defectId))
    return { error: "缺陷与当前设备不符，请重新选择。" };
  if (fields.taskId !== null && !data.tasks.some((t) => t.id === fields.taskId))
    return { error: "请核对本站巡检工单。" };
  if (!validNumber(fields.messageNo))
    return { error: "消息号须以字母或数字开头，限 1–40 位，可用英文字母、数字、短横线和下划线。" };
  const duplicate = data.messages.find((m) => m.source === fields.source && m.messageNo === fields.messageNo);
  if (fields.correctsId !== null) {
    const old = data.messages.find((m) => m.id === fields.correctsId);
    if (old?.status !== "rejected" || !sameLinks(old, fields) || data.messages.some((m) => m.correctsId === old.id))
      return { error: "原拒收记录已恢复或关联不符，请取消纠正后核对。" };
    if (duplicate) return { error: "纠正须使用该来源下的新消息号。" };
    if (!validReading(kwh)) return { error: "纠正读数须为 0 至 1000000000 的整数。" };
  } else if (duplicate) {
    const changed = duplicate.status === "accepted" ? duplicate.kwh !== kwh : validReading(kwh);
    if (
      changed ||
      duplicate.correctsId ||
      duplicate.dailyVersion !== fields.dailyVersion ||
      !sameLinks(duplicate, fields)
    )
      return { error: "该来源的消息号已使用，变更内容请换号。纠正读数请从拒收回执进入。" };
  }
  return { body: sample };
}

export function canRetry(p: Publication) {
  return p.status === "failed" && p.retriesLeft > 0;
}

export function allowed(data: Overview, request: Request) {
  const { messages, subscriptions, publications } = data;
  switch (request.kind) {
    case "messages": {
      const { kwh, ...fields } = request.body;
      const old = messages.find((m) => m.source === fields.source && m.messageNo === fields.messageNo);
      if (old && old.status === "accepted")
        return (
          sameLinks(old, fields) &&
          old.kwh === kwh &&
          old.dailyVersion === fields.dailyVersion &&
          old.correctsId === fields.correctsId
        );
      return "body" in checkedSample(data, request.body);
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
    if (
      !("messageNo" in row) ||
      !validMessage(data, row) ||
      !sameLinks(row, b) ||
      row.messageNo !== b.messageNo ||
      row.dailyVersion !== b.dailyVersion ||
      row.correctsId !== b.correctsId
    )
      return false;
    if (validReading(b.kwh) ? row.status !== "accepted" || row.kwh !== b.kwh : row.status !== "rejected") return false;
    const old = data.messages.find(
      (m) => m.id === row.id || (m.source === row.source && m.messageNo === row.messageNo),
    );
    return (
      !old ||
      (row.replayed &&
        old.id === row.id &&
        old.at === row.at &&
        old.actorId === row.actorId &&
        old.dailyKwh === row.dailyKwh &&
        old.status === row.status &&
        old.kwh === row.kwh &&
        sameLinks(old, row) &&
        old.messageNo === row.messageNo &&
        old.dailyVersion === row.dailyVersion &&
        old.correctsId === row.correctsId)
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
    return prefix + row.messageNo + (row.correctsId ? " 已纠正，原告警已恢复。" : " 已接收，可选择订阅发布。");
  }
  if (row.status === "delivered") return `${prefix}已送达本地收件箱 · V${row.version}`;
  return `${prefix + row.reason} · 剩余 ${row.retriesLeft} 次人工重试`;
}
