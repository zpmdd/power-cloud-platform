import { ApiError, errorMessage, jsonRequest } from "@/lib/api";
import type { Role } from "@/lib/power";
import { trimFormText } from "@/lib/service-text";

import { filled, hasApprovalHistory, sameItems, sameSnapshot, validItem } from "./approval-history";
import { type ApprovalRequest, requestPath } from "./preapproval";
import { type Plan, type PlanFields, type PlanRevision, type Production, planPath, type Schedule } from "./production";

export type Submission = Schedule & { requestId: string; project: string; plan: PlanFields; note: string };
type Receipt = { plan: Plan; request: ApprovalRequest };

// 无版本的旧目录仍能展示，但不得用作新建送审的依据。
export function readablePlan(plan: Plan | null) {
  return (
    !!plan &&
    typeof plan.name === "string" &&
    typeof plan.title === "string" &&
    (plan.enabled === undefined || typeof plan.enabled === "boolean") &&
    (plan.retiredWorkTaskIds === undefined ||
      (Array.isArray(plan.retiredWorkTaskIds) && plan.retiredWorkTaskIds.every(filled))) &&
    (plan.workTasks === undefined ||
      (Array.isArray(plan.workTasks) &&
        plan.workTasks.every(
          (task) =>
            task &&
            filled(task.id) &&
            filled(task.title) &&
            filled(task.cycle) &&
            filled(task.category) &&
            Array.isArray(task.months) &&
            task.months.length > 0 &&
            task.months.every((m) => Number.isInteger(m) && m >= 1 && m <= 12) &&
            Array.isArray(task.items) &&
            task.items.length > 0 &&
            task.items.every(validItem),
        ) &&
        new Set(plan.workTasks.map((task) => task.id)).size === plan.workTasks.length)) &&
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
      name: trimFormText(plan.name),
      title: trimFormText(plan.title),
      category: trimFormText(plan.category),
      cycle: trimFormText(plan.cycle),
      months: [...plan.months].sort((a, b) => a - b),
      items: plan.items,
      description: trimFormText(plan.description ?? ""),
    },
    ...dates,
    note: trimFormText(note),
  };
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
  return hasApprovalHistory(request, {
    snapshot: {
      ...expected,
      project: input.project,
      planId: plan.id,
      planVersion: 1,
      planName: plan.name,
      startDate: input.startDate,
      endDate: input.endDate,
    },
    note: input.note,
  });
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
