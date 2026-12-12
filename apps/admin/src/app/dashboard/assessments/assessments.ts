import type { Role } from "@/lib/power";

export const kinds = { reward: "奖励", penalty: "惩罚" };
export const statuses = { pending: "待处理", confirmed: "已确认" };

export type Item = { id: string; name: string; unit: string };
export type Assessment = {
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
};

type YearPeriod =
  | { periodType: "year"; year: string }
  | { periodType: "range"; year: string; startMonth: number; endMonth: number };

export type Report = (YearPeriod | { periodType: "month"; month: string }) & {
  notice: string;
  stationId: string;
  availableUnits: string[];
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
  months: (Summary & { month: string })[];
  units: (Summary & { unit: string })[];
  total: Summary;
};

export type Detail = Assessment & {
  notice: string;
  history: { action: "register" | "confirm"; role: Role; at: string; note: string; version: number }[];
};

export function yuan(fen: number) {
  return `${Math.floor(fen / 100).toLocaleString("zh-CN")}.${String(fen % 100).padStart(2, "0")}`;
}

export function parseFen(input: string) {
  const match = /^(0|[1-9]\d{0,6})(?:\.(\d{1,2}))?$/.exec(input);
  if (!match) return null;
  const fen = Number(match[1] + (match[2] ?? "").padEnd(2, "0"));
  return fen > 0 ? fen : null;
}
