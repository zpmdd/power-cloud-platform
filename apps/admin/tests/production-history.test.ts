import { listCsv } from "../src/app/dashboard/production/list-export";
import {
  type Criteria,
  changeTask,
  hasTaskHistory,
  noProject,
  type ProductionTask,
  projectName,
  reschedule,
  reviewTasks,
  type Schedule,
  taskQuery,
} from "../src/app/dashboard/production/production";
import assert from "node:assert/strict";
import test from "node:test";

const station = { id: "S1", name: "虚构一站", capacityMW: 12 };
const first = { startDate: "2028-01-30", endDate: "2028-02-01" };
const second = { startDate: "2028-02-29", endDate: "2028-03-01" };
const third = { startDate: "2028-03-11", endDate: "2028-03-12" };
const assignment = { action: "assign", role: "operator", at: "2028-01-10T10:00:00+08:00", note: "虚构资料" } as const;
const moved = { ...assignment, action: "reschedule", before: first, after: second } as const;
const movedAgain = { ...moved, before: second, after: third };
const sent = { ...assignment, action: "submit", itemResults: { note: "虚构资料" } } as const;
const returned = { ...assignment, action: "return", role: "reviewer" } as const;
const archived = { ...returned, action: "archive" } as const;

function task(
  history: ProductionTask["history"],
  status: ProductionTask["status"],
  dates: Schedule = first,
): ProductionTask {
  return {
    stationId: station.id,
    id: "example",
    title: "汇总虚构记录",
    category: "资料整理",
    cycle: "每月",
    planId: "plan",
    planName: "虚构方案",
    items: [{ id: "note", label: "虚构备注", type: "text" }],
    result: history.some((entry) => entry.action === "submit") ? sent.note : "",
    itemResults: history.some((entry) => entry.action === "submit") ? sent.itemResults : {},
    ...dates,
    history,
    status,
    version: history.length,
  };
}

test("无可选快照的旧单、预审下达、连续调期和退回重提均可核实", () => {
  assert.ok(hasTaskHistory(task([assignment], "assigned")));
  assert.ok(hasTaskHistory(task([{ ...assignment, role: "reviewer" }, sent], "submitted")));
  const history = [assignment, moved, movedAgain, sent, returned, sent, archived];
  assert.ok(hasTaskHistory(task(history, "archived", third)));
  assert.ok(hasTaskHistory(task([assignment, sent, returned], "returned")));
});

test("调期事件缺步、日期不衔接或与当前计划不一致时只读", () => {
  const complete = task([assignment, moved, movedAgain], "assigned", third);
  assert.ok(hasTaskHistory(complete));
  assert.equal(hasTaskHistory({ ...complete, history: [assignment, movedAgain] }), false);
  assert.equal(hasTaskHistory({ ...complete, ...second }), false);
  for (const change of [
    { before: first },
    { after: second },
    { after: { ...third, startDate: "2028-02-30" } },
    { after: { ...third, startDate: "2028-03-13" } },
  ]) {
    const last = { ...movedAgain, ...change };
    assert.equal(hasTaskHistory(task([assignment, moved, last], "assigned", last.after)), false);
  }
});

test("历史为空、角色不符、动作乱序或状态不符均不能继续流转", () => {
  const old = task([assignment], "assigned");
  for (const history of [null, undefined, [null]]) {
    assert.equal(hasTaskHistory({ ...old, history }), false);
  }
  for (const row of [
    task([], "assigned"),
    task([{ ...assignment, role: "manager" }], "assigned"),
    task([{ ...assignment, at: "2028-01-10" }], "assigned"),
    task([assignment, { ...moved, role: "reviewer" }], "assigned", second),
    task([assignment, { ...sent, role: "reviewer" }], "submitted"),
    task([assignment, sent, { ...returned, role: "operator" }], "returned"),
    task([assignment, sent, moved], "assigned", second),
    task([assignment, returned, sent], "submitted"),
    task([assignment, sent, archived, sent], "submitted"),
    task([assignment, sent], "archived"),
  ])
    assert.equal(hasTaskHistory(row), false);
});

test("缺步单在调期、填报和混批审核发出请求前即被拦截", () => {
  const signal = AbortSignal.abort();
  const incomplete = { ...task([assignment, movedAgain], "assigned", third), version: 3 };
  const valid = task([assignment, sent], "submitted");
  const missing = { ...valid, id: "missing", history: [assignment] };
  const error = { status: 409, message: /仅可查看/ };
  assert.throws(() => reschedule(signal, "operator", incomplete, second, "虚构调期"), error);
  assert.throws(
    () => changeTask(signal, "operator", incomplete, { action: "submit", note: "虚构资料", itemResults: {} }),
    error,
  );
  assert.throws(
    () => reviewTasks(signal, "reviewer", station.id, [valid, missing], { action: "archive", note: "" }),
    error,
  );
});

test("项目部缺值统一显示未记录，真实名称的首尾及内部空格保留", () => {
  const raw = "  虚构  一部  ";
  const sample = task([assignment], "assigned");
  const rows = [sample, { ...sample, project: "" }, { ...sample, project: " \t　 " }, { ...sample, project: raw }];
  assert.equal(projectName({ project: null }), noProject);
  assert.deepEqual(rows.map(projectName), [noProject, noProject, noProject, raw]);
  const missing = rows.filter((row) => projectName(row) === noProject);
  assert.equal(missing.length, 3);
  const csv = listCsv(station, [
    ...rows,
    { ...sample, history: [], taskId: null, note: "", planVersion: 1, status: "pending", project: " " },
  ]);
  assert.deepEqual(
    csv
      .split("\r\n")
      .slice(1, -1)
      .map((line) => line.split(",")[2]),
    ['"未记录"', '"未记录"', '"未记录"', `"${raw}"`, '"未记录"'],
  );
  assert.equal(rows[1].project, "");
});

test("未记录和服务端会裁剪的项目部留在本页精确匹配", () => {
  const filters: Criteria = {
    planId: "",
    project: noProject,
    category: "",
    year: "",
    month: "",
    status: "assigned",
    q: "",
  };
  assert.equal(taskQuery(filters, true), "status=assigned");
  assert.equal(taskQuery({ ...filters, project: " 虚构  一部 " }, true), "status=assigned");
  const named = { ...filters, project: "虚构  一部" };
  assert.equal(taskQuery(named, false), "status=assigned");
  assert.equal(new URLSearchParams(taskQuery(named, true)).get("project"), named.project);
});
