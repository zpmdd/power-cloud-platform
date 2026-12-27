import { menuCreationTime } from "../src/app/dashboard/organization/directory-display";
import assert from "node:assert/strict";
import test from "node:test";

test("虚构菜单按本节点的建档时间显示到秒", () => {
  const item = { name: "虚构目录项", createdAt: "2026-01-08T02:23:45Z" };
  assert.equal(menuCreationTime(item), "2026-01-08 10:23:45");
});

test("虚构分组没有单项建档记录时显示横线", () => {
  assert.equal(menuCreationTime({ name: "虚构分组" }), "—");
});
