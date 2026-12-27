import type { ApprovalRequest } from "../src/app/dashboard/production/preapproval";
import type { ProductionTask } from "../src/app/dashboard/production/production";
import { executionOrigins } from "../src/app/dashboard/production/task-origin";
import assert from "node:assert/strict";
import test from "node:test";

const stationId = "sample-station";
const at = "2027-01-01T10:00:00+08:00";
const dates = { startDate: "2027-01-02", endDate: "2027-01-03" };
const snapshot = {
  ...dates,
  project: "虚构项目",
  planId: "sample-plan",
  planName: "虚构计划",
  planVersion: 1,
  title: "虚构任务",
  category: "虚构类别",
  cycle: "每月",
  items: [{ id: "item", label: "虚构记录", type: "text" as const }],
};
const sent = { ...snapshot, note: "虚构说明", status: "pending", version: 1, taskId: null } as const;
const issued = { ...snapshot, status: "approved", version: 2, taskId: "sample-issued" } as const;
const request: ApprovalRequest = {
  ...issued,
  stationId,
  id: "sample-request",
  note: sent.note,
  history: [
    { ...sent, action: "submit", role: "operator", at: "2027-01-01T09:00:00+08:00" },
    { ...issued, action: "approve", role: "reviewer", note: "", at },
  ],
};
const assignment = {
  action: "assign",
  at,
  project: snapshot.project,
  planVersion: snapshot.planVersion,
  note: snapshot.planName,
} as const;
const direct: ProductionTask = {
  ...snapshot,
  stationId,
  id: "sample-direct",
  version: 1,
  status: "assigned",
  result: "",
  itemResults: {},
  history: [{ ...assignment, role: "operator" }],
};
const linked: ProductionTask = {
  ...direct,
  id: issued.taskId,
  approvalRequestId: request.id,
  history: [{ ...assignment, role: "reviewer", approvalRequestId: request.id }],
};

test("同名同日工单保留待填报，审核通过只筛出有原预审记录的工单", () => {
  const rows = [direct, linked];
  const origins = executionOrigins(stationId, rows, [request]);
  assert.deepEqual(
    rows.filter((task) => origins.has(task)),
    [linked],
  );
  assert.deepEqual(origins.get(linked), { version: 2, at });
  assert.deepEqual(
    rows.map((task) => task.status),
    ["assigned", "assigned"],
  );
});

test("调期后按原计划关联预审来源，当前工单仍显示已退回", () => {
  const after = { ...dates, endDate: "2027-01-04" };
  const result = "虚构执行记录";
  const itemResults = { item: result };
  const task: ProductionTask = {
    ...linked,
    ...after,
    version: 4,
    status: "returned",
    result,
    itemResults,
    history: [
      ...linked.history,
      {
        action: "reschedule",
        role: "operator",
        before: dates,
        after,
        note: "虚构调期",
        at: "2027-01-01T11:00:00+08:00",
      },
      { action: "submit", role: "operator", note: result, itemResults, at: "2027-01-02T09:00:00+08:00" },
      { action: "return", role: "reviewer", note: "虚构补充说明", at: "2027-01-02T10:00:00+08:00" },
    ],
  };
  assert.deepEqual(executionOrigins(stationId, [task], [request]).get(task), { version: 2, at });
  assert.equal(task.status, "returned");
});
