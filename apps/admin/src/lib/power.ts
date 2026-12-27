export const roles = {
  operator: { name: "运行员", description: "修订日报、生成任务和提交巡检结果" },
  reviewer: { name: "审核员", description: "退回补充或审核归档" },
  manager: { name: "管理者", description: "跨站查阅、下载附件和导出日报，只读" },
} as const;
export type Role = keyof typeof roles;

export type RegionNode = { id: string; name: string };
export type Station = {
  id: string;
  name: string;
  capacityMW: number;
  region?: { province: RegionNode; city: RegionNode };
};
export type Device = { id: string; name: string; type: string; status: "normal" | "warning" };
export type DeviceDetail = Device & { stationId: string; model: string; attachmentId: string };

export type Day = { date: string; kwh: number; version: number };
export type Energy = {
  stationId: string;
  month: string;
  snapshot?: string;
  hasPlan?: boolean;
  planKwh: number;
  actualKwh: number;
  days: Day[];
};
export type Revision = {
  beforeKwh: number;
  kwh: number;
  version: number;
  reason: string;
  role: Role;
  at: string;
};

export type Plan = { id: string; name: string };
export const statusNames = { assigned: "待填报", submitted: "待审核", returned: "已退回", archived: "已归档" };
export type TaskStatus = keyof typeof statusNames;
export type TaskAction = "submit" | "return" | "archive";
export type InspectionObject = { kind: "area"; name: string } | { kind: "device"; id: string; name: string };
export type InspectionItem = {
  inspectionObject?: InspectionObject;
  id: string;
  standardId: string;
  standardVersion: number;
  standardName: string;
  inspectionType?: string;
  deviceType?: string;
  inspectionAreas?: string[];
  target: string;
  name: string;
  project?: string;
  displayType?: "check" | "dropdown";
  photoMark?: boolean;
  standard: string;
  method: string;
  inputType: "text" | "number" | "choice" | "multiChoice";
  options: string[];
  example: string;
};
export type Answer = { itemId: string; value: string | string[] };
export type InspectionRecord = {
  start?: string;
  end?: string;
  photoItems?: (string | null)[];
  objectCompletion?: { itemId: string; completed: boolean }[];
};
export type PhotoRef = { id: string; name: string; mime: "image/png" | "image/jpeg"; size: number; sha256?: string };
export type InspectionPeriod = { plannedDate: string; plannedEndDate: string };
export type Task = {
  taskRevision?: string;
  plannedDate?: string;
  workYear?: string;
  occurrence?: number;
  planVersion?: number;
  workPlan?: string;
  cycle?: string;
  inspectionItems?: InspectionItem[];
  answers?: Answer[];
  photos?: PhotoRef[];
  id: string;
  stationId: string;
  planId: string;
  title: string;
  status: TaskStatus;
  result: string;
  version: number;
  historyIncomplete?: boolean;
  itemsIncomplete?: boolean;
  itemsUnverified?: boolean;
  history: ({
    role: Role;
    at: string;
    note: string;
    answers?: Answer[];
    photos?: PhotoRef[];
    inspectionRecord?: InspectionRecord;
  } & (
    | { action: "assign" | TaskAction }
    | { action: "reschedule"; before: InspectionPeriod; after: InspectionPeriod }
  ))[];
};

// 撤派只在留存和原号回查中出现，不属于可办理的任务阶段。
export type InspectionReading = Omit<Task, "history"> & {
  plannedEndDate?: string;
  readOnly?: boolean;
  withdrawn?: boolean;
  withdrawalUnverified?: boolean;
  originalSchedule?: InspectionPeriod;
  history: (
    | Task["history"][number]
    | { action: "withdraw"; role: "operator"; at: string; note: string; before: InspectionPeriod }
  )[];
};

export function allowedActions(role: Role, status: TaskStatus): TaskAction[] {
  if (role === "operator" && (status === "assigned" || status === "returned")) return ["submit"];
  if (role === "reviewer" && status === "submitted") return ["return", "archive"];
  return [];
}

export const number = (value: number) => value.toLocaleString("zh-CN", { maximumFractionDigits: 2 });
export const signed = (value: number) => (value > 0 ? "+" : "") + number(value);
export const monthLabel = (month: string) => `${month.slice(0, 4)} 年 ${Number(month.slice(5))} 月`;
// 业务日期按固定东八区归档。Etc/GMT 使用反向符号，-8 表示 UTC+08:00，不应用历史夏令时。
export const timestamp = (at: string) => new Date(at).toLocaleString("sv-SE", { timeZone: "Etc/GMT-8" });

export function reconcile(energy: Energy) {
  const [year, month] = energy.month.split("-").map(Number);
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const sum = energy.days.reduce((total, day) => total + day.kwh, 0);
  const difference = sum - energy.actualKwh;
  const revised = energy.days.filter((day) => day.version > 1).length;
  // Daily readings are bounded integers. Round hundredths of a percent before converting back.
  const rate = energy.planKwh ? Math.round((energy.actualKwh * 10_000) / energy.planKwh) / 100 : null;
  return {
    daysInMonth,
    sum,
    difference,
    revised,
    rate,
    delta: energy.actualKwh - energy.planKwh,
    dailyTarget: energy.planKwh / daysInMonth,
  };
}

export function validReading(value: string) {
  return /^\d+$/.test(value) && Number(value) <= 1_000_000_000;
}
