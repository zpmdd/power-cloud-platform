import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { newReportReason } from "../src/app/dashboard/checklists/department";
import {
  blankItems,
  type DraftArchive,
  draftRequest,
  matchesArchive,
  matchesDraftReceipt,
  selectedDraft,
} from "../src/app/dashboard/checklists/draft";
import { DraftRecords, WithdrawalFields } from "../src/app/dashboard/checklists/draft-panel";
import { Status } from "../src/app/dashboard/checklists/history";
import type { Report } from "../src/app/dashboard/checklists/report";
import { snapshotDigest } from "../src/app/dashboard/checklists/review";
import assert from "node:assert/strict";
import test from "node:test";

const item = { categoryId: "group", category: "虚构检查类别", categoryVersion: 2, version: 3 };
const original = {
  id: "demo-monthly",
  stationId: "demo",
  month: "2027-03",
  project: "虚构项目部",
  templateVersion: 7,
  version: 2,
  status: "draft",
  createdAt: "2027-03-04T10:00:00+08:00",
  updatedAt: "2027-03-05T10:00:00+08:00",
  submittedAt: null,
  total: 2,
  filled: 1,
  issues: 1,
  items: [
    { ...item, id: "first", name: "虚构项目甲", result: "issue", note: "原表备注" },
    { ...item, id: "second", name: "虚构项目乙", result: "", note: "原表待查" },
  ],
} satisfies Report;
const reason = "虚构示例，记录有误";
const at = "2027-03-06T10:00:00+08:00";
const withdrawn: Report = { ...original, status: "withdrawn", version: 3, updatedAt: at };

async function archive(current: Report, history: DraftArchive["history"]): Promise<DraftArchive> {
  const data = { projectId: "PROJECT-demo", current, history };
  return {
    ...data,
    draftAction: current.status === "draft" ? "withdraw" : "refill",
    sourceDigest: await snapshotDigest(data),
  };
}

test("按原月单选整份月检草稿，确认区说明必填原因和两处月份占用", () => {
  const row = { ...original, matched: { total: 1, filled: 1 } };
  assert.ok(selectedDraft([row], [row.id], original));
  const html = renderToStaticMarkup(
    createElement(WithdrawalFields, {
      reason,
      change: () => undefined,
      confirmed: true,
      confirm: () => undefined,
      disabled: false,
    }),
  );
  assert.match(html, /撤回整份草稿.*本站及项目部该月仍占用/);
  assert.match(html, /撤回原因（必填，最多 500 字）.*<textarea[^>]*required.*记录有误/);
  assert.match(html, /type="checkbox".*确认撤回并保留原月登记/);
});

test("已撤回按原号回看整表答案与备注，重填沿用原模板从空白开始", async () => {
  const view = await archive(withdrawn, [
    { action: "withdraw", version: 3, role: "operator", requestId: "a".repeat(32), at, reason, draft: original },
  ]);
  assert.ok(await matchesArchive(view, withdrawn));
  assert.match(renderToStaticMarkup(createElement(Status, { value: withdrawn.status })), /已撤回/);
  assert.equal(
    newReportReason(withdrawn, { state: "ready", projectId: view.projectId, blocked: false }),
    "草稿已撤回，原月仍占用，请查看原号详情",
  );
  const blank = blankItems(view.current.items);
  assert.deepEqual(blank, [
    { ...original.items[0], result: "", note: "" },
    { ...original.items[1], result: "", note: "" },
  ]);
  const html = renderToStaticMarkup(createElement(DraftRecords, { view }));
  assert.match(html, /查看撤前 V2.*记录有误.*虚构项目甲.*异常.*原表备注.*虚构项目乙.*原表待查/);
});

test("同号重填后按各自请求标识核对撤回与首存回执，当前表可为后续续填版", async () => {
  const before = await archive(original, []);
  const withdraw = draftRequest(before, { action: "withdraw", reason, confirmWithdraw: true });
  const stopped = await archive(withdrawn, [
    { action: "withdraw", version: 3, role: "operator", requestId: withdraw.requestId, at, reason, draft: original },
  ]);
  const answer = { id: "second", result: "ok", note: "重填记录" };
  const refill = draftRequest(stopped, { action: "refill", answers: [answer] });
  const items = blankItems(original.items);
  const first = { ...original, version: 4, updatedAt: at, issues: 0, items: [items[0], { ...items[1], ...answer }] };
  const latest = { ...first, version: 5, filled: 2, items: [{ ...items[0], result: "ok" }, first.items[1]] };
  const view = await archive(latest, [
    ...stopped.history,
    { action: "refill", version: 4, role: "operator", requestId: refill.requestId, at, reason: null, draft: first },
  ]);
  assert.ok(await matchesDraftReceipt(stopped, before, withdraw));
  assert.ok(await matchesDraftReceipt(view, before, withdraw, latest));
  assert.ok(await matchesDraftReceipt(view, stopped, refill, latest));
});
