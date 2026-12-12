import type { Role } from "@/lib/power";

import { type Movement, type Tool, type ToolDetail, toolStatuses } from "./records";

export const loanStates = { ready: "可领用", borrowed: "领用中", blocked: "不可领用" };
export const loanActions = { borrow: "领用", return: "归还" };
export const demoRule =
  "仅供本机虚构演练。台账在库、已登记校验且下次校验日期晚于今天才可领用。已领用的仍可归还。记录不授予现场资格，不更改证书或通告。";

export type LoanRow = Movement &
  Pick<Tool, "stationId" | "code" | "name" | "project" | "version" | "status" | "nextCheckDate"> & {
    toolId: string;
    at: string;
  };

type LoanRequest =
  | { action: "borrow"; version: number; borrower: string; note: string }
  | { action: "return"; version: number; loanId: string; note: string };

function validDay(value: unknown): value is string {
  if (typeof value !== "string" || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function validTime(value: unknown): value is string {
  return (
    typeof value === "string" &&
    validDay(value.slice(0, 10)) &&
    /^.{10}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d\+08:00$/.test(value)
  );
}

function text(value: unknown): value is string {
  return typeof value === "string" && Boolean(value.trim());
}

export function validLoan(tool: Tool, asOf: string) {
  const loan = tool.loan;
  if (!loan || loan.asOf !== asOf || !validDay(asOf) || !Number.isInteger(tool.version) || tool.version < 1)
    return false;
  if (loan.state === "borrowed") {
    return text(loan.borrower) && text(loan.loanId) && validTime(loan.borrowedAt);
  }
  if (loan.state === "blocked") return text(loan.reason);
  return (
    loan.state === "ready" &&
    tool.status === "stored" &&
    validDay(tool.lastCheckDate) &&
    tool.lastCheckDate <= asOf &&
    validDay(tool.nextCheckDate) &&
    tool.nextCheckDate > asOf &&
    (tool.dueStatus === "soon" || tool.dueStatus === "later")
  );
}

export function loanRequest(
  tool: Tool,
  role: Role,
  stationId: string,
  borrower: string,
  note: string,
): LoanRequest | null {
  const { loan, version } = tool;
  const memo = note.trim();
  if (
    role !== "operator" ||
    tool.stationId !== stationId ||
    !loan ||
    !validLoan(tool, loan.asOf) ||
    memo.length > 300
  ) {
    return null;
  }
  if (loan.state === "borrowed") return { action: "return", version, loanId: loan.loanId, note: memo };
  const name = borrower.trim();
  if (loan.state !== "ready" || !name || name.length > 40) return null;
  return { action: "borrow", version, borrower: name, note: memo };
}

export function matchesReceipt(tool: Tool, request: LoanRequest, saved: ToolDetail | null) {
  if (!saved?.loan || !validLoan(saved, saved.loan.asOf) || !Array.isArray(saved.history)) return false;
  const last = saved.history.at(-1);
  const move = last?.movement;
  if (
    !last ||
    !move ||
    request.version !== tool.version ||
    saved.id !== tool.id ||
    saved.stationId !== tool.stationId ||
    saved.version !== request.version + 1 ||
    saved.history.length !== saved.version ||
    last.version !== saved.version ||
    last.role !== "operator" ||
    !validTime(last.at) ||
    last.at.slice(0, 10) !== saved.loan.asOf ||
    move.action !== request.action ||
    move.note !== request.note
  )
    return false;
  for (const key of ["code", "name", "project", "status", "nextCheckDate", "lastCheckDate", "cycleMonths"] as const) {
    if (saved[key] !== tool[key] || last[key] !== tool[key]) return false;
  }
  if (request.action === "borrow") {
    return (
      tool.loan?.state === "ready" &&
      saved.loan.state === "borrowed" &&
      saved.loan.loanId === move.loanId &&
      saved.loan.borrowedAt === last.at &&
      saved.loan.borrower === request.borrower &&
      move.borrower === request.borrower
    );
  }
  return (
    tool.loan?.state === "borrowed" &&
    tool.loan.loanId === request.loanId &&
    saved.loan.state !== "borrowed" &&
    move.loanId === request.loanId &&
    move.borrower === tool.loan.borrower
  );
}

export function validRecords(data: { stationId: string; items: LoanRow[] } | null, sid: string, action: string) {
  if (data?.stationId !== sid || !Array.isArray(data.items)) return false;
  const seen = new Set<string>();
  for (const row of data.items) {
    if (
      !row ||
      row.stationId !== sid ||
      !text(row.toolId) ||
      !text(row.loanId) ||
      !text(row.borrower) ||
      !text(row.code) ||
      !text(row.project) ||
      !text(row.name) ||
      typeof row.note !== "string" ||
      !validTime(row.at) ||
      !Number.isInteger(row.version) ||
      row.version < 2 ||
      !Object.hasOwn(loanActions, row.action) ||
      (action && row.action !== action) ||
      !Object.hasOwn(toolStatuses, row.status) ||
      (row.nextCheckDate !== null && !validDay(row.nextCheckDate))
    )
      return false;
    const key = `${row.toolId}/${row.version}`;
    if (seen.has(key)) return false;
    seen.add(key);
  }
  return true;
}
