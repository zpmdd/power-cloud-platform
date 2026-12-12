import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { checkDepartment, DepartmentNotice, mayFill, readDepartment } from "../src/app/dashboard/checklists/department";
import type { Report } from "../src/app/dashboard/checklists/report";
import { sourceDigest } from "../src/app/dashboard/checklists/review";
import assert from "node:assert/strict";
import test from "node:test";

const template: Report = {
  stationId: "T123456789abc",
  id: null,
  project: "虚构项目部",
  month: "2027-01",
  status: "pending",
  version: 0,
  templateVersion: 1,
  updatedAt: null,
  submittedAt: null,
  total: 1,
  filled: 0,
  issues: 0,
  items: [
    {
      id: "a",
      name: "示例检查",
      version: 1,
      category: "虚构类别",
      categoryId: "b",
      categoryVersion: 1,
      result: "",
      note: "",
    },
  ],
};
const shared = {
  stationId: template.stationId,
  month: template.month,
  project: template.project,
  projectId: "PROJECT-S1",
  occupied: true,
};
const draft: Report = {
  ...template,
  id: "saved",
  status: "draft",
  version: 1,
  updatedAt: "2027-01-03T10:00:00+08:00",
};
function notice(check: ReturnType<typeof checkDepartment>) {
  return renderToStaticMarkup(createElement(DepartmentNotice, { check, refresh: () => undefined }));
}

test("展示服务器返回的项目部编号，同名项目部仍按各自占用状态决定能否新建", () => {
  const blocked = checkDepartment(shared, template);
  assert.equal(mayFill(template, "operator", blocked), false);
  const html = notice(blocked);
  assert.match(html, /项目部编号 PROJECT-S1/);
  assert.match(html, /不能重复填报/);
  assert.ok(!html.includes(template.stationId));
  const available = checkDepartment({ ...shared, projectId: "PROJECT-T123456789abc", occupied: false }, template);
  assert.match(notice(available), /PROJECT-T123456789abc/);
  assert.match(notice(available), /含草稿/);
  assert.ok(mayFill(template, "operator", available));
  for (const role of ["manager", "reviewer"] as const) assert.ok(!mayFill(template, role, available));
  assert.ok(!mayFill({ ...template, total: 0, items: [] }, "operator", available));
});

test("已有草稿仍可续填，原报告保持历史名称和签名，已提交不可编辑", async () => {
  const renamed = { ...shared, project: "新展示名（虚构）" };
  const check = checkDepartment(renamed, draft);
  assert.equal(check.state, "ready");
  assert.ok(mayFill(draft, "operator", check));
  assert.ok(!mayFill(draft, "reviewer", check));
  const submitted: Report = {
    ...draft,
    status: "submitted",
    submittedAt: draft.updatedAt,
    filled: 1,
    items: [{ ...draft.items[0], result: "ok" }],
  };
  const original = await sourceDigest(submitted);
  assert.ok(!mayFill(submitted, "operator", checkDepartment(renamed, submitted)));
  assert.equal(await sourceDigest(submitted), original);
  assert.equal(submitted.project, template.project);
  assert.equal(checkDepartment({ ...shared, occupied: false }, draft).state, "error");
});

test("错站、错月、缺失或错误的项目部回执阻止新建，可重新核对", () => {
  for (const data of [
    null,
    { ...shared, stationId: "S1" },
    { ...shared, month: "2027-02" },
    { ...shared, projectId: "" },
    { ...shared, projectId: "无效编号" },
    { ...shared, project: "其他虚构部" },
    { ...shared, occupied: undefined },
  ]) {
    const state = checkDepartment(data as typeof shared | null, template);
    assert.equal(state.state, "error");
    assert.ok(!mayFill(template, "operator", state));
    assert.match(notice(state), /重新核对/);
  }
  assert.ok(!mayFill(template, "operator", { state: "loading" }));
});

test("项目部预检只查本月，旧服务保留原填报，权限和服务错误不能误判为可新建", async (t) => {
  const signal = new AbortController().signal;
  let status = 404;
  const fetch = t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.ok(url.endsWith("/stations/T123456789abc/checklists/department?month=2027-01"));
    assert.equal(init.method, "GET");
    assert.equal(init.body, undefined);
    return Response.json(status === 200 ? shared : { error: "虚构错误" }, { status });
  });
  const legacy = await readDepartment(template, "operator", signal);
  assert.equal(legacy.state, "legacy");
  assert.ok(mayFill(template, "operator", legacy));
  assert.match(notice(legacy), /未提供项目部编号/);
  for (status of [403, 409, 503]) {
    const denied = await readDepartment(template, "operator", signal);
    assert.equal(denied.state, "error");
    assert.ok(!mayFill(template, "operator", denied));
  }
  status = 200;
  const current = await readDepartment(template, "operator", signal);
  assert.deepEqual(current, checkDepartment(shared, template));
  assert.equal(fetch.mock.callCount(), 5);
});
