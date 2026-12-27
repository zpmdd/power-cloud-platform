import type { Role } from "@/lib/power";

export const kinds = { reward: "奖励", penalty: "惩罚" };
export const statuses = { pending: "待处理", confirmed: "已确认" };
export const progressLabels = { pending: statuses.pending, processing: "处理中", confirmed: statuses.confirmed };
export type GroupProgress = { id: string; status: keyof typeof progressLabels; version: number; at: string };

export type Item = { id: string; name: string; unit: string };
export type Original = {
  unit: string;
  reference?: string;
  itemName?: string;
  value?: string;
  amountYuan?: string;
  totalYuan?: string;
};

export type Assessment = {
  original?: Original;
  groupProgress?: GroupProgress;
  id: string;
  stationId: string;
  month: string;
  itemId: string;
  itemName: string;
  unit: string;
  value: number;
  kind: keyof typeof kinds;
  amountFen: number;
  status: keyof typeof statuses;
  version: number;
  registeredAt: string;
  hasSupplement?: boolean;
};

type YearPeriod =
  | { periodType?: "year"; year: string }
  | { periodType: "range"; year: string; startMonth: number; endMonth: number };

export type GroupMember = { recordId: string; version: number; status: Assessment["status"] };
export type GroupBasis = {
  stationId: string;
  month: string;
  groupId: string;
  unit: string;
  reference: string | null;
  members: GroupMember[];
  progressVersion: number;
  groupProgress: GroupProgress | null;
};

export type Report = (YearPeriod | { periodType?: "month"; month: string }) & {
  notice: string;
  stationId: string;
  snapshot?: string;
  supportsSupplement?: boolean;
  supportsOriginal?: boolean;
  supportsOriginalItemName?: boolean;
  supportsGroupProgress?: boolean;
  supportsGroupBasis?: boolean;
  supportsVerifiedGroupProgress?: boolean;
  supportsRecordTrace?: boolean;
  supportsWithdrawal?: boolean;
  groupBases?: Record<string, GroupBasis>;
  availableUnits?: string[];
  items: Item[];
  records: Assessment[];
  rewardFen: number;
  penaltyFen: number;
};

export type Filters = { unit?: string; status?: string; kind?: string };
export type Summary = {
  count: number;
  rewardCount: number;
  rewardFen: number;
  penaltyCount: number;
  penaltyFen: number;
  pendingCount: number;
  confirmedCount: number;
};

export type AnnualReport = YearPeriod & {
  notice: string;
  stationId: string;
  snapshot?: string;
  months: (Summary & { month: string })[];
  units: (Summary & { unit: string })[];
  total: Summary;
};

export type Supplement = {
  original?: Original;
  unitPrice?: string;
  remark?: string;
  attachment?: { name: string; dataUrl: string };
};

export type Detail = Assessment & {
  supplement?: Supplement;
  notice: string;
  history: {
    action: "register" | "original" | "confirm" | "withdraw";
    role: Role;
    at: string;
    note: string;
    version: number;
  }[];
};

function hasCount(row: Summary | null) {
  return !!row && Number.isSafeInteger(row.count) && row.count >= 0;
}

export function matchesReport(
  report: Report | AnnualReport | null,
  stationId: string,
  query: URLSearchParams,
  annual: boolean,
) {
  if (report?.stationId !== stationId) return false;
  const { month, year, startMonth, endMonth, unit, kind, status } = Object.fromEntries(query);
  const start = Number(startMonth ?? 1);
  const end = Number(endMonth ?? 12);
  // 早期服务的单月、全年查询只回传 month 或 year，仍可查看。
  const legacy = report.periodType === undefined && report.snapshot === undefined;
  if (month) {
    if ((!legacy && report.periodType !== "month") || !("month" in report) || report.month !== month) return false;
  } else {
    if (!("year" in report) || report.year !== year) return false;
    if (startMonth) {
      if (report.periodType !== "range" || report.startMonth !== start || report.endMonth !== end) return false;
    } else if (!legacy && report.periodType !== "year") return false;
  }
  const months = month
    ? [month]
    : Array.from({ length: end - start + 1 }, (_, i) => `${year}-${String(start + i).padStart(2, "0")}`);
  if (annual) {
    return (
      "months" in report &&
      Array.isArray(report.months) &&
      report.months.length === months.length &&
      report.months.every((row, i) => hasCount(row) && row.month === months[i]) &&
      Array.isArray(report.units) &&
      report.units.every((row) => hasCount(row) && typeof row.unit === "string") &&
      hasCount(report.total)
    );
  }
  return (
    "records" in report &&
    Array.isArray(report.items) &&
    (report.availableUnits === undefined || Array.isArray(report.availableUnits)) &&
    Array.isArray(report.records) &&
    report.records.every(
      (row: Assessment | null) =>
        row?.stationId === stationId &&
        months.includes(row.month) &&
        (!unit || row.unit === unit) &&
        (!kind || row.kind === kind) &&
        (!status || row.status === status),
    )
  );
}

export function yuan(fen: number) {
  return `${Math.floor(fen / 100).toLocaleString("zh-CN")}.${String(fen % 100).padStart(2, "0")}`;
}

export function parseFen(input: string) {
  const match = /^(0|[1-9]\d{0,6})(?:\.(\d{1,2}))?$/.exec(input);
  if (!match) return null;
  const fen = Number(match[1] + (match[2] ?? "").padEnd(2, "0"));
  return fen > 0 ? fen : null;
}
