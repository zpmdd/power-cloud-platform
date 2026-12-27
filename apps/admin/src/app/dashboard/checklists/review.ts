import type { Role } from "@/lib/power";
import { stripServiceText } from "@/lib/service-text";

import { instant, matchesReport, type Report } from "./report";

export const reviewStages = { pending: "待复核", returned: "待补充", confirmed: "已复核" };
export type ReviewStatus = keyof typeof reviewStages;
export type ReviewSummary = { version: number; status: ReviewStatus; sourceDigest: string };
export type ReviewOrigin = Pick<
  Report,
  "stationId" | "project" | "month" | "version" | "templateVersion" | "status" | "review"
> & {
  id: string;
};

const transitions = {
  return: { role: "reviewer", from: "pending", to: "returned", label: "退回补充" },
  supplement: { role: "operator", from: "returned", to: "pending", label: "提交补充" },
  confirm: { role: "reviewer", from: "pending", to: "confirmed", label: "复核通过" },
} as const;
export type ReviewAction = keyof typeof transitions;
export const actionLabel = (action: ReviewAction) => transitions[action].label;
export function mayReview(role: Role, status: ReviewStatus, action: ReviewAction) {
  const step = transitions[action];
  return step.role === role && step.from === status;
}

type Entry = {
  requestId: string;
  version: number;
  role: Role;
  action: ReviewAction;
  status: ReviewStatus;
  note: string;
  at: string;
};
export type Timeline = ReviewSummary & {
  stationId: string;
  reportId: string;
  reportVersion: number;
  month: string;
  project: string;
  history: Entry[];
};
export type ReviewRequest = Pick<Entry, "requestId" | "version" | "action" | "note"> &
  Pick<Timeline, "sourceDigest" | "reportVersion">;

export function isReviewSummary(review: ReviewSummary | null | undefined): review is ReviewSummary {
  if (
    !review ||
    !Number.isSafeInteger(review.version) ||
    review.version < 0 ||
    typeof review.sourceDigest !== "string" ||
    !/^[a-f0-9]{64}$/.test(review.sourceDigest)
  )
    return false;
  // 一轮退回和补充后才会回到待复核，复核通过只能结束当前轮。
  return review.version % 2 === 0
    ? review.status === "pending"
    : review.status === "returned" || review.status === "confirmed";
}

export function reviewNoteError(note: string, required: boolean) {
  if (Array.from(note).length > 500) return "说明不能超过 500 字。";
  // biome-ignore lint/suspicious/noControlCharactersInRegex: 与服务允许的制表和换行字符一致。
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\ud800-\udfff]/u.test(note)) return "说明含有无效字符，请检查粘贴的内容。";
  if (required && !stripServiceText(note)) return "请填写退回原因或补充说明。";
  return "";
}

// 原报告只含整数、文本和空值。按服务端相同的键序核对整张表，保留项目顺序和原始备注。
export function snapshotText(source: object) {
  return JSON.stringify(source, (_key, value) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((key) => [key, value[key]]),
        )
      : value,
  );
}

export async function snapshotDigest(source: object) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(snapshotText(source)));
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function sourceDigest(report: Report) {
  const { review: _review, ...source } = report;
  return snapshotDigest(source);
}

export function sameOrigin(report: Report, selected: ReviewOrigin) {
  const before = selected.review;
  const current = report.review;
  return (
    selected.status === "submitted" &&
    report.status === "submitted" &&
    matchesReport(report, selected.stationId, { reportId: selected.id, month: selected.month }) &&
    selected.project === report.project &&
    selected.version === report.version &&
    selected.templateVersion === report.templateVersion &&
    isReviewSummary(before) &&
    isReviewSummary(current) &&
    before.sourceDigest === current.sourceDigest &&
    before.version <= current.version &&
    (before.version === current.version ? before.status === current.status : before.status !== "confirmed")
  );
}

function sameEntry(a: Entry, b: Entry) {
  return (
    a.requestId === b.requestId &&
    a.version === b.version &&
    a.role === b.role &&
    a.action === b.action &&
    a.status === b.status &&
    a.note === b.note &&
    a.at === b.at
  );
}

export function matchesTimeline(value: Timeline | null | undefined, report: Report): value is Timeline {
  const summary = report.review;
  if (
    !value ||
    !isReviewSummary(summary) ||
    report.status !== "submitted" ||
    !report.id ||
    value.stationId !== report.stationId ||
    value.reportId !== report.id ||
    value.reportVersion !== report.version ||
    value.month !== report.month ||
    value.project !== report.project ||
    value.sourceDigest !== summary.sourceDigest ||
    !Array.isArray(value.history) ||
    value.version !== value.history.length ||
    value.version < summary.version
  )
    return false;
  let status: ReviewStatus = "pending";
  let lastTime = -Infinity;
  const ids = new Set<string>();
  for (const [index, entry] of value.history.entries()) {
    if (
      !entry ||
      entry.version !== index + 1 ||
      typeof entry.requestId !== "string" ||
      !/^[a-f0-9]{32}$/.test(entry.requestId) ||
      ids.has(entry.requestId) ||
      typeof entry.action !== "string" ||
      !Object.hasOwn(transitions, entry.action) ||
      !mayReview(entry.role, status, entry.action) ||
      entry.status !== transitions[entry.action].to ||
      typeof entry.note !== "string" ||
      entry.note !== stripServiceText(entry.note) ||
      reviewNoteError(entry.note, entry.action !== "confirm")
    )
      return false;
    const time = instant(entry.at);
    if (!Number.isFinite(time) || time < lastTime) return false;
    ids.add(entry.requestId);
    lastTime = time;
    status = entry.status;
    if (entry.version === summary.version && status !== summary.status) return false;
  }
  return status === value.status;
}

export function reviewRequest(before: Timeline, role: Role, action: ReviewAction, note: string): ReviewRequest {
  if (!mayReview(role, before.status, action) || reviewNoteError(note, action !== "confirm")) {
    throw new Error("月检复核操作无效");
  }
  const requestId = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  return {
    requestId,
    version: before.version,
    reportVersion: before.reportVersion,
    sourceDigest: before.sourceDigest,
    action,
    note,
  };
}

// 按号找回时可能已有下一轮，必须在原版本的紧邻位置找到本次操作，并逐条核对原历史。
export function matchesReviewReceipt(
  value: Timeline | null | undefined,
  report: Report,
  before: Timeline,
  request: ReviewRequest,
): value is Timeline {
  if (
    !matchesTimeline(value, report) ||
    !matchesTimeline(before, report) ||
    request.reportVersion !== before.reportVersion ||
    request.sourceDigest !== before.sourceDigest ||
    request.version !== before.version ||
    typeof request.note !== "string" ||
    reviewNoteError(request.note, request.action !== "confirm") ||
    value.version <= before.version ||
    !before.history.every((entry, index) => sameEntry(entry, value.history[index]))
  )
    return false;
  const saved = value.history[before.version];
  return (
    saved.requestId === request.requestId &&
    saved.action === request.action &&
    saved.note === stripServiceText(request.note)
  );
}
