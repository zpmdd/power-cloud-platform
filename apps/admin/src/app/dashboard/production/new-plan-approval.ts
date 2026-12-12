import { ApiError, errorMessage, jsonRequest } from "@/lib/api";
import type { Role } from "@/lib/power";

import { type ApprovalRequest, requestPath } from "./preapproval";
import {
  type Item,
  type Plan,
  type PlanFields,
  type PlanRevision,
  type Production,
  planPath,
  type Schedule,
  validHistoryTime,
  validSchedule,
} from "./production";

export type Submission = Schedule & { requestId: string; project: string; plan: PlanFields; note: string };
type Receipt = { plan: Plan; request: ApprovalRequest };
type HistoryEntry = NonNullable<ApprovalRequest["history"]>[number];

function filled(value: unknown): value is string {
  return typeof value === "string" && Boolean(value.trim());
}

function validItem(item: Item | null) {
  if (!item || !filled(item.id) || !filled(item.label)) return false;
  if (item.type === "integer") {
    return Number.isSafeInteger(item.min) && Number.isSafeInteger(item.max) && item.min >= 0 && item.max >= item.min;
  }
  if (item.type === "choice") {
    return Array.isArray(item.options) && item.options.length > 0 && item.options.every(filled);
  }
  return item.type === "text";
}

// 无版本的旧目录仍能展示，但不得用作新建送审的依据。
export function readablePlan(plan: Plan | null) {
  return (
    !!plan &&
    typeof plan.name === "string" &&
    typeof plan.title === "string" &&
    (plan.description == null || typeof plan.description === "string") &&
    Array.isArray(plan.items) &&
    plan.items.every((item) => item && (item.type !== "choice" || Array.isArray(item.options))) &&
    Array.isArray(plan.months)
  );
}

function completePlan(plan: Plan | null, stationId: string) {
  return (
    plan?.stationId === stationId &&
    filled(plan.id) &&
    filled(plan.name) &&
    filled(plan.title) &&
    filled(plan.category) &&
    filled(plan.cycle) &&
    Number.isSafeInteger(plan.version) &&
    (plan.version ?? 0) > 0 &&
    readablePlan(plan) &&
    plan.items.length > 0 &&
    plan.items.every(validItem) &&
    plan.months.length > 0 &&
    plan.months.every((month) => Number.isInteger(month) && month >= 1 && month <= 12) &&
    new Set(plan.months).size === plan.months.length
  );
}

export function canCreateAndSubmit(
  role: Role,
  stationId: string,
  project: string | undefined,
  overview: Production,
  requests?: ApprovalRequest[],
): project is string {
  return (
    role === "operator" &&
    overview.newPlanApproval === true &&
    overview.stationId === stationId &&
    filled(project) &&
    Array.isArray(requests) &&
    requests.every((row) => row?.stationId === stationId && filled(row.id)) &&
    Array.isArray(overview.plans) &&
    overview.plans.every((plan) => completePlan(plan, stationId)) &&
    new Set(overview.plans.map((plan) => plan.id)).size === overview.plans.length
  );
}

export function prepareSubmission(project: string, plan: PlanFields, dates: Schedule, note: string): Submission {
  return {
    requestId: crypto.randomUUID(),
    project,
    plan: {
      name: plan.name.trim(),
      title: plan.title.trim(),
      category: plan.category.trim(),
      cycle: plan.cycle.trim(),
      months: [...plan.months].sort((a, b) => a - b),
      items: plan.items,
      description: plan.description?.trim() ?? "",
    },
    ...dates,
    note: note.trim(),
  };
}

function sameItems(items: Item[] | undefined, expected: Item[]) {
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

function sameSnapshot(row: Snapshot, expected: Snapshot) {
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
function matchesHistory(request: ApprovalRequest, initial: Snapshot, note: string) {
  const events = request.history;
  if (!Array.isArray(events) || !events.length || events.length !== request.version) return false;
  const first = events[0];
  if (first?.createdPlan !== true || first.note !== note || !sameSnapshot(first, initial)) return false;
  let proposal: HistoryEntry = first;
  for (const [i, event] of events.entries()) {
    if (!event || event.version !== i + 1 || !validHistoryTime(event.at)) return false;
    if (i % 2 === 0) {
      if (
        event.action !== (i ? "resubmit" : "submit") ||
        event.role !== "operator" ||
        event.status !== "pending" ||
        event.taskId !== null ||
        !filled(event.note) ||
        !filled(event.planId) ||
        !Number.isSafeInteger(event.planVersion) ||
        event.planVersion < 1 ||
        !filled(event.planName) ||
        !filled(event.project) ||
        !filled(event.title) ||
        !filled(event.category) ||
        !filled(event.cycle) ||
        typeof event.description !== "string" ||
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
        !filled(event.note)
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

export function matchesReceipt(stationId: string, input: Submission, receipt: Receipt | null) {
  const plan = receipt?.plan;
  const request = receipt?.request;
  const expected = input.plan;
  if (
    !plan ||
    !request ||
    plan.stationId !== stationId ||
    !filled(plan.id) ||
    plan.version !== 1 ||
    request.stationId !== stationId ||
    !filled(request.id) ||
    request.requestId !== input.requestId ||
    plan.name !== expected.name ||
    plan.title !== expected.title ||
    plan.category !== expected.category ||
    plan.description !== expected.description ||
    plan.cycle !== expected.cycle ||
    !sameItems(plan.items, expected.items) ||
    !Array.isArray(plan.months) ||
    plan.months.length !== expected.months.length ||
    !expected.months.every((month, i) => plan.months[i] === month)
  )
    return false;
  return matchesHistory(
    request,
    {
      ...expected,
      project: input.project,
      planId: plan.id,
      planVersion: 1,
      planName: plan.name,
      startDate: input.startDate,
      endDate: input.endDate,
    },
    input.note,
  );
}

export type ApprovalAnchor = Pick<ApprovalRequest, "stationId" | "id" | "requestId" | "version">;

// 申请号和首次提交的请求号应一一对应。重载时允许同一申请继续流转。
export function matchesLocation(rows: ApprovalRequest[], anchor: ApprovalAnchor) {
  const matches = rows.filter((row) => row.id === anchor.id || row.requestId === anchor.requestId);
  const row = matches[0];
  return (
    matches.length === 1 &&
    row.stationId === anchor.stationId &&
    row.id === anchor.id &&
    row.requestId === anchor.requestId &&
    Number.isSafeInteger(row.version) &&
    row.version >= anchor.version
  );
}

async function readOriginal(signal: AbortSignal, role: Role, stationId: string, input: Submission): Promise<Receipt> {
  const rows = await jsonRequest<ApprovalRequest[]>(role, requestPath(stationId), signal);
  const found = rows.filter((row) => row.stationId === stationId && row.requestId === input.requestId);
  const first = found[0]?.history?.[0];
  if (found.length !== 1 || first?.createdPlan !== true || !filled(first.planId) || !matchesLocation(rows, found[0])) {
    throw new ApiError("尚未查到唯一对应的本站申请。请稍后再次核对或重试原申请。", 502);
  }
  const versions = await jsonRequest<PlanRevision[]>(role, `${planPath(stationId, first.planId)}/history`, signal);
  if (versions[0]?.version !== 1) throw new ApiError("尚未查到方案首版，请再次核对。", 502);
  return { plan: versions[0].plan, request: found[0] };
}

export type SubmitAction = "submit" | "retry" | "check";
type Outcome = { kind: "saved"; request: ApprovalRequest } | { kind: "rejected" | "uncertain"; message: string };

export async function sendWithPlan(
  signal: AbortSignal,
  role: Role,
  stationId: string,
  input: Submission,
  action: SubmitAction,
): Promise<Outcome> {
  if (role !== "operator") return { kind: "rejected", message: "仅本站运行员可新建方案并送审。" };
  let receipt: Receipt;
  try {
    receipt =
      action === "check"
        ? await readOriginal(signal, role, stationId, input)
        : await jsonRequest<Receipt>(role, `${requestPath(stationId)}/with-plan`, signal, {
            method: "POST",
            body: input,
          });
  } catch (error) {
    // 首次明确拒绝可以改稿。此前已丢回执时，后续一次失败不能证明首次写入失败。
    const rejected =
      action === "submit" &&
      error instanceof ApiError &&
      error.status >= 400 &&
      error.status < 500 &&
      error.status !== 408;
    return { kind: rejected ? "rejected" : "uncertain", message: errorMessage(error) };
  }
  const mismatch = {
    kind: "uncertain",
    message: "申请编号、方案首版或送审记录与本次输入不一致，请核对原申请。",
  } as const;
  if (!matchesReceipt(stationId, input, receipt)) return mismatch;
  const { plan, request } = receipt;
  // 列表也可能把请求号配给另一张同名申请。只读恢复与写入回执都要按完整编号核实。
  try {
    const current = await jsonRequest<ApprovalRequest>(role, requestPath(stationId, request.id), signal);
    if (
      !matchesReceipt(stationId, input, { plan, request: current }) ||
      current.id !== request.id ||
      current.version < request.version ||
      !request.history?.every((event, i) => {
        const actual = current.history?.[i];
        return (
          actual &&
          event.action === actual.action &&
          event.note === actual.note &&
          event.at === actual.at &&
          event.taskId === actual.taskId &&
          sameSnapshot(event, actual)
        );
      })
    )
      return mismatch;
    return { kind: "saved", request: current };
  } catch (error) {
    return { kind: "uncertain", message: `未能按申请编号核实结果。${errorMessage(error)}` };
  }
}
