import {
  type Adjustment,
  adjustmentType,
  describe,
  matches,
  validEntry,
} from "../src/app/dashboard/organization/history-model";
import type { ProfileRole } from "../src/app/dashboard/organization/organization";
import { matchesNewRole, roleScope } from "../src/app/dashboard/organization/role-catalog";
import { roleFields } from "../src/app/dashboard/organization/role-editor";
import assert from "node:assert/strict";
import test from "node:test";

const first: ProfileRole = {
  id: "DEMO-RV2",
  name: "虚构示例岗",
  code: "DEMO_EXAMPLE",
  createdAt: "2026-01-08T10:23:45+08:00",
  catalogOnly: true,
  displayOrder: null,
  assignable: false,
  scope: "CUSTOM",
  departmentIds: [],
  permissions: [],
};
const creation: Adjustment = {
  stationId: "DEMO",
  kind: "role",
  version: 2,
  at: first.createdAt,
  subjectId: first.id,
  applied: false,
  labels: {},
  created: true,
  before: null,
  after: first,
};

test("虚构目录可按新增回执或首版历史定位同一条未配置记录", () => {
  const preview = {
    stationId: "DEMO",
    version: 1,
    applied: false,
    counts: { added: 0, removed: 0, changed: 0, unchanged: 0 },
    users: [],
    departmentSources: {},
  };
  const directory = {
    stationId: "DEMO",
    version: 1,
    applied: false,
    fictional: true,
    roleCreation: true,
    ownerDepartmentId: "DEMO-GROUP",
    departments: [{ id: "DEMO-GROUP", name: "虚构示例组", parentId: null, code: "GROUP", kind: "班组", enabled: true }],
    users: [],
    roles: [],
    menus: [],
    baseline: { departmentIds: [], roleIds: [], userIds: [] },
    draft: null,
    savedAt: null,
    preview,
  };
  const current = { ...directory, version: 2, roles: [first], preview: { ...preview, version: 2 } };
  const receipt = { ...current, createdRoleId: first.id };
  assert.ok(matchesNewRole(directory, receipt, first.name, first.code));
  assert.ok(matchesNewRole(directory, current, first.name, first.code, creation.after));
  assert.equal(roleScope(current.roles[0]), "未配置");
});

test("虚构角色首版及兼容占位均显示创建时的空定义", () => {
  const placeholder: Adjustment = {
    ...creation,
    before: { id: first.id, exists: false, name: "未创建", code: "", assignable: false },
  };
  for (const entry of [creation, placeholder]) {
    assert.ok(validEntry(entry, "DEMO"));
    assert.equal(adjustmentType(entry), "newRole");
    assert.ok(matches(entry, "role", first.id.toLowerCase(), true));
    assert.ok(matches(entry, "newRole", first.code.toLowerCase(), false));
    assert.deepEqual(describe(entry), [
      ["角色名称", "", first.name],
      ["权限字符", "", first.code],
      ["分配状态", "", "停止新分配"],
      ["数据范围", "", "未配置"],
      ["菜单动作", "", "无"],
    ]);
  }
});

test("虚构旧目录修订按原号显示前后名称，缺来源标记时沿用原范围", () => {
  const before = { ...first, id: "DEMO-OLD", catalogOnly: undefined };
  const revision: Adjustment = {
    stationId: "DEMO",
    kind: "role",
    version: 3,
    at: "2026-01-09T10:23:45+08:00",
    subjectId: before.id,
    applied: false,
    labels: {},
    before,
    after: { ...before, name: "虚构展示岗" },
  };
  assert.ok(validEntry(revision, "DEMO"));
  assert.equal(adjustmentType(revision), "revisedRole");
  assert.ok(matches(revision, "revisedRole", first.name, false));
  assert.equal(roleScope(revision.after), "自定义");
  assert.deepEqual(describe(revision), [["角色名称", first.name, "虚构展示岗"]]);
});

test("虚构角色新增从空表到资料填齐，未填写的字段不提前报错", () => {
  const initial = roleFields(undefined, undefined, []);
  assert.equal(initial.nameError, "");
  assert.equal(initial.codeError, "");
  assert.equal(initial.valid, false);
  const named = roleFields(first.name, undefined, []);
  assert.equal(named.codeError, "");
  assert.equal(named.valid, false);
  const ready = roleFields(first.name, first.code.toLowerCase(), []);
  assert.equal(ready.normalized, first.code);
  assert.equal(ready.valid, true);
});
