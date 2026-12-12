import {
  type Adjustment,
  adjustmentType,
  describe,
  matches,
  validEntry,
} from "../src/app/dashboard/organization/history-model";
import { ancestry, type Department, type Impact, members } from "../src/app/dashboard/organization/organization";
import assert from "node:assert/strict";
import test from "node:test";

const before = { id: "S1-FIELD", name: "示例班组", code: "FIELD", parentId: "S1-PRD", kind: "班组", enabled: true };
const after = { ...before, code: "TEAM", parentId: "S1-DATA" };
const removed: Impact = {
  userId: "S1-U03",
  change: "removed",
  pending: false,
  before: { sourceIds: ["S1-PRD"], roleIds: ["S1-R-VIEW"], permissions: ["station.read"], reason: "" },
  after: { sourceIds: [], roleIds: [], permissions: [], reason: "无部门授权" },
  addedPermissions: [],
  removedPermissions: ["station.read"],
};
const entry: Extract<Adjustment, { kind: "department" }> = {
  kind: "department",
  version: 5,
  at: "2027-01-02T08:00:00+08:00",
  stationId: "S1",
  applied: false,
  labels: { "S1-PRD": "同名示例部", "S1-DATA": "同名示例部", "S1-U03": "虚构成员" },
  subjectId: before.id,
  created: false,
  before,
  after,
  impact: {
    departmentId: before.id,
    stationId: "S1",
    version: 4,
    applied: false,
    created: false,
    before,
    after,
    users: [removed],
  },
};

test("调层历史采用保存时的上级名称和稳定编号，同名部门不合并", () => {
  assert.ok(validEntry(entry, "S1"));
  assert.equal(adjustmentType(entry), "revisedDepartment");
  assert.deepEqual(describe(entry), [
    ["类别编码", "FIELD", "TEAM"],
    ["上级部门", "同名示例部（S1-PRD）", "同名示例部（S1-DATA）"],
  ]);
  assert.equal(matches(entry, "department", "field", false), true);
  assert.equal(matches(entry, "revisedDepartment", "team", false), true);
  assert.equal(matches(entry, "newDepartment", "", false), false);
  assert.equal(matches(entry, "all", "s1-u03", true), true);
  assert.equal(matches(entry, "all", "s1-u0", true), false);
});

test("新增虚构部门的首次历史可以没有前值，不能冒用修订记录", () => {
  const created = {
    ...entry,
    created: true,
    before: null,
    impact: { ...entry.impact, created: true, before: null, users: [] },
  };
  assert.ok(validEntry(created, "S1"));
  assert.equal(adjustmentType(created), "newDepartment");
  assert.equal(describe(created).length, 5);
  assert.equal(validEntry({ ...created, created: false }, "S1"), false);
  assert.equal(validEntry({ ...created, before }, "S1"), false);
  assert.equal(validEntry({ ...entry, before: null }, "S1"), false);
});

test("部门历史拒绝错站、错版本、父级变更不一致和重复的影响行", () => {
  const { impact } = entry;
  assert.equal(validEntry(entry, "S2"), false);
  assert.equal(validEntry({ ...entry, applied: true }, "S1"), false);
  assert.equal(validEntry({ ...entry, subjectId: "S1-DATA" }, "S1"), false);
  for (const bad of [
    { ...impact, stationId: "S2" },
    { ...impact, version: 5 },
    { ...impact, departmentId: "S1-PRD" },
    { ...impact, before: { ...before, code: "TEAM" } },
    { ...impact, after: before },
    { ...impact, users: [removed, removed] },
    { ...impact, users: [{ ...removed, userId: "S2-U03" }] },
    { ...impact, users: [{ ...removed, before: { ...removed.before, sourceIds: ["S2-PRD"] } }] },
  ])
    assert.equal(validEntry({ ...entry, impact: bad }, "S1"), false);
});

test("人员历史只标保存时的主兼职部门，旧单仅给可核的编号", () => {
  const original = {
    id: removed.userId,
    enabled: true,
    name: "虚构成员",
    primaryDepartmentId: "S1-PRD",
    otherDepartmentIds: ["S1-FIELD"],
    roleIds: [],
  };
  const row: Adjustment = {
    kind: "user",
    subjectId: original.id,
    version: 6,
    stationId: "S1",
    applied: false,
    at: entry.at,
    labels: entry.labels,
    before: original,
    after: { ...original, primaryDepartmentId: "S1-DATA", otherDepartmentIds: [] },
    impact: { ...removed, stationId: "S1", applied: false, version: 5 },
  };
  assert.ok(validEntry(row, "S1"));
  assert.deepEqual(describe(row), [
    ["主部门", "同名示例部（S1-PRD）", "同名示例部（S1-DATA）"],
    ["兼职部门", "S1-FIELD（当时名称未记录）", "无"],
  ]);
  assert.equal(matches(row, "user", "s1-field", true), true);
});

test("父级顺序和主兼职成员随整棵子树移动，重复引用只计一次", () => {
  const root: Department = { ...before, id: "S1-HQ", parentId: null };
  const oldParent = { ...before, id: "S1-PRD", parentId: root.id };
  const newParent = { ...oldParent, id: "S1-DATA" };
  const leaf = { ...before, id: "S1-LEAF", parentId: before.id };
  const data = {
    departments: [root, oldParent, newParent, after, leaf],
    users: [
      {
        id: removed.userId,
        primaryDepartmentId: after.id,
        otherDepartmentIds: [leaf.id],
        name: "虚构成员",
        enabled: true,
        roleIds: [],
      },
    ],
  };
  assert.deepEqual(ancestry(data.departments, leaf), [root.id, newParent.id, after.id]);
  assert.equal(members(data, newParent.id).length, 1);
  assert.equal(members(data, oldParent.id).length, 0);
  const loop = { ...after, parentId: leaf.id };
  assert.deepEqual(ancestry([loop, leaf], leaf), [loop.id]);
});
