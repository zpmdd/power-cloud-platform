import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { DepartmentImpact } from "../src/app/dashboard/organization/department-impact";
import {
  canEditDepartments,
  checkDepartment,
  departmentForm,
  departmentMembers,
  disableReasons,
  movedTree,
  parentOptions,
  validTree,
} from "../src/app/dashboard/organization/department-model";
import {
  type DepartmentReceipt,
  matchesDepartmentDirectory,
  matchesDepartmentHistory,
  matchesDepartmentPreview,
} from "../src/app/dashboard/organization/department-receipt";
import type { Adjustment } from "../src/app/dashboard/organization/history-model";
import {
  type Department,
  type DepartmentPreview,
  type Impact,
  members,
} from "../src/app/dashboard/organization/organization";
import assert from "node:assert/strict";
import test from "node:test";

const root: Department = { id: "S1-HQ", parentId: null, name: "虚构中心", code: "HQ", kind: "中心", enabled: true };
const left = { ...root, id: "S1-A", parentId: root.id, name: "示例一部", code: "LEFT", kind: "部门" };
const right = { ...left, id: "S1-B", name: "示例二部", code: "RIGHT" };
const team = { ...left, id: "S1-T", parentId: left.id, name: "虚构班组", code: "TEAM", kind: "班组" };
const child = { ...team, id: "S1-C", name: "虚构下级", code: "CHILD", parentId: team.id };
const off = { ...team, id: "S1-D", name: "虚构筹备", code: "OFF", parentId: right.id, enabled: false };
const person = {
  id: "S1-U",
  name: "虚构成员",
  enabled: false,
  primaryDepartmentId: child.id,
  otherDepartmentIds: [right.id],
  roleIds: [],
};
const old = { roleIds: [], sourceIds: [left.id], permissions: [], reason: "档案已停用" };
const changed = { ...old, sourceIds: [] };
const original: Impact = {
  userId: person.id,
  pending: false,
  before: old,
  after: old,
  change: "unchanged",
  addedPermissions: [],
  removedPermissions: [],
};
const data: DepartmentReceipt = {
  stationId: "S1",
  version: 4,
  applied: false,
  departmentEditing: true,
  departments: [root, left, team, child, right, off],
  users: [person],
  ownerDepartmentId: left.id,
  roles: [],
  menus: [],
  draft: null,
  savedAt: null,
  baseline: { departmentIds: [left.id], roleIds: [], userIds: [] },
  preview: {
    stationId: "S1",
    version: 4,
    applied: false,
    users: [original],
    departmentSources: {
      [root.id]: [],
      [left.id]: [left.id],
      [right.id]: [],
      [team.id]: [left.id],
      [child.id]: [left.id],
      [off.id]: [],
    },
    counts: { added: 0, removed: 0, changed: 0, unchanged: 1 },
  },
};
const after = { ...team, parentId: right.id, code: "OTHER" };
const body = departmentForm(4, after);
const trial: DepartmentPreview = {
  stationId: "S1",
  version: 4,
  applied: false,
  created: false,
  departmentId: team.id,
  before: team,
  after,
  users: [{ ...original, after: changed }],
};
const next: DepartmentReceipt = {
  ...data,
  departments: [root, left, right, off, after, child],
  version: 5,
  preview: {
    ...data.preview,
    version: 5,
    users: [{ ...original, before: changed, after: changed }],
    departmentSources: { ...data.preview.departmentSources, [team.id]: [], [child.id]: [] },
  },
};

test("旧服务、跨站、只读角色和未处理授权草案均不允许维护", () => {
  assert.ok(canEditDepartments(data, "S1", "operator"));
  assert.ok(!canEditDepartments({ ...data, departmentEditing: undefined }, "S1", "operator"));
  assert.ok(!canEditDepartments(data, "S1", "operator", true));
  assert.ok(!canEditDepartments(data, "S2", "operator"));
  assert.ok(!canEditDepartments(data, "S1", "reviewer"));
  assert.ok(!canEditDepartments(data, "S1", "manager"));
});

test("唯一根、父先子后、站点和重复编号校验，历史停用上级不遮住子部门", () => {
  assert.ok(validTree(data.departments, "S1"));
  assert.ok(validTree([root, { ...left, enabled: false }, team], "S1"));
  for (const rows of [
    [],
    [root, root],
    [root, { ...left, parentId: null }],
    [root, team, left],
    [root, { ...left, id: "S2-A" }],
    [root, null],
  ]) {
    assert.equal(validTree(rows, "S1"), false);
  }
});

test("整支移动排除自身、所有下级、停用和外站上级，根不可改", () => {
  assert.deepEqual(parentOptions(data.departments, left), [root, right]);
  for (const parentId of [left.id, team.id, child.id, off.id, "", "S2-B"]) {
    assert.match(checkDepartment(data, { ...departmentForm(4, left), parentId }, left).error, /上级/);
  }
  assert.match(checkDepartment(data, departmentForm(4, root), root).error, /根部门/);
  assert.match(checkDepartment(data, { ...body, version: 3 }, team).error, /更新/);
  assert.match(checkDepartment(data, departmentForm(4, team), team).error, /尚未修改/);
});

test("名称按同级查重，编码统一大写且含停用占用，沿用原码可调整其它字段", () => {
  const form = { ...body, code: " new_code-1 ", name: " 虚构班组 " };
  const result = checkDepartment(data, form);
  assert.equal(result.error, "");
  assert.deepEqual(result.body, { ...body, code: "NEW_CODE-1" });
  assert.match(checkDepartment(data, { ...form, parentId: left.id }).error, /同名/);
  assert.match(checkDepartment(data, { ...form, name: off.name }, team).error, /同名/);
  assert.equal(checkDepartment(data, { ...form, code: team.code }, team).error, "");
  for (const code of ["OFF", " left ", "0x", " ", "A.".repeat(3), "a".repeat(33), "ß"]) {
    assert.match(checkDepartment(data, { ...form, code }).error, /编码/);
  }
  for (const name of [" ", "虚构\u200b名称", "云".repeat(25)])
    assert.match(checkDepartment(data, { ...form, name }).error, /名称/);
  assert.equal(checkDepartment(data, { ...form, name: "🌥".repeat(24) }).error, "");
});

test("停用拦截子级、主兼职含停用人员、管理部门、范围与基准或草案，未引用叶可启停", () => {
  assert.deepEqual(disableReasons(data, left.id), ["下级部门", "本站管理部门", "样例基准"]);
  const role = {
    id: "S1-R",
    name: "虚构岗位",
    code: "ROLE",
    scope: "CUSTOM" as const,
    departmentIds: [child.id],
    assignable: true,
    createdAt: "",
    permissions: [],
  };
  const linked = { ...data, roles: [role], draft: { ...data.baseline, departmentIds: [child.id] } };
  assert.deepEqual(disableReasons(linked, child.id), ["主职或兼职档案（含停用档案）", "角色范围", "已保存授权草案"]);
  assert.ok(disableReasons(data, right.id).some((text) => text.includes("兼职")));
  assert.match(checkDepartment(data, { ...departmentForm(4, child), enabled: false }, child).error, /停用/);
  assert.equal(checkDepartment(data, { ...departmentForm(4, off), enabled: true }, off).error, "");
  assert.equal(
    checkDepartment({ ...data, users: [] }, { ...departmentForm(4, child), enabled: false }, child).error,
    "",
  );
});

test("移动前后按编号去重，试算真实组件显示下级、路径和仅来源改变的成员", () => {
  const branch = movedTree(data, after);
  assert.deepEqual(branch.children, [child]);
  const counts = departmentMembers({ ...data, departments: branch.rows });
  for (const row of next.departments) assert.equal(counts.get(row.id)?.size, members(next, row.id).length);
  assert.equal(counts.get(right.id)?.size, 1);
  const html = renderToStaticMarkup(createElement(DepartmentImpact, { data, trial }));
  for (const text of [
    "示例一部（S1-A）",
    "示例二部（S1-B）",
    "成员 1 → 0 人",
    "虚构下级（S1-C）",
    "兼职",
    "来源 · 无",
    "虚构成员（S1-U）",
    "档案已停用",
  ])
    assert.ok(html.includes(text), text);
});

test("试算绑定旧部门、变更内容、本站版本和真实影响行，拒绝重复或错站记录", () => {
  assert.ok(matchesDepartmentPreview(data, body, team, trial));
  const row = trial.users[0];
  for (const value of [
    null,
    { ...trial, stationId: "S2" },
    { ...trial, version: 5 },
    { ...trial, before: after },
    { ...trial, after: team },
    { ...trial, departmentId: child.id },
    { ...trial, created: true },
    { ...trial, users: [row, row] },
    { ...trial, users: [{ ...row, userId: "S2-U" }] },
    { ...trial, users: [{ ...row, after: { ...changed, sourceIds: ["S2-X"] } }] },
    { ...trial, users: [{ ...row, before: changed }] },
  ]) {
    assert.equal(matchesDepartmentPreview(data, body, team, value), false);
  }
});

test("保存和重读均核对站、单次版本、完整子树、原有草案和实际试算结果", () => {
  assert.ok(matchesDepartmentDirectory(data, trial, next, true));
  assert.ok(matchesDepartmentDirectory(data, trial, next, false));
  for (const bad of [
    null,
    { ...next, stationId: "S2" },
    { ...next, version: 6 },
    { ...next, createdDepartmentId: team.id },
    { ...next, departments: data.departments },
    { ...next, departments: [...next.departments, child] },
    { ...next, draft: data.baseline },
    { ...next, savedAt: "2027-01-01" },
    { ...next, users: [] },
    { ...next, preview: { ...next.preview, users: [original] } },
    { ...next, preview: { ...next.preview, counts: { ...next.preview.counts, added: 5 } } },
    {
      ...next,
      preview: { ...next.preview, departmentSources: { ...next.preview.departmentSources, [child.id]: ["S2-OTHER"] } },
    },
    { ...next, preview: { ...next.preview, stationId: "S2" } },
    { ...next, preview: { ...next.preview, version: 4 } },
  ]) {
    assert.equal(matchesDepartmentDirectory(data, trial, bad, true), false);
  }
});

test("新增按版本分配独立编号，只在保存回执携带创建号，重读历史须精确对应", () => {
  const created = { ...after, id: "S1-DV5" };
  const result = { ...trial, departmentId: created.id, created: true, users: [], before: null, after: created };
  assert.ok(matchesDepartmentPreview(data, body, undefined, result));
  assert.ok(!matchesDepartmentPreview(data, body, undefined, { ...result, departmentId: "S1-DV4" }));
  const fresh = {
    ...data,
    version: 5,
    departments: [...data.departments, created],
    preview: {
      ...data.preview,
      version: 5,
      departmentSources: { ...data.preview.departmentSources, [created.id]: [] },
    },
  };
  assert.ok(matchesDepartmentDirectory(data, result, { ...fresh, createdDepartmentId: created.id }, true));
  assert.ok(matchesDepartmentDirectory(data, result, fresh, false));
  assert.ok(!matchesDepartmentDirectory(data, result, fresh, true));
  const history: Adjustment = {
    stationId: "S1",
    subjectId: created.id,
    version: 5,
    at: "2027-01-01",
    applied: false,
    kind: "department",
    created: true,
    before: null,
    after: created,
    impact: result,
    labels: {},
  };
  assert.ok(matchesDepartmentHistory([history], result));
  for (const rows of [
    [],
    [history, history],
    [{ ...history, stationId: "S2" }],
    [{ ...history, version: 6 }],
    [{ ...history, after: { ...created, name: "虚构同编号异名" } }],
  ])
    assert.ok(!matchesDepartmentHistory(rows, result));
});
