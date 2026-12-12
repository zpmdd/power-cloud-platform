import { choiceName, type Department, names } from "../src/app/dashboard/organization/organization";
import assert from "node:assert/strict";
import test from "node:test";

const first: Department = {
  id: "S1-DV4",
  name: "虚构班组",
  kind: "班组",
  code: "A",
  parentId: "S1-FIELD",
  enabled: true,
};
const second: Department = { ...first, id: "S1-DV9", code: "B", parentId: "S1-RUN" };
const third: Department = { ...first, id: "S1-DV10", code: "C", name: "云端班组" };
const list = [first, second, third];

test("跨部门选择、来源与已选结果在同名时均按稳定编号区分", () => {
  assert.equal(choiceName(list, first), "虚构班组（S1-DV4）");
  assert.equal(choiceName(list, second), "虚构班组（S1-DV9）");
  assert.equal(choiceName(list, third), "云端班组");
  assert.equal(names(list, [second.id]), "虚构班组（S1-DV9）");
  assert.equal(names(list, [second.id, first.id]), "虚构班组（S1-DV4）、虚构班组（S1-DV9）");
  assert.equal(names(list, []), "—");
});
test("停用或改码不会影响同名判别，折叠空格显示相同的选项也可分清", () => {
  const changed = [
    { ...first, enabled: false },
    { ...second, code: "NEW" },
  ];
  assert.equal(names(changed, [second.id]), "虚构班组（S1-DV9）");
  const spaces = [
    { ...first, name: "虚构 班组" },
    { ...second, name: "虚构  班组" },
  ];
  assert.equal(choiceName(spaces, spaces[0]), "虚构 班组（S1-DV4）");
});
