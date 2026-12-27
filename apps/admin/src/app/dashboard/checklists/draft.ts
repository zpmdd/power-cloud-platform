import { isSnapshot } from "@/lib/api";
import { stripServiceText } from "@/lib/service-text";

import type { Answer, Item, Summary } from "./history";
import { instant, matchesReport, type Report } from "./report";
import { type ReviewOrigin, reviewNoteError, snapshotDigest, snapshotText } from "./review";

type DraftEvent = {
  requestId: string;
  version: number;
  action: "withdraw" | "refill";
  at: string;
  role: "operator";
  reason: string | null;
  draft: Report;
};

export type DraftArchive = {
  projectId: string;
  current: Report;
  history: DraftEvent[];
  sourceDigest?: string;
  draftAction?: DraftEvent["action"];
};

export type DraftChange =
  | { action: "withdraw"; reason: string; confirmWithdraw: true }
  | { action: "refill"; answers: Answer[] };
export type DraftRequest = DraftChange & {
  requestId: string;
  stationId: string;
  projectId: string;
  reportId: string;
  month: string;
  templateVersion: number;
  version: number;
  sourceDigest: string;
};

export function blankItems(items: Item[]): Item[] {
  return items.map((item) => ({ ...item, result: "", note: "" }));
}

export function sameDraftOrigin(report: Report, row: ReviewOrigin) {
  return (
    row.stationId === report.stationId &&
    row.month === report.month &&
    row.id === report.id &&
    row.project === report.project &&
    row.version === report.version &&
    row.templateVersion === report.templateVersion &&
    row.status === report.status &&
    row.review === undefined &&
    report.review === undefined
  );
}

export function selectedDraft(reports: (Summary & { stationId: string })[], selected: string[], report: Report) {
  if (report.status !== "draft" || selected.length !== 1 || selected[0] !== report.id) return false;
  const month = reports.filter((row) => row.month === report.month);
  const row = month[0];
  return (
    month.length === 1 &&
    sameDraftOrigin(report, row) &&
    row.total === report.total &&
    row.filled === report.filled &&
    row.issues === report.issues &&
    instant(row.updatedAt) === instant(report.updatedAt)
  );
}

function sameTemplate(a: Report, b: Report) {
  return (
    a.id === b.id &&
    a.stationId === b.stationId &&
    a.project === b.project &&
    a.month === b.month &&
    a.createdAt === b.createdAt &&
    a.templateVersion === b.templateVersion &&
    snapshotText(blankItems(a.items)) === snapshotText(blankItems(b.items))
  );
}

export function reasonError(reason: string) {
  return stripServiceText(reason) ? reviewNoteError(reason, false) : "请填写撤回原因。";
}

// 每次撤回保留上一版，重填保留首存版。普通续填可在两轮之间升版。
export async function matchesArchive(view: DraftArchive, report: Report) {
  if (
    !view ||
    !report.id ||
    !view.current ||
    !Array.isArray(view.history) ||
    typeof view.projectId !== "string" ||
    !/^PROJECT-[A-Za-z0-9_-]{1,64}$/.test(view.projectId) ||
    !matchesReport(view.current, report.stationId, { month: report.month, reportId: report.id }) ||
    !view.current.createdAt ||
    snapshotText(view.current) !== snapshotText(report)
  )
    return false;
  const { projectId, current, history, sourceDigest, draftAction } = view;
  const requests = new Set<string>();
  let last: DraftEvent | undefined;
  for (const event of history) {
    if (!event) return false;
    if (
      event.role !== "operator" ||
      !Number.isSafeInteger(event.version) ||
      typeof event.requestId !== "string" ||
      !/^[a-f0-9]{32}$/.test(event.requestId) ||
      requests.has(event.requestId) ||
      !Number.isFinite(instant(event.at)) ||
      !matchesReport(event.draft, report.stationId, { reportId: report.id }) ||
      event.draft.status !== "draft" ||
      event.draft.review !== undefined ||
      !sameTemplate(event.draft, current)
    )
      return false;
    const draft = event.draft;
    if (last?.action === "withdraw") {
      if (
        event.action !== "refill" ||
        event.version !== last.version + 1 ||
        event.version !== draft.version ||
        event.reason !== null ||
        event.at !== draft.updatedAt
      )
        return false;
    } else if (
      event.action !== "withdraw" ||
      event.version !== draft.version + 1 ||
      typeof event.reason !== "string" ||
      reasonError(event.reason) ||
      event.reason !== stripServiceText(event.reason) ||
      (last &&
        (draft.version < last.version ||
          (draft.version === last.version && snapshotText(draft) !== snapshotText(last.draft))))
    )
      return false;
    requests.add(event.requestId);
    last = event;
  }
  if (last?.action === "withdraw") {
    const withdrawn = { ...last.draft, status: "withdrawn", version: last.version, updatedAt: last.at };
    if (snapshotText(current) !== snapshotText(withdrawn)) return false;
  } else if (
    current.status === "withdrawn" ||
    (last &&
      (current.version < last.version ||
        (current.version === last.version && snapshotText(current) !== snapshotText(last.draft))))
  )
    return false;
  if (current.status === "submitted") return draftAction === undefined && sourceDigest === undefined;
  if (
    current.review !== undefined ||
    (draftAction !== undefined && draftAction !== (current.status === "draft" ? "withdraw" : "refill"))
  )
    return false;
  if (sourceDigest === undefined) return draftAction === undefined;
  return isSnapshot(sourceDigest) && sourceDigest === (await snapshotDigest({ projectId, current, history }));
}

export function draftRequest(view: DraftArchive, change: DraftChange): DraftRequest {
  const { projectId, current, sourceDigest } = view;
  if (!current.id || !sourceDigest || view.draftAction !== change.action) throw new Error("请重新核对草稿。");
  return {
    ...change,
    projectId,
    sourceDigest,
    reportId: current.id,
    stationId: current.stationId,
    month: current.month,
    templateVersion: current.templateVersion,
    version: current.version,
    requestId: crypto.randomUUID().replaceAll("-", ""),
  };
}

// 回执可能已包含后续重填、续填或提交。本次动作只与原履历紧邻的同请求事件核对。
export async function matchesDraftReceipt(
  view: DraftArchive | null,
  before: DraftArchive,
  request: DraftRequest,
  month: Report | undefined = view?.current,
) {
  if (
    !view ||
    !month ||
    !(await matchesArchive(view, month)) ||
    !sameTemplate(before.current, month) ||
    view.projectId !== before.projectId ||
    request.projectId !== before.projectId ||
    request.action !== before.draftAction ||
    request.sourceDigest !== before.sourceDigest ||
    request.stationId !== before.current.stationId ||
    request.reportId !== before.current.id ||
    request.month !== before.current.month ||
    request.version !== before.current.version ||
    request.templateVersion !== before.current.templateVersion ||
    snapshotText(view.history.slice(0, before.history.length)) !== snapshotText(before.history)
  )
    return false;
  const event = view.history[before.history.length];
  if (
    !event ||
    event.requestId !== request.requestId ||
    event.action !== request.action ||
    event.version !== request.version + 1
  )
    return false;
  if (request.action === "withdraw")
    return (
      event.reason === stripServiceText(request.reason) && snapshotText(event.draft) === snapshotText(before.current)
    );
  const answers = new Map(request.answers.map((a) => [a.id, a]));
  return event.draft.items.every((item) => {
    const answer = answers.get(item.id);
    return item.result === (answer?.result ?? "") && item.note === stripServiceText(answer?.note ?? "");
  });
}
