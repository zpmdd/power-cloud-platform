import { matchesReceipt, matchesReport, type Report, sameSavedRecord } from "../src/app/dashboard/checklists/report";
import assert from "node:assert/strict";
import test from "node:test";

const item = {
  id: "one",
  categoryId: "docs",
  category: "虚构资料",
  name: "交接",
  categoryVersion: 1,
  version: 2,
  result: "",
  note: "",
};
const template: Report = {
  stationId: "S1",
  id: null,
  project: "虚构项目部",
  month: "2026-11",
  status: "pending",
  version: 0,
  templateVersion: 5,
  updatedAt: null,
  submittedAt: null,
  total: 2,
  filled: 0,
  issues: 0,
  items: [item, { ...item, id: "two", name: "归档" }],
};
const at = "2026-11-03T12:30:00+08:00";
const draft: Report = {
  ...template,
  id: "fictional-report",
  status: "draft",
  version: 1,
  filled: 1,
  issues: 1,
  updatedAt: at,
  items: [{ ...item, result: "issue", note: "待补" }, template.items[1]],
};
const submitted: Report = {
  ...draft,
  version: 2,
  status: "submitted",
  filled: 2,
  submittedAt: at,
  items: [draft.items[0], { ...template.items[1], result: "ok" }],
};

test("月检按本站月份和所选单号识别，待填表不能携带历史答案", () => {
  const query = { month: template.month };
  assert.ok(matchesReport(template, "S1", query));
  assert.ok(matchesReport(draft, "S1", { reportId: "fictional-report" }));
  assert.ok(!matchesReport(template, "S2", query));
  assert.ok(!matchesReport(draft, "S1", { reportId: "other" }));
  assert.ok(!matchesReport(draft, "S1", { month: "2026-12" }));
  assert.ok(!matchesReport({ ...template, items: draft.items, filled: 1, issues: 1 }, "S1", query));
  assert.ok(!matchesReport({ ...template, items: [item, item] }, "S1", query));
  assert.ok(!matchesReport(null, "S1", query));
});

test("首存回执与按月重读必须是同一单号和时刻，旧服务可省略创建时间", () => {
  const utc = "2026-11-03T04:30:00Z";
  const earlier = "2001-01-01T12:00:00+08:00";
  const original = { ...draft, createdAt: at };
  assert.ok(sameSavedRecord(original, { ...draft, updatedAt: utc }));
  assert.ok(!sameSavedRecord(original, { ...draft, updatedAt: earlier }));
  assert.ok(!sameSavedRecord(original, { ...draft, id: "another" }));
  assert.ok(matchesReceipt({ ...draft, createdAt: utc }, template, draft.items, "save"));
  assert.ok(!matchesReceipt({ ...original, updatedAt: earlier }, template, draft.items, "save"));
  assert.ok(!matchesReceipt({ ...draft, createdAt: earlier }, template, draft.items, "save"));
  assert.ok(!matchesReceipt({ ...draft, updatedAt: "2026-11-03" }, template, draft.items, "save"));
  assert.ok(!matchesReceipt({ ...draft, updatedAt: "2026-02-30T10:00:00Z" }, template, draft.items, "save"));
  assert.ok(!matchesReceipt({ ...submitted, createdAt: earlier }, original, submitted.items, "submit"));
  assert.ok(
    !matchesReceipt({ ...submitted, updatedAt: earlier, submittedAt: earlier }, draft, submitted.items, "submit"),
  );
  assert.ok(matchesReceipt({ ...submitted, submittedAt: utc }, draft, submitted.items, "submit"));
});

test("首次保存核对项目、版本、状态、汇总和服务端去除首尾空白后的备注", () => {
  const expected = [{ ...draft.items[0], note: "　 待补 \n" }, draft.items[1]];
  assert.ok(matchesReceipt(draft, template, expected, "save"));
  assert.ok(matchesReceipt({ ...submitted, version: 1 }, template, submitted.items, "submit"));
  assert.ok(!matchesReceipt(draft, template, expected, "submit"));
  const invalid: Partial<Report>[] = [
    { stationId: "S2" },
    { id: null },
    { id: "" },
    { month: "2026-10" },
    { project: "另一虚构项目部" },
    { version: 2 },
    { templateVersion: 6 },
    { filled: 2 },
    { total: 3 },
    { issues: 0 },
    { submittedAt: at },
    { updatedAt: null },
  ];
  for (const change of invalid)
    assert.ok(!matchesReceipt({ ...draft, ...change }, template, expected, "save"), JSON.stringify(change));
});

test("续填提交须保留未改动的异常项，不能混用旧版、另一张表或同名检查项", () => {
  const accept = (receipt: Report) => matchesReceipt(receipt, draft, submitted.items, "submit");
  assert.ok(accept(submitted));
  assert.ok(accept({ ...submitted, items: [...submitted.items].reverse() }));
  assert.ok(!accept({ ...submitted, id: "another" }));
  assert.ok(!accept({ ...submitted, version: 1 }));
  assert.ok(!accept({ ...submitted, submittedAt: null }));
  assert.ok(!accept({ ...submitted, items: [...draft.items], filled: 1 }));
  for (const change of [
    { id: "other" },
    { name: "另一个项目" },
    { categoryId: "other" },
    { categoryVersion: 2 },
    { version: 3 },
    { note: "" },
    { result: "ok" },
  ]) {
    assert.ok(!accept({ ...submitted, items: [{ ...draft.items[0], ...change }, submitted.items[1]] }));
  }
});
