import { departmentForm, departmentRows, sameFields } from "../src/app/dashboard/organization/department-model";
import type { Department } from "../src/app/dashboard/organization/organization";
import assert from "node:assert/strict";
import test from "node:test";

function department(id: string, parentId: string | null, sort?: number): Department {
  return { id, parentId, sort, name: `虚构部门${id}`, code: id, kind: "部门", enabled: true };
}

test("同级排序保留完整分支，零在前，同序稳定，未填项在后", () => {
  const rows = [
    department("ROOT", null),
    department("A", "ROOT"),
    department("B", "ROOT", 2),
    department("B1", "B", 1),
    department("B2", "B", 0),
    department("C", "ROOT", 2),
    department("D", "ROOT", 0),
  ];
  const ids = (items: Department[]) => items.map((d) => d.id);
  assert.deepEqual(ids(departmentRows(rows)), ["ROOT", "D", "B", "B2", "B1", "C", "A"]);
  assert.deepEqual(ids(rows), ["ROOT", "A", "B", "B1", "B2", "C", "D"]);
});

test("新增下级沿用指定上级，原部门排序零能回填并单独修改", () => {
  const parent = department("B", "ROOT", 0);
  const child = departmentForm(3, undefined, parent.id);
  assert.equal(child.parentId, "B");
  assert.equal(child.sort, undefined);
  const edit = departmentForm(3, parent);
  assert.equal(edit.sort, 0);
  assert.ok(sameFields(edit, parent));
  assert.ok(!sameFields({ ...edit, sort: 1 }, parent));
});
