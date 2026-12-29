import { departmentRows } from "../src/app/dashboard/organization/department-model";
import { departmentHierarchy } from "../src/app/dashboard/organization/directory-display";
import type { Department } from "../src/app/dashboard/organization/organization";
import assert from "node:assert/strict";
import test from "node:test";

test("虚构目录显示含本行的完整路径，直属下级按同级顺序列出并区分同名部门", () => {
  const base = { kind: "部门", enabled: true, code: "DEMO" };
  const tree: Department[] = [
    { ...base, id: "ROOT", parentId: null, name: "虚构总站" },
    { ...base, id: "A", parentId: "ROOT", name: "虚构运维部" },
    { ...base, id: "B", parentId: "A", name: "虚构班组", sort: 2 },
    { ...base, id: "C", parentId: "A", name: "虚构班组", sort: 1 },
    { ...base, id: "D", parentId: "C", name: "虚构小组" },
  ];
  const departments = departmentRows(tree);
  assert.deepEqual(departmentHierarchy(departments, tree[1]), {
    path: "虚构总站 / 虚构运维部",
    incomplete: false,
    children: [
      { id: "C", name: "虚构班组（C）" },
      { id: "B", name: "虚构班组（B）" },
    ],
  });
  assert.deepEqual(departmentHierarchy(departments, tree[4]), {
    path: "虚构总站 / 虚构运维部 / 虚构班组（C） / 虚构小组",
    incomplete: false,
    children: [],
  });
});
