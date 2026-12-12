import type { Tool, ToolDetail } from "../src/app/dashboard/equipment/records";
import {
  type LoanRow,
  loanRequest,
  matchesReceipt,
  validLoan,
  validRecords,
} from "../src/app/dashboard/equipment/tool-loan";
import assert from "node:assert/strict";
import test from "node:test";

const asOf = "2028-02-28";
const at = "2028-02-28T23:59:59+08:00";
const borrower = "虚构甲";
const loanId = "a".repeat(32);
const note = "虚构领用";
const movement = { action: "borrow" as const, loanId, borrower, note };
const fields = {
  project: "虚构项目",
  code: "DEMO-A",
  name: "虚构示例",
  model: "",
  serialNumber: "",
  location: "",
  status: "stored" as const,
  remarks: "",
  cycleMonths: 1,
  lastCheckDate: "2028-01-31",
  nextCheckDate: "2028-02-29",
};
const tool: Tool = {
  ...fields,
  id: "virtual-tool",
  stationId: "S1",
  version: 1,
  daysRemaining: 1,
  dueStatus: "soon",
  loan: { asOf, state: "ready", reason: "" },
};
const revision = { ...fields, role: "operator" as const, version: 1, at };
const loan = { state: "borrowed" as const, loanId, borrower, borrowedAt: at, asOf, reason: "已领用，请先归还" };
const borrowed: ToolDetail = {
  ...tool,
  version: 2,
  loan,
  history: [revision, { ...revision, version: 2, movement }],
};

test("虚构领用只提交本站运行员所见版本和输入，旧服务、日期边界及跨站不可提交", () => {
  const request = (item: Tool) => loanRequest(item, "operator", "S1", " 虚构甲 ", " 虚构领用 ");
  assert.deepEqual(request(tool), { action: "borrow", version: 1, borrower, note });
  assert.equal(loanRequest(tool, "operator", "S2", borrower, note), null);
  assert.equal(loanRequest(tool, "operator", "S1", " ", note), null);
  assert.equal(loanRequest(tool, "operator", "S1", borrower.repeat(20), note), null);
  assert.equal(loanRequest(tool, "operator", "S1", borrower, note.repeat(100)), null);
  assert.equal(validLoan(tool, "2028-02-29"), false);
  for (const override of [
    { loan: undefined },
    { loan: { state: "blocked", asOf, reason: "今日到期" } },
    { status: "testing" },
    { status: "retired" },
    { nextCheckDate: asOf },
    { nextCheckDate: "2028-02-27" },
    { nextCheckDate: "2028-02-30" },
    { lastCheckDate: null },
    { lastCheckDate: "2028-03-01" },
    { dueStatus: "overdue" },
    { version: 0 },
  ] satisfies Partial<Tool>[])
    assert.equal(request({ ...tool, ...override }), null);
  for (const role of ["reviewer", "manager"] as const) {
    assert.equal(loanRequest(tool, role, "S1", borrower, note), null);
    assert.equal(loanRequest(borrowed, role, "S1", "", ""), null);
  }
});

test("领用回执校验台账归属、原资料、动作和递增版本", () => {
  const request = loanRequest(tool, "operator", "S1", borrower, note);
  assert.ok(request);
  assert.equal(matchesReceipt(tool, request, borrowed), true);
  assert.equal(matchesReceipt(tool, request, null), false);
  for (const patch of [
    { id: "another" },
    { stationId: "S2" },
    { version: 3 },
    { code: "DEMO-B" },
    { history: [] },
    { loan: { ...loan, borrower: "虚构乙" } },
    { loan: { ...loan, loanId: "b".repeat(32) } },
    { history: [revision, { ...revision, version: 2, movement: { ...movement, note: "" } }] },
  ] satisfies Partial<ToolDetail>[])
    assert.equal(matchesReceipt(tool, request, { ...borrowed, ...patch }), false);
});

test("跨日后即使逾期仍可按原领用号归还，不能替换对象或直接再领", () => {
  const day = "2028-03-01";
  const overdue: ToolDetail = {
    ...borrowed,
    dueStatus: "overdue",
    daysRemaining: -1,
    loan: { ...loan, asOf: day },
  };
  const request = loanRequest(overdue, "operator", "S1", "虚构乙", "");
  assert.ok(request);
  assert.deepEqual(request, { action: "return", version: 2, loanId, note: "" });
  const back = {
    ...revision,
    version: 3,
    at: "2028-03-01T00:00:00+08:00",
    movement: { action: "return" as const, borrower, loanId, note: "" },
  };
  const saved: ToolDetail = {
    ...overdue,
    version: 3,
    history: [...overdue.history, back],
    loan: { state: "blocked", asOf: day, reason: "校验已逾期，不能领用" },
  };
  assert.equal(matchesReceipt(overdue, request, saved), true);
  assert.equal(matchesReceipt(overdue, request, { ...saved, loan: overdue.loan }), false);
  assert.equal(
    matchesReceipt(overdue, request, {
      ...saved,
      history: [...overdue.history, { ...back, movement: { ...back.movement, loanId: "another" } }],
    }),
    false,
  );
  assert.equal(loanRequest(saved, "operator", "S1", borrower, ""), null);
});

test("领还查询允许空态和同号异版，拒绝串站、重复版本、动作不符与异常日期", () => {
  const row: LoanRow = { ...fields, stationId: "S1", toolId: tool.id, at, version: 2, ...movement };
  const accepts = (items: LoanRow[], action = "") => validRecords({ stationId: "S1", items }, "S1", action);
  assert.equal(accepts([]), true);
  assert.equal(accepts([row], "borrow"), true);
  assert.equal(accepts([{ ...row, action: "return", version: 3 }, row]), true);
  assert.equal(accepts([row, row]), false);
  assert.equal(accepts([row], "return"), false);
  assert.equal(accepts([{ ...row, stationId: "S2" }]), false);
  assert.equal(accepts([{ ...row, at: "2028-02-30T12:00:00+08:00" }]), false);
  assert.equal(validRecords({ stationId: "S2", items: [] }, "S1", ""), false);
  assert.equal(validRecords(null, "S1", ""), false);
});
