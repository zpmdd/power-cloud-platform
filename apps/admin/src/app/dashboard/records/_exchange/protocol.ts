import type { Day } from "@/lib/power";

type Stamp = { at: string; actorId: string | null; role: "operator"; version: number };
type Entry = Stamp & { stationId: string; id: string };
export type Sample = {
  source: string;
  messageNo: string;
  date: string;
  dailyVersion: number;
  deviceId: string;
  defectId: string | null;
  taskId: string | null;
  correctsId: string | null;
  kwh: number;
};
export type Message = Omit<Sample, "kwh"> &
  Entry & {
    kwh: number | null;
    dailyKwh: number;
    status: "accepted" | "rejected";
    reason: string | null;
  };
export type Subscription = Entry & { source: string; subscriber: string };
type Attempt = Stamp & { status: "failed" | "delivered"; reason: string | null };
export type Publication = Entry &
  Attempt & {
    messageId: string;
    subscriptionId: string;
    retriesLeft: number;
    history: Attempt[];
  };
export type Alert = {
  stationId: string;
  kind: "message" | "publication";
  subjectId: string;
  at: string;
  reason: string;
  status: "open" | "recovered";
  recoveredAt: string | null;
  recoveryId: string | null;
};
export type Overview = {
  stationId: string;
  simulation: true;
  maxRetries: number;
  sources: string[];
  subscribers: string[];
  devices: { id: string; name: string }[];
  days: Day[];
  defects: { id: string; deviceId: string | null }[];
  tasks: { id: string }[];
  messages: Message[];
  subscriptions: Subscription[];
  publications: Publication[];
  alerts: Alert[];
  inbox: Publication[];
};

const text = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;
const validDay = (day: string) =>
  typeof day === "string" &&
  /^[1-9]\d{3}-\d{2}-\d{2}$/.test(day) &&
  Number.isFinite(Date.parse(day)) &&
  new Date(day).toISOString().slice(0, 10) === day;
const positive = (n: number) => Number.isSafeInteger(n) && n > 0;
export const validNumber = (n: string) => typeof n === "string" && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,39}$/.test(n);
export const validReading = (n: number | null) => n !== null && Number.isSafeInteger(n) && n >= 0 && n <= 1_000_000_000;
const unique = (values: string[]) => values.every(text) && new Set(values).size === values.length;
const byId = (rows: { id: string }[]) => rows.every(Boolean) && unique(rows.map((row) => row.id));
const stamped = (r: Stamp | null) =>
  r?.role === "operator" &&
  (r.actorId === null || (typeof r.actorId === "string" && /^[0-9a-f]{32}$/.test(r.actorId))) &&
  typeof r.at === "string" &&
  validDay(r.at.slice(0, 10)) &&
  /T([01]\d|2[0-3]):[0-5]\d:[0-5]\d\+08:00$/.test(r.at) &&
  r.at.length === 25;
const entry = (r: Entry, sid: string, prefix: string) =>
  r.stationId === sid &&
  typeof r.id === "string" &&
  r.id.startsWith(prefix) &&
  /^[msp]-[0-9a-f]{32}$/.test(r.id) &&
  stamped(r);

export function sameLinks(m: Message, other: Omit<Sample, "kwh">) {
  return (
    m.source === other.source &&
    m.date === other.date &&
    m.deviceId === other.deviceId &&
    m.defectId === other.defectId &&
    m.taskId === other.taskId
  );
}

export function validMessage(data: Overview, m: Message) {
  if (
    !entry(m, data.stationId, "m-") ||
    m.version !== 1 ||
    !data.sources.includes(m.source) ||
    !validNumber(m.messageNo)
  )
    return false;
  const day = data.days.find((d) => d.date === m.date);
  if (
    !day ||
    !positive(m.dailyVersion) ||
    m.dailyVersion > day.version ||
    !validReading(m.dailyKwh) ||
    (m.dailyVersion === day.version && m.dailyKwh !== day.kwh)
  )
    return false;
  if (
    !data.devices.some((d) => d.id === m.deviceId) ||
    (m.defectId !== null && !data.defects.some((d) => d.id === m.defectId && d.deviceId === m.deviceId)) ||
    (m.taskId !== null && !data.tasks.some((t) => t.id === m.taskId))
  )
    return false;
  if (m.status === "rejected") return m.kwh === null && text(m.reason) && m.correctsId === null;
  if (m.status !== "accepted" || m.reason !== null || !validReading(m.kwh)) return false;
  if (m.correctsId === null) return true;
  const old = data.messages.find((row) => row.id === m.correctsId);
  return old?.status === "rejected" && old.at <= m.at && sameLinks(old, m);
}

export function validSubscription(data: Overview, s: Subscription) {
  return (
    entry(s, data.stationId, "s-") &&
    s.version === 1 &&
    data.sources.includes(s.source) &&
    data.subscribers.includes(s.subscriber)
  );
}
export function sameAttempt(a: Attempt, b: Attempt) {
  return (
    a.version === b.version &&
    a.status === b.status &&
    a.at === b.at &&
    a.reason === b.reason &&
    a.actorId === b.actorId &&
    a.role === b.role
  );
}
export function validPublication(data: Overview, p: Publication) {
  if (
    !entry(p, data.stationId, "p-") ||
    !positive(p.version) ||
    p.version > data.maxRetries + 1 ||
    !Array.isArray(p.history) ||
    p.history.length !== p.version
  )
    return false;
  const message = data.messages.find((m) => m.id === p.messageId);
  const sub = data.subscriptions.find((s) => s.id === p.subscriptionId);
  if (message?.status !== "accepted" || sub?.source !== message.source) return false;
  const valid = p.history.every(
    (a, i) =>
      stamped(a) &&
      a.version === i + 1 &&
      (i ? a.at >= p.history[i - 1].at : a.at >= message.at && a.at >= sub.at) &&
      (a.status === "failed"
        ? text(a.reason)
        : a.status === "delivered" && a.reason === null && a.version === p.version),
  );
  return (
    valid &&
    sameAttempt(p, p.history[p.version - 1]) &&
    p.retriesLeft === (p.status === "failed" ? data.maxRetries + 1 - p.version : 0)
  );
}

export function matchingInbox(data: Overview, value: unknown): value is Publication[] {
  if (!Array.isArray(value)) return false;
  const sent = data.publications.filter((p) => p.status === "delivered");
  return (
    value.length === sent.length &&
    byId(value) &&
    value.every((row: Publication) => {
      const p = sent.find((s) => s.id === row.id);
      return (
        p &&
        validPublication(data, row) &&
        p.messageId === row.messageId &&
        p.subscriptionId === row.subscriptionId &&
        p.version === row.version &&
        row.history.every((a, i) => sameAttempt(a, p.history[i]))
      );
    })
  );
}

function validAlerts(data: Overview) {
  const rejected = data.messages.filter((m) => m.status === "rejected");
  const failed = data.publications.filter((p) => p.history[0].status === "failed");
  if (
    data.alerts.length !== rejected.length + failed.length ||
    !data.alerts.every(Boolean) ||
    !unique(data.alerts.map((a) => a.subjectId))
  )
    return false;
  return data.alerts.every((a) => {
    if (a.stationId !== data.stationId || (a.kind !== "message" && a.kind !== "publication")) return false;
    const pub = failed.find((p) => p.id === a.subjectId);
    const start = a.kind === "message" ? rejected.find((m) => m.id === a.subjectId) : pub?.history[0];
    const recovery =
      data.messages.find((m) => m.correctsId === a.subjectId) ?? (pub?.status === "delivered" ? pub : null);
    return (
      !!start &&
      a.at === start.at &&
      a.reason === start.reason &&
      a.status === (recovery ? "recovered" : "open") &&
      a.recoveryId === (recovery?.id ?? null) &&
      a.recoveredAt === (recovery?.at ?? null)
    );
  });
}

// 总览是一次站内读取。候选、当前状态、历史、入箱和告警必须能相互核对。
export function validOverview(value: unknown, sid: string): value is Overview {
  const data = value as Overview | null;
  if (
    data?.stationId !== sid ||
    data.simulation !== true ||
    !Number.isSafeInteger(data.maxRetries) ||
    data.maxRetries < 0
  )
    return false;
  const { sources, subscribers, devices, days, defects, tasks, messages, subscriptions, publications, alerts } = data;
  if (
    ![sources, subscribers, devices, days, defects, tasks, messages, subscriptions, publications, alerts].every(
      Array.isArray,
    )
  )
    return false;
  if (
    !unique(sources) ||
    !unique(subscribers) ||
    ![devices, defects, tasks, messages, subscriptions, publications].every(byId) ||
    !devices.every((d) => text(d.name) && d.id.startsWith(`${sid}-`)) ||
    !defects.every((d) => d.deviceId === null || typeof d.deviceId === "string") ||
    ![devices, days, defects, tasks].every((rows) =>
      rows.every((row) => row && typeof row === "object" && (!("stationId" in row) || row.stationId === sid)),
    ) ||
    !unique(days.map((d) => d.date)) ||
    !days.every((d) => validDay(d.date) && positive(d.version) && validReading(d.kwh))
  )
    return false;
  return (
    messages.every((m) => validMessage(data, m)) &&
    unique(messages.map((m) => `${m.source}:${m.messageNo}`)) &&
    unique(messages.flatMap((m) => (m.correctsId ? [m.correctsId] : []))) &&
    subscriptions.every((s) => validSubscription(data, s)) &&
    unique(subscriptions.map((s) => `${s.source}:${s.subscriber}`)) &&
    publications.every((p) => validPublication(data, p)) &&
    unique(publications.map((p) => `${p.messageId}:${p.subscriptionId}`)) &&
    matchingInbox(data, data.inbox) &&
    validAlerts(data)
  );
}
