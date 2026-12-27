import type { Day } from "@/lib/power";

type Stamp = { at: string; actorId: string | null; role: "operator"; version: number };
type Entry = Stamp & { stationId: string; id: string };
export const categories = {
  energy: "电量",
  station: "站点档案",
  device: "设备分类绑定",
  defect: "缺陷单",
  inspection: "巡检工单",
} as const;
export type Kind = keyof typeof categories;
export type Candidate = { kind: Exclude<Kind, "energy">; recordId: string; recordVersion: number; value: string };
type Identity = { source: string; messageNo: string; correctsId: string | null };
export type EnergySample = Identity & {
  kind?: "energy";
  occurredAt?: string;
  date: string;
  dailyVersion: number;
  deviceId: string;
  defectId: string | null;
  taskId: string | null;
  kwh: number;
};
export type BusinessSample = Identity & Candidate & { occurredAt: string };
export type Sample = EnergySample | BusinessSample;
type Recorded = Identity &
  Entry & {
    status: "accepted" | "rejected";
    reason: string | null;
    occurredAt?: string | null;
    receivedAt?: string;
    sequence?: number | null;
    delaySeconds?: number | null;
    delayed?: boolean | null;
  };
export type Message = Recorded &
  (
    | (Omit<EnergySample, "kwh" | "occurredAt"> & { dailyKwh: number; kwh: number | null })
    | (Omit<Candidate, "value"> & { expectedValue: string; value: string | null })
  );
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
  kind: "message" | "publication" | "delay";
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
  serverTime?: string;
  delayThresholdSeconds?: number;
  candidates?: Candidate[];
  withdrawnTaskRefs?: { energy: string[]; inspection: Omit<Candidate, "kind">[] };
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
export function validTime(at: unknown): at is string {
  return (
    typeof at === "string" &&
    at.length === 25 &&
    validDay(at.slice(0, 10)) &&
    /T([01]\d|2[0-3]):[0-5]\d:[0-5]\d\+08:00$/.test(at)
  );
}
const stamped = (r: Stamp | null) =>
  r?.role === "operator" &&
  (r.actorId === null || (typeof r.actorId === "string" && /^[0-9a-f]{32}$/.test(r.actorId))) &&
  validTime(r.at);
const entry = (r: Entry, sid: string, prefix: string) =>
  r.stationId === sid &&
  typeof r.id === "string" &&
  r.id.startsWith(prefix) &&
  /^[msp]-[0-9a-f]{32}$/.test(r.id) &&
  stamped(r);

export function findCandidate(data: Overview, kind: Kind, recordId: string) {
  return data.candidates?.find((c) => c.kind === kind && c.recordId === recordId);
}

const recordIdValid = (id: string) => text(id) && /^[a-zA-Z0-9_-]{1,80}$/.test(id);

function validOriginal(data: Overview, kind: Kind, id: string, value: string) {
  if (!recordIdValid(id) || !text(value)) return false;
  switch (kind) {
    case "station":
      return id === data.stationId && ["active", "inactive"].includes(value);
    case "device":
      return (
        data.devices.some((d) => d.id === id) &&
        value.startsWith(`${data.stationId}-MC-`) &&
        /^[\w-]{1,80}$/.test(value)
      );
    case "defect":
      return data.defects.some((d) => d.id === id) && ["reported", "submitted", "returned", "archived"].includes(value);
    case "inspection":
      return data.tasks.some((t) => t.id === id) && ["assigned", "submitted", "returned", "archived"].includes(value);
    default:
      return false;
  }
}

// 只核对本站总览已有的引用。电量没有工单版本，巡检必须逐版匹配原值。
function validWithdrawnTaskRefs(data: Overview) {
  const refs = data.withdrawnTaskRefs;
  if (refs === undefined) return true;
  if (!refs || !Array.isArray(refs.energy) || !Array.isArray(refs.inspection) || Object.keys(refs).length !== 2)
    return false;
  const active = new Set(data.tasks.map((t) => t.id));
  const retained = (id: string) => recordIdValid(id) && !active.has(id);
  return (
    unique(refs.energy) &&
    refs.energy.every((id) => retained(id) && data.messages.some((m) => m.kind === "energy" && m.taskId === id)) &&
    refs.inspection.every(
      (r) =>
        r &&
        Object.keys(r).length === 3 &&
        retained(r.recordId) &&
        positive(r.recordVersion) &&
        r.value === "assigned" &&
        data.messages.some(
          (m) => m.kind === "inspection" && m.recordId === r.recordId && m.recordVersion === r.recordVersion,
        ),
    ) &&
    unique(refs.inspection.map((r) => `${r.recordId}:${r.recordVersion}`))
  );
}

export function referencesWithdrawnTask(data: Overview, m: Message) {
  const refs = data.withdrawnTaskRefs;
  if (!refs || m.stationId !== data.stationId) return false;
  if ("recordId" in m)
    return (
      m.kind === "inspection" &&
      refs.inspection.some(
        (r) => r.recordId === m.recordId && r.recordVersion === m.recordVersion && r.value === m.expectedValue,
      )
    );
  return m.taskId !== null && refs.energy.includes(m.taskId);
}

export function sameLinks(m: Message, other: Message | Sample) {
  if (
    m.source !== other.source ||
    (m.kind ?? "energy") !== (other.kind ?? "energy") ||
    !!m.occurredAt !== !!other.occurredAt
  )
    return false;
  if ("recordId" in m) return "recordId" in other && m.recordId === other.recordId;
  return (
    "deviceId" in other &&
    m.date === other.date &&
    m.deviceId === other.deviceId &&
    m.defectId === other.defectId &&
    m.taskId === other.taskId
  );
}

function validTiming(data: Overview, m: Message) {
  // 旧版写回执不带时间扩展，新版总览用 null 明确标记同一笔旧电量。
  if (m.kind === undefined)
    return (
      m.occurredAt === undefined &&
      m.receivedAt === undefined &&
      m.sequence === undefined &&
      m.delaySeconds === undefined &&
      m.delayed === undefined
    );
  if (m.receivedAt !== m.at || data.delayThresholdSeconds === undefined) return false;
  if (m.occurredAt === null)
    return m.kind === "energy" && m.delaySeconds === null && m.sequence === null && m.delayed === null;
  if (!validTime(m.occurredAt) || m.occurredAt > m.at || !positive(m.sequence ?? 0)) return false;
  const elapsed = (Date.parse(m.at) - Date.parse(m.occurredAt)) / 1000;
  const delayed = elapsed > data.delayThresholdSeconds;
  return m.delaySeconds === elapsed && m.delayed === delayed;
}

export function validMessage(data: Overview, m: Message) {
  if (
    !entry(m, data.stationId, "m-") ||
    m.version !== 1 ||
    !data.sources.includes(m.source) ||
    !validNumber(m.messageNo) ||
    !validTiming(data, m)
  )
    return false;
  const rejected = m.status === "rejected";
  if (rejected ? !text(m.reason) || m.correctsId !== null : m.status !== "accepted" || m.reason !== null) return false;
  // 写回执也走此校验。历史依据只供原消息及其同号回执使用，不供新消息引用。
  const retained =
    referencesWithdrawnTask(data, m) &&
    data.messages.some(
      (old) =>
        old.id === m.id &&
        old.messageNo === m.messageNo &&
        sameLinks(old, m) &&
        (!("recordId" in m) || ("recordId" in old && old.recordVersion === m.recordVersion)),
    );
  if ("recordId" in m) {
    if (
      "kwh" in m ||
      "deviceId" in m ||
      "dailyKwh" in m ||
      !positive(m.recordVersion) ||
      m.value !== (rejected ? null : m.expectedValue)
    )
      return false;
    if (!retained) {
      const current = findCandidate(data, m.kind, m.recordId);
      if (
        !current ||
        !validOriginal(data, m.kind, m.recordId, m.expectedValue) ||
        m.recordVersion > current.recordVersion ||
        (m.recordVersion === current.recordVersion && m.expectedValue !== current.value)
      )
        return false;
    }
  } else {
    if ((m.kind !== undefined && m.kind !== "energy") || "value" in m || "expectedValue" in m) return false;
    const day = data.days.find((d) => d.date === m.date);
    if (
      !day ||
      !positive(m.dailyVersion) ||
      m.dailyVersion > day.version ||
      !validReading(m.dailyKwh) ||
      (m.dailyVersion === day.version && m.dailyKwh !== day.kwh) ||
      (rejected ? m.kwh !== null : !validReading(m.kwh))
    )
      return false;
    if (
      !data.devices.some((d) => d.id === m.deviceId) ||
      (m.defectId !== null && !data.defects.some((d) => d.id === m.defectId && d.deviceId === m.deviceId)) ||
      (m.taskId !== null && !retained && !data.tasks.some((t) => t.id === m.taskId))
    )
      return false;
  }
  if (m.correctsId === null) return true;
  const old = data.messages.find((row) => row.id === m.correctsId);
  return (
    old?.status === "rejected" &&
    old.at <= m.at &&
    sameLinks(old, m) &&
    (!old.sequence || (m.sequence ?? 0) > old.sequence)
  );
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
  const expected = new Map<
    string,
    { kind: Alert["kind"]; at: string; reason: string | null; recovery?: Message | Publication }
  >();
  const fixes = new Map(data.messages.map((m) => [m.correctsId, m]));
  for (const m of data.messages) {
    if (m.status === "rejected")
      expected.set(m.id, { kind: "message", at: m.at, reason: m.reason, recovery: fixes.get(m.id) });
  }
  for (const p of data.publications) {
    const first = p.history[0];
    if (first.status === "failed")
      expected.set(p.id, {
        kind: "publication",
        at: first.at,
        reason: first.reason,
        recovery: p.status === "delivered" ? p : undefined,
      });
  }

  // 同秒也按接收序号判定，只有后续首条同来源、同类别的及时接收能恢复延迟。
  const ordered = data.messages.filter((m) => m.sequence != null).sort((a, b) => (b.sequence ?? 0) - (a.sequence ?? 0));
  const timely = new Map<string, Message>();
  for (const [i, m] of ordered.entries()) {
    if (m.sequence !== ordered.length - i || (i > 0 && m.at > ordered[i - 1].at)) return false;
    if (m.status !== "accepted") continue;
    const stream = `${m.source}:${m.kind}`;
    if (!m.delayed) timely.set(stream, m);
    else expected.set(m.id, { kind: "delay", at: m.at, reason: null, recovery: timely.get(stream) });
  }
  if (
    data.alerts.length !== expected.size ||
    !data.alerts.every(Boolean) ||
    !unique(data.alerts.map((a) => a.subjectId))
  )
    return false;
  return data.alerts.every((a) => {
    const row = expected.get(a.subjectId);
    return (
      row &&
      a.stationId === data.stationId &&
      a.kind === row.kind &&
      a.at === row.at &&
      text(a.reason) &&
      (row.reason === null || a.reason === row.reason) &&
      a.status === (row.recovery ? "recovered" : "open") &&
      a.recoveryId === (row.recovery?.id ?? null) &&
      a.recoveredAt === (row.recovery?.at ?? null)
    );
  });
}

// 总览是一次站内读取。候选、当前状态、历史、入箱和告警必须能相互核对。
export function validOverview(value: unknown, sid: string, extended?: boolean): value is Overview {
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
  if (
    extended ||
    data.candidates !== undefined ||
    data.withdrawnTaskRefs !== undefined ||
    data.serverTime !== undefined ||
    data.delayThresholdSeconds !== undefined
  ) {
    if (
      !validTime(data.serverTime) ||
      !positive(data.delayThresholdSeconds ?? 0) ||
      !Array.isArray(data.candidates) ||
      !data.candidates.every(
        (c) =>
          c &&
          typeof c === "object" &&
          Object.keys(c).length === 4 &&
          positive(c.recordVersion) &&
          validOriginal(data, c.kind, c.recordId, c.value),
      ) ||
      !unique(data.candidates.map((c) => `${c.kind}:${c.recordId}`)) ||
      messages.some((m) => m.kind === undefined || m.at > String(data.serverTime)) ||
      !validWithdrawnTaskRefs(data)
    )
      return false;
  }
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
