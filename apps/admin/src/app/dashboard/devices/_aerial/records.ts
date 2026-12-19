import { calendarDay, type TaskOrder, taskSnapshot, validOrder } from "./order";

export const kinds = { nest: "机巢", drone: "无人机", task: "任务" };
export const collections = { nest: "nests", drone: "drones", task: "tasks" } as const;
export const actions = {
  register: "登记",
  bind: "改关联",
  telemetry: "遥测回执",
  receipt: "进度回执",
  review: "复核说明",
};
export const states = {
  unknown: "待回执",
  online: "在线",
  lowBattery: "在线 · 低电",
  offline: "离线",
  registered: "已登记",
  inProgress: "进行中",
  completed: "已完成",
  failed: "失败",
};

export type Kind = keyof typeof kinds;
export type Common = {
  stationId: string;
  simulation: true;
  id: string;
  code: string;
  name: string;
  version: number;
  sequence: number;
  action: keyof typeof actions;
  at: string;
  role: "operator" | "reviewer";
  actorId: string | null;
  messageId: string | null;
};

type AlarmType = "lowBattery" | "offline";
export type Equipment = Common & {
  kind: "nest" | "drone";
  nestId: string | null;
  status: "unknown" | "online" | AlarmType;
  online: boolean | null;
  battery: number | null;
  signal: number | null;
  activeAlerts: AlarmType[];
};
export type Task = Common &
  Partial<TaskOrder> & {
    kind: "task";
    nestId: string;
    droneId: string;
    status: "registered" | "inProgress" | "completed" | "failed";
    progress: number;
    note: string | null;
    reviewNote: string | null;
  };
export type Item = Equipment | Task;
type Alarm = {
  id: string;
  stationId: string;
  simulation: true;
  kind: Equipment["kind"];
  targetId: string;
  type: AlarmType;
  status: "active" | "recovered";
  openedVersion: number;
  openedAt: string;
  recoveredVersion: number | null;
  recoveredAt: string | null;
};
export type Overview = {
  stationId: string;
  simulation: true;
  lowBatteryThreshold: number;
  nests: Equipment[];
  drones: Equipment[];
  tasks: Task[];
  alerts: Alarm[];
};

export function ended(task: Task) {
  return task.status === "failed" || task.status === "completed";
}

export type PlannedTask = Task & TaskOrder;
export function planned(row: Task): row is PlannedTask {
  return row.planId !== undefined;
}

export function nextDevice(task: Task) {
  if (planned(task) && !ended(task)) return task.devices[task.visitedDeviceIds.length];
}

function validTaskOrder(row: Task) {
  if (!planned(row))
    return ![
      "planId",
      "planVersion",
      "plannedDate",
      "templateId",
      "templateVersion",
      "templateName",
      "devices",
      "deviceIds",
      "visitedDeviceIds",
      "arrivedDeviceId",
    ].some((k) => k in row);
  if (
    !validId(row.planId) ||
    !number(row.planVersion, 1) ||
    !calendarDay(row.plannedDate) ||
    !validId(row.templateId) ||
    !number(row.templateVersion, 1) ||
    !named(row.templateName, 60) ||
    !validOrder(row, row.stationId) ||
    !Array.isArray(row.visitedDeviceIds)
  )
    return false;
  const count = row.visitedDeviceIds.length;
  const size = row.deviceIds.length;
  if (
    count > size ||
    row.sequence !== count + (ended(row) ? 1 : 0) ||
    row.visitedDeviceIds.some((id, index) => id !== row.deviceIds[index])
  )
    return false;
  const progress = Math.floor((99 * count) / size);
  if (row.status === "inProgress")
    return count > 0 && row.arrivedDeviceId === row.deviceIds[count - 1] && row.progress === progress;
  return row.arrivedDeviceId === null && (row.status === "completed" ? count === size : row.progress >= progress);
}

export function findItem(data: Overview, kind: Kind, id: string) {
  return data[collections[kind]].find((row) => row.id === id);
}

export function validId(id: unknown): id is string {
  return typeof id === "string" && /^[a-f0-9]{32}$/.test(id);
}
export const identifier = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const number = (n: number, minimum: number, maximum = 2147483647) =>
  Number.isSafeInteger(n) && n >= minimum && n <= maximum;
const named = (s: string | null, length: number) => typeof s === "string" && !!s.trim() && [...s].length <= length;
export const timestamp = (s: string | null) =>
  typeof s === "string" && s.endsWith("+08:00") && Number.isFinite(Date.parse(s));

export function validItem(row: Item | null | undefined, stationId: string, kind: Kind) {
  if (
    row?.simulation !== true ||
    row.stationId !== stationId ||
    row.kind !== kind ||
    !validId(row.id) ||
    !named(row.code, 32) ||
    !identifier.test(row.code) ||
    row.code !== row.code.toUpperCase() ||
    !named(row.name, 60) ||
    !number(row.version, 1) ||
    !number(row.sequence, 0, row.version - 1) ||
    !timestamp(row.at) ||
    row.role !== (row.action === "review" ? "reviewer" : "operator") ||
    (row.actorId !== null && !validId(row.actorId)) ||
    (row.version === 1) !== (row.action === "register") ||
    (kind === "nest" ? row.nestId !== null : !validId(row.nestId))
  )
    return false;
  const message = row.action === "receipt" || row.action === "telemetry";
  if (
    message
      ? !row.sequence || !named(row.messageId, 64) || !identifier.test(row.messageId ?? "")
      : row.messageId !== null
  )
    return false;
  if (row.kind === "task") {
    if (
      !validId(row.droneId) ||
      !validTaskOrder(row) ||
      !number(row.progress, 0, 100) ||
      row.version !== row.sequence + (row.action === "review" ? 2 : 1)
    )
      return false;
    if (row.action === "register")
      return row.status === "registered" && row.progress === 0 && row.note === null && row.reviewNote === null;
    return (
      row.sequence > 0 &&
      named(row.note, 200) &&
      (row.status === "inProgress" || ended(row)) &&
      (row.status === "completed") === (row.progress === 100) &&
      (row.action === "review"
        ? ended(row) && named(row.reviewNote, 200)
        : row.action === "receipt" && row.reviewNote === null)
    );
  }
  if (
    !Array.isArray(row.activeAlerts) ||
    row.activeAlerts.some((type) => type !== "offline" && type !== "lowBattery") ||
    !(row.action === "register" || row.action === "telemetry" || (kind === "drone" && row.action === "bind"))
  )
    return false;
  if (!row.sequence)
    return (
      row.online === null &&
      row.battery === null &&
      row.signal === null &&
      row.status === "unknown" &&
      !row.activeAlerts.length
    );
  if (row.online === false)
    return (
      row.status === "offline" &&
      row.battery === null &&
      row.signal === null &&
      (row.activeAlerts.join() === "offline" || row.activeAlerts.join() === "lowBattery,offline")
    );
  if (
    row.online !== true ||
    row.battery === null ||
    row.signal === null ||
    !number(row.battery, 0, 100) ||
    !number(row.signal, 0, 100)
  )
    return false;
  return row.battery <= 20
    ? row.status === "lowBattery" && row.activeAlerts.join() === "lowBattery"
    : row.status === "online" && !row.activeAlerts.length;
}

export function validOverview(data: Overview, stationId: string) {
  if (
    !data ||
    data.stationId !== stationId ||
    data.simulation !== true ||
    data.lowBatteryThreshold !== 20 ||
    !Array.isArray(data.alerts)
  )
    return false;
  const records = new Map<string, Item>();
  const dates = new Set<string>();
  for (const kind of ["nest", "drone", "task"] as const) {
    const rows = data[collections[kind]];
    const codes = new Set<string>();
    if (!Array.isArray(rows)) return false;
    for (const row of rows) {
      if (!validItem(row, stationId, kind) || records.has(row.id) || codes.has(row.code)) return false;
      if (row.nestId && records.get(row.nestId)?.kind !== "nest") return false;
      if (row.kind === "task") {
        if (planned(row)) {
          const key = `${row.planId}:${row.plannedDate}`;
          if (dates.has(key)) return false;
          dates.add(key);
        }
        const drone = records.get(row.droneId);
        // 任务结束后允许无人机改巢，历史任务仍显示登记时的关联。
        if (drone?.kind !== "drone" || (!ended(row) && drone.nestId !== row.nestId)) return false;
      }
      records.set(row.id, row);
      codes.add(row.code);
    }
  }
  const active = new Set(
    [...data.nests, ...data.drones].flatMap((row) => row.activeAlerts.map((type) => `${row.id}:${type}`)),
  );
  const ids = new Set<string>();
  for (const alarm of data.alerts) {
    if (!alarm) return false;
    const row = records.get(alarm.targetId);
    if (
      !row ||
      row.kind === "task" ||
      row.kind !== alarm.kind ||
      alarm.stationId !== stationId ||
      alarm.simulation !== true ||
      (alarm.type !== "offline" && alarm.type !== "lowBattery") ||
      !number(alarm.openedVersion, 2, row.version) ||
      !timestamp(alarm.openedAt) ||
      alarm.id !== `${row.id}:${alarm.type}:${alarm.openedVersion}` ||
      ids.has(alarm.id)
    )
      return false;
    ids.add(alarm.id);
    if (alarm.status === "active") {
      if (alarm.recoveredAt !== null || alarm.recoveredVersion !== null || !active.delete(`${row.id}:${alarm.type}`))
        return false;
    } else if (
      alarm.status !== "recovered" ||
      !timestamp(alarm.recoveredAt) ||
      alarm.recoveredVersion === null ||
      !number(alarm.recoveredVersion, alarm.openedVersion + 1, row.version)
    )
      return false;
  }
  return !active.size;
}

export function matches(row: Record<string, unknown>, expected: Record<string, unknown>): boolean {
  return Object.entries(expected).every(([key, value]) => {
    const actual = row[key];
    if (!Array.isArray(value)) return actual === value;
    return (
      Array.isArray(actual) &&
      value.length === actual.length &&
      value.every((entry, i) =>
        typeof entry === "object" && entry ? !!actual[i] && matches(actual[i], entry) : actual[i] === entry,
      )
    );
  });
}

export function validHistory(rows: Item[], current: Item, data: Overview) {
  return (
    Array.isArray(rows) &&
    rows.length === current.version &&
    rows.every((row, index) => {
      const previous = rows[index - 1];
      if (
        !validItem(row, data.stationId, current.kind) ||
        row.version !== index + 1 ||
        row.id !== current.id ||
        row.code !== current.code ||
        row.name !== current.name ||
        (row.nestId && !findItem(data, "nest", row.nestId))
      )
        return false;
      if (
        row.kind === "task" &&
        (current.kind !== "task" ||
          row.droneId !== current.droneId ||
          row.nestId !== current.nestId ||
          planned(row) !== planned(current) ||
          (planned(current) && !matches(row, taskSnapshot(current))))
      )
        return false;
      if (!previous) return true;
      if (row.kind === "task" && previous.kind === "task") {
        if (row.action === "review") {
          if (
            !ended(previous) ||
            previous.reviewNote !== null ||
            row.status !== previous.status ||
            row.progress !== previous.progress ||
            row.note !== previous.note
          )
            return false;
        } else if (
          ended(previous) ||
          row.progress < previous.progress ||
          (row.status === previous.status && row.progress === previous.progress) ||
          (row.status === "completed" && previous.status !== "inProgress")
        )
          return false;
      }
      if (
        row.action === "bind" &&
        previous.kind !== "task" &&
        !matches(row, {
          online: previous.online,
          battery: previous.battery,
          signal: previous.signal,
          activeAlerts: previous.activeAlerts,
        })
      )
        return false;
      return (
        row.sequence === previous.sequence + (row.messageId ? 1 : 0) &&
        (row.action === "bind") === (row.nestId !== previous.nestId)
      );
    }) &&
    matches(rows[rows.length - 1], current)
  );
}
