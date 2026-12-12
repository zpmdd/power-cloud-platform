import { stripServiceText, trimFormText } from "@/lib/service-text";

import type { ApprovalRequest } from "./preapproval";
import { type Item, validHistoryTime, validSchedule } from "./production";

type HistoryEntry = NonNullable<ApprovalRequest["history"]>[number];

export function filled(value: unknown): value is string {
  return typeof value === "string" && Boolean(trimFormText(value));
}

// 单笔历史可能已有服务端认可的 U+FEFF。核对旧记录时保留原文，新退回仍要求实际内容。
function recordedNote(value: unknown) {
  return typeof value === "string" && Boolean(stripServiceText(value));
}

export function validItem(item: Item | null) {
  if (!item || !filled(item.id) || !filled(item.label)) return false;
  if (item.type === "integer") {
    return Number.isSafeInteger(item.min) && Number.isSafeInteger(item.max) && item.min >= 0 && item.max >= item.min;
  }
  if (item.type === "choice") {
    return Array.isArray(item.options) && item.options.length > 0 && item.options.every(filled);
  }
  return item.type === "text";
}

export function sameItems(items: Item[] | undefined, expected: Item[]) {
  return (
    Array.isArray(items) &&
    items.length === expected.length &&
    expected.every((item, i) => {
      const row = items[i];
      if (!item || !row || row.id !== item.id || row.label !== item.label || row.type !== item.type) return false;
      if (item.type === "integer") return row.type === "integer" && row.min === item.min && row.max === item.max;
      if (item.type === "choice")
        return (
          row.type === "choice" &&
          Array.isArray(row.options) &&
          Array.isArray(item.options) &&
          row.options.length === item.options.length &&
          item.options.every((option, j) => row.options[j] === option)
        );
      return item.type === "text";
    })
  );
}

type Snapshot = Pick<
  ApprovalRequest,
  | "project"
  | "planId"
  | "planVersion"
  | "planName"
  | "startDate"
  | "endDate"
  | "title"
  | "category"
  | "cycle"
  | "description"
  | "items"
>;

export function sameSnapshot(row: Snapshot, expected: Snapshot) {
  return (
    row.planId === expected.planId &&
    row.planVersion === expected.planVersion &&
    row.planName === expected.planName &&
    row.project === expected.project &&
    row.title === expected.title &&
    row.category === expected.category &&
    row.cycle === expected.cycle &&
    row.description === expected.description &&
    row.startDate === expected.startDate &&
    row.endDate === expected.endDate &&
    !!expected.items?.length &&
    sameItems(row.items, expected.items)
  );
}

// 退回后可以换方案重送。申请当前内容对应最近一次提请，审核意见另存于审核历史。
export function hasApprovalHistory(request: ApprovalRequest, initial?: { snapshot: Snapshot; note: string }) {
  const events = request.history;
  if (!Array.isArray(events) || !events.length || events.length !== request.version) return false;
  const first = events[0];
  if (!first) return false;
  if (initial && (first.createdPlan !== true || first.note !== initial.note || !sameSnapshot(first, initial.snapshot)))
    return false;
  let proposal: HistoryEntry = first;
  for (const [i, event] of events.entries()) {
    if (!event || event.version !== i + 1 || !validHistoryTime(event.at)) return false;
    if (i % 2 === 0) {
      if (
        event.action !== (i ? "resubmit" : "submit") ||
        event.role !== "operator" ||
        event.status !== "pending" ||
        event.taskId !== null ||
        !recordedNote(event.note) ||
        !filled(event.planId) ||
        !Number.isSafeInteger(event.planVersion) ||
        event.planVersion < 1 ||
        !filled(event.planName) ||
        // 历史预审可缺少项目部和方案说明。新建方案并送审始终包含两项。
        ((initial || event.project !== undefined) && !filled(event.project)) ||
        !filled(event.title) ||
        !filled(event.category) ||
        !filled(event.cycle) ||
        ((initial || event.description !== undefined) && typeof event.description !== "string") ||
        !validSchedule(event) ||
        !Array.isArray(event.items) ||
        !event.items.length ||
        !event.items.every(validItem)
      )
        return false;
      proposal = event;
    } else {
      if (event.role !== "reviewer" || !sameSnapshot(event, proposal)) return false;
      if (event.action === "approve") {
        if (
          i !== events.length - 1 ||
          event.status !== "approved" ||
          !filled(event.taskId) ||
          typeof event.note !== "string"
        )
          return false;
      } else if (
        event.action !== "return" ||
        event.status !== "returned" ||
        event.taskId !== null ||
        !recordedNote(event.note)
      )
        return false;
    }
  }
  const last = events[events.length - 1];
  return (
    request.status === last.status &&
    request.taskId === last.taskId &&
    request.note === proposal.note &&
    sameSnapshot(request, proposal)
  );
}
