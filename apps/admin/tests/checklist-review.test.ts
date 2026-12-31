import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { matchesHistory } from "../src/app/dashboard/checklists/history";
import type { Report } from "../src/app/dashboard/checklists/report";
import {
  isReviewSummary,
  matchesReviewReceipt,
  matchesTimeline,
  mayReview,
  reviewNoteError,
  reviewRequest,
  sameOrigin,
  sourceDigest,
  type Timeline,
} from "../src/app/dashboard/checklists/review";
import { ReviewPanel, type useReview } from "../src/app/dashboard/checklists/review-panel";
import type { Role } from "../src/lib/power";
import assert from "node:assert/strict";
import test from "node:test";

// 按服务端有序 JSON 独立计算的虚构原表摘要，含逗号、换行和中文。
const digest = "0f3056cbd200c0c51ea7535c10aee5b7a4e0f0956258382d00c0c5e91148f25a";
const at = "2026-10-31T10:00:00+08:00";
const report = {
  stationId: "S1",
  project: "虚构项目",
  id: "S1-R1",
  month: "2026-10",
  version: 3,
  templateVersion: 2,
  createdAt: at,
  submittedAt: at,
  updatedAt: at,
  items: [
    {
      id: "I1",
      version: 1,
      categoryId: "C1",
      categoryVersion: 1,
      name: "示例检查",
      category: "虚构类别",
      result: "issue",
      note: "原始,备注\n第二行",
    },
  ],
  total: 1,
  issues: 1,
  filled: 1,
  status: "submitted",
  review: { version: 0, status: "pending", sourceDigest: digest },
} satisfies Report;

test("历史查询只展示当前站点、复核阶段和已提交份数一致的结果", () => {
  const matched = { total: 1, filled: 1, ok: 0, issues: 1, unfilled: 0, completionRate: 100 };
  const row = { ...report, matched };
  const options = {
    projects: [report.project],
    months: [report.month],
    categories: [],
    items: [],
    reviewStatuses: ["pending", "returned", "confirmed"],
  };
  const ref = { id: report.id, month: report.month };
  const group = { ...matched, categoryId: "C1", category: "虚构类别", reports: [ref] };
  const summary = { ...matched, categories: [group], reportCount: 1 };
  const data = { stationId: "S1", reports: [row], summary, options };
  const query = { status: "submitted", reviewStatus: "pending", month: report.month };
  assert.ok(matchesHistory(data, "S1", query));
  assert.ok(!matchesHistory(data, "S2", query));
  assert.ok(!matchesHistory(data, "S1", { ...query, reviewStatus: "returned" }));
  assert.ok(!matchesHistory({ ...data, summary: undefined }, "S1", query));
  assert.ok(!matchesHistory({ ...data, reports: [] }, "S1", query));
  for (const other of [
    { ...summary, categories: [] },
    { ...summary, categories: [{ ...group, reports: [{ ...ref, id: "S1-R2" }] }] },
    { ...summary, categories: [{ ...group, reports: [{ ...ref, month: "2026-12" }] }] },
    { ...summary, categories: [{ ...group, reports: [ref, ref] }] },
    { ...summary, total: 4, filled: 4, ok: 3 },
    { ...summary, categories: [{ ...group, issues: 0, ok: 1 }] },
  ]) {
    assert.ok(!matchesHistory({ ...data, summary: other }, "S1", query));
    assert.ok(!matchesHistory({ ...data, summary: other }, "S1", {}));
  }
  for (const review of [undefined, null, { ...report.review, version: 1 }, { ...report.review, sourceDigest: "" }]) {
    assert.ok(!matchesHistory({ ...data, reports: [{ ...row, review }] }, "S1", query));
  }
  assert.ok(!matchesHistory({ ...data, reports: [{ ...row, status: "draft" }] }, "S1", { reviewStatus: "pending" }));
  const old = { ...data, options: { ...options, reviewStatuses: undefined } };
  assert.ok(matchesHistory(old, "S1", {}));
  assert.ok(!matchesHistory(old, "S1", query));
});

test("同名不同号的类别即使总计一致，也不能互换匹配明细的异常归属", () => {
  const issue = report.items[0];
  const ok = { ...issue, id: "I2", categoryId: "C2", result: "ok" };
  const matched = { total: 2, filled: 2, ok: 1, issues: 1, unfilled: 0, completionRate: 100 };
  const row = { ...report, matched, total: 2, filled: 2, matchingItems: [issue, ok] };
  const options = {
    projects: [report.project],
    months: [report.month],
    categories: [],
    items: [],
    reviewStatuses: ["pending", "returned", "confirmed"],
  };
  const categories = row.matchingItems.map((item) => ({
    ...matched,
    total: 1,
    filled: 1,
    issues: Number(item.result === "issue"),
    ok: Number(item.result === "ok"),
    category: item.category,
    categoryId: item.categoryId,
    reports: [{ id: row.id, month: row.month }],
  }));
  const summary = { ...matched, reportCount: 1, categories };
  const data = { stationId: "S1", reports: [row], summary, options };
  const query = { reviewStatus: "pending", q: issue.name };
  assert.ok(matchesHistory(data, "S1", query));
  for (const invalid of [
    categories.map((entry) => ({ ...entry, issues: entry.ok, ok: entry.issues })),
    categories.map((entry) => ({ ...entry, category: "当前新名称" })),
    categories.map((entry) => ({ ...entry, categoryId: issue.categoryId })),
  ]) {
    assert.ok(!matchesHistory({ ...data, summary: { ...summary, categories: invalid } }, "S1", query));
  }
  for (const matchingItems of [undefined, [issue], [issue, issue], [ok, { ...issue, result: "ok" }]]) {
    assert.ok(!matchesHistory({ ...data, reports: [{ ...row, matchingItems }] }, "S1", query));
  }
  assert.ok(!matchesHistory(data, "S1", { ...query, itemId: issue.id }));
});

const history: Timeline["history"] = [
  {
    version: 1,
    role: "reviewer",
    action: "return",
    status: "returned",
    note: "请说明第一项",
    at,
    requestId: "a".repeat(32),
  },
  {
    version: 2,
    role: "operator",
    action: "supplement",
    status: "pending",
    note: "第一项有异常",
    at,
    requestId: "b".repeat(32),
  },
  {
    version: 3,
    role: "reviewer",
    action: "return",
    status: "returned",
    note: "请补充\n第二行",
    at,
    requestId: "c".repeat(32),
  },
  {
    version: 4,
    role: "operator",
    action: "supplement",
    status: "pending",
    note: "已补充",
    at,
    requestId: "d".repeat(32),
  },
  { version: 5, role: "reviewer", action: "confirm", status: "confirmed", note: "", at, requestId: "e".repeat(32) },
];

function timeline(version: number): Timeline {
  return {
    stationId: report.stationId,
    reportId: report.id,
    month: report.month,
    project: report.project,
    sourceDigest: digest,
    reportVersion: report.version,
    version,
    history: history.slice(0, version),
    status: history[version - 1]?.status ?? "pending",
  };
}

test("原表摘要覆盖全部填报内容，与复核的版本和意见无关", async () => {
  assert.equal(await sourceDigest(report), digest);
  assert.equal(await sourceDigest({ ...report, review: timeline(5) }), digest);
  assert.notEqual(await sourceDigest({ ...report, items: [{ ...report.items[0], note: "改过的备注" }] }), digest);
  assert.notEqual(await sourceDigest({ ...report, version: 4 }), digest);
});

test("选中的历史与重读原表须同站、同月、同编号、同版本，复核可继续推进", () => {
  const newer: Report = { ...report, review: timeline(4) };
  assert.ok(sameOrigin(newer, report));
  for (const mismatch of [
    { stationId: "S2" },
    { id: "S1-R2" },
    { month: "2026-11" },
    { project: "其他虚构项目" },
    { version: 4 },
    { templateVersion: 3 },
    { review: undefined },
    { review: null },
    { review: timeline(1) },
    { review: { ...timeline(4), sourceDigest: "0".repeat(64) } },
  ]) {
    assert.ok(!sameOrigin({ ...newer, ...mismatch }, { ...report, review: timeline(2) }));
  }
  assert.ok(!sameOrigin(newer, { ...report, review: { ...timeline(1), status: "confirmed" } }));
  assert.ok(!sameOrigin(newer, { ...report, review: null }));
  assert.ok(!sameOrigin(newer, { ...report, review: undefined }));
  for (const invalid of [
    null,
    undefined,
    { ...report.review, sourceDigest: digest.toUpperCase() },
    { ...report.review, version: -2 },
    { ...report.review, version: 1 },
  ]) {
    assert.ok(!isReviewSummary(invalid));
  }
});

test("退回只允许审核员，补充只允许运行员，通过后全部只读", () => {
  for (const role of ["operator", "reviewer", "manager"] as const) {
    for (const action of ["return", "supplement", "confirm"] as const) {
      assert.equal(mayReview(role, "pending", action), role === "reviewer" && action !== "supplement");
      assert.equal(mayReview(role, "returned", action), role === "operator" && action === "supplement");
      assert.equal(mayReview(role, "confirmed", action), false);
    }
  }
  assert.throws(() => reviewRequest(timeline(1), "reviewer", "confirm", ""));
  assert.throws(() => reviewRequest(timeline(0), "reviewer", "return", " \t\n"));
  assert.throws(() => reviewRequest(timeline(1), "operator", "supplement", "　"));
  const first = reviewRequest(timeline(2), "reviewer", "confirm", "");
  const second = reviewRequest(timeline(2), "reviewer", "confirm", "");
  assert.match(first.requestId, /^[0-9a-f]{32}$/);
  assert.notEqual(first.requestId, second.requestId);
  assert.deepEqual(first, {
    requestId: first.requestId,
    sourceDigest: digest,
    reportVersion: 3,
    version: 2,
    action: "confirm",
    note: "",
  });
});

test("说明按原始 Unicode 字数计长，允许换行和制表，拦截异常控制符", () => {
  const full = "🌿".repeat(500);
  assert.equal(reviewNoteError(full, true), "");
  assert.ok(reviewNoteError(`${full} `, false));
  assert.equal(reviewNoteError("\t补充\r\n说明", true), "");
  assert.equal(reviewNoteError("\ufeff", true), "");
  for (const note of ["\0", "\u000b", "\u007f", "\u0085", "\udfff"]) assert.ok(reviewNoteError(note, false));
});

test("完整核对时间线身份、版本、逐条状态、合法时间及唯一请求号", () => {
  for (let i = 0; i <= 5; i++) assert.ok(matchesTimeline(timeline(i), report));
  const complete = timeline(5);
  for (const mismatch of [
    { stationId: "S2" },
    { reportId: "S1-R2" },
    { reportVersion: 4 },
    { month: "2026-11" },
    { project: "别处" },
    { sourceDigest: "0".repeat(64) },
    { status: "pending" as const },
    { version: 4 },
    { history: history.slice(1) },
  ])
    assert.ok(!matchesTimeline({ ...complete, ...mismatch }, report));
  for (const invalid of [
    { role: "manager" as const },
    { action: "confirm" as const },
    { version: 5 },
    { status: "pending" as const },
    { note: " " },
    { note: " 带空白" },
    { note: "\0" },
    { requestId: history[0].requestId },
    { requestId: "bad" },
    { at: "2026-02-30T10:00:00Z" },
    { at: "2026-10-31T10:00:00" },
    { at: "2026-10-31T01:00:00Z" },
  ]) {
    const rows = history.map((row, index) => (index === 2 ? { ...row, ...invalid } : row));
    assert.ok(!matchesTimeline({ ...complete, history: rows }, report));
  }
  assert.ok(!matchesTimeline(complete, { ...report, review: null }));
  assert.ok(!matchesTimeline(complete, { ...report, status: "draft" }));
  assert.ok(!matchesTimeline(timeline(3), { ...report, review: timeline(4) }));
  assert.ok(!matchesTimeline(complete, { ...report, review: { ...timeline(1), status: "confirmed" } }));
});

test("丢失回执后可在后续轮次中找回，必须同时匹配旧前缀、请求和原操作位置", () => {
  const before = timeline(2);
  const request = {
    ...reviewRequest(before, "reviewer", "return", "　请补充\n第二行\t"),
    requestId: history[2].requestId,
  };
  const complete = timeline(5);
  assert.ok(matchesReviewReceipt(timeline(3), report, before, request));
  assert.ok(matchesReviewReceipt(complete, report, before, request));
  assert.ok(!matchesReviewReceipt(before, report, before, request));
  for (const changed of [
    { note: "另一次退回" },
    { requestId: history[0].requestId },
    { version: 0 },
    { reportVersion: 2 },
    { sourceDigest: "0".repeat(64) },
    { action: "confirm" as const },
  ])
    assert.ok(!matchesReviewReceipt(complete, report, before, { ...request, ...changed }));
  for (const change of [{ note: "不同历史" }, { at: "2026-10-31T02:00:00Z" }, { requestId: "f".repeat(32) }]) {
    const altered = { ...complete, history: [{ ...history[0], ...change }, ...history.slice(1)] };
    assert.ok(matchesTimeline(altered, report));
    assert.ok(!matchesReviewReceipt(altered, report, before, request));
  }
  const wrongPosition = {
    ...complete,
    history: [
      history[0],
      history[1],
      { ...history[2], requestId: "f".repeat(32) },
      history[3],
      { ...history[4], requestId: request.requestId },
    ],
  };
  assert.ok(!matchesReviewReceipt(wrongPosition, report, before, request));
  assert.ok(!matchesReviewReceipt({ ...complete, status: "returned" }, report, before, request));
});

type PanelState = ReturnType<typeof useReview>;
function panel(role: Role, data: Report, fields: Partial<PanelState>) {
  const noop = () => undefined;
  const review: PanelState = {
    note: "",
    setNote: noop,
    action: undefined,
    setAction: noop,
    submit: noop,
    busy: false,
    failure: undefined,
    recover: noop,
    uncertain: undefined,
    notice: undefined,
    dirty: false,
    ...fields,
  };
  return renderToStaticMarkup(createElement(ReviewPanel, { role, report: data, review, refresh: noop }));
}

test("旧服务、摘要异常和读取失败分别提示，均不开放写入", () => {
  const old = panel("reviewer", { ...report, review: undefined }, {});
  const inconsistent = panel("reviewer", { ...report, review: null }, {});
  const failed = panel("reviewer", report, { error: "记录不完整" });
  assert.match(old, /暂不支持复核/);
  assert.match(inconsistent, /已暂停复核/);
  assert.match(failed, /记录不完整/);
  for (const html of [old, inconsistent, failed]) assert.doesNotMatch(html, /待复核|<textarea/);
});

test("按阶段显示可用操作，管理者和已复核记录只读，多轮意见最新在前", () => {
  const pending = panel("reviewer", report, { timeline: timeline(0) });
  for (const html of [pending, panel("operator", report, { timeline: timeline(0) })]) {
    assert.match(html, /待复核/);
    assert.doesNotMatch(html, /复核 V0|北京时间|尚无复核记录|等待审核员复核|<ol/);
    assert.match(html, /复核与补充不改原表，通过不代表异常已整改或销号/);
  }
  assert.match(pending, /退回补充/);
  assert.match(pending, /复核通过/);
  const resubmitted = panel("reviewer", report, { timeline: timeline(2) });
  assert.match(resubmitted, /待复核.*复核 V2 · 北京时间.*<time.*第一项有异常.*请说明第一项/);
  assert.match(panel("operator", report, { timeline: timeline(1) }), /补充说明（必填）/);
  for (const [role, version] of [
    ["operator", 0],
    ["manager", 0],
    ["manager", 1],
    ["reviewer", 1],
    ["reviewer", 5],
  ] as const) {
    assert.doesNotMatch(panel(role, report, { timeline: timeline(version) }), /<textarea|<button/);
  }
  const final = panel("manager", report, { timeline: timeline(5) });
  assert.match(final, /已复核/);
  assert.match(final, /第 3 轮/);
  assert.match(final, /审核员/);
  assert.match(final, /运行员/);
  assert.ok(final.indexOf("已补充") < final.indexOf("请说明第一项"));
});

test("确认可返回编辑，错回执只允许按原号核对，版本冲突要求刷新", () => {
  const current = timeline(2);
  const note = "虚构说明";
  const uncertain = reviewRequest(current, "reviewer", "return", note);
  const confirm = panel("reviewer", report, { timeline: current, action: "return", note });
  assert.match(confirm, /返回编辑/);
  assert.match(confirm, /确认退回/);
  const lost = panel("reviewer", report, { timeline: current, note, uncertain });
  assert.match(lost, /按请求号核对/);
  assert.ok(lost.includes(uncertain.requestId));
  const conflict = panel("reviewer", report, {
    timeline: current,
    note,
    failure: { conflict: true, message: "版本冲突" },
  });
  assert.match(conflict, /关闭并刷新/);
  for (const html of [lost, conflict]) {
    assert.match(html, /readOnly/i);
    assert.match(html, /虚构说明/);
    assert.doesNotMatch(html, /<button[^>]*>退回补充|<button[^>]*>复核通过/);
  }
});
