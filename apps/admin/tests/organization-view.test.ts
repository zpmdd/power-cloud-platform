import { businessEntries } from "../src/app/dashboard/_components/workspace/business";
import {
  catalogOrder,
  groupOrder,
  organizationView,
  sampleActions,
} from "../src/app/dashboard/organization/organization-view";
import assert from "node:assert/strict";
import test from "node:test";

test("组织模块的工作台名称与首屏页签一一对应", () => {
  const entries = businessEntries.filter((item) => item.section === "organization");
  assert.deepEqual(
    entries.map(({ key, title }) => [title, organizationView(key).tab]),
    [
      ["用户管理", "users"],
      ["角色管理", "roles"],
      ["菜单管理", "menus"],
      ["部门管理", "departments"],
      ["电站授权", "grants"],
    ],
  );
});

test("原目录和电站入口各自保留默认视图", () => {
  assert.deepEqual(organizationView(), { tab: "users", stationTab: "draft" });
  assert.deepEqual(organizationView("grants"), { tab: "grants", stationTab: "trial" });
});

test("目录保留原序号，示例配置不挤占导航入口", () => {
  const order = (group: string) => businessEntries.filter((item) => item.group === group).map(catalogOrder);
  assert.equal(groupOrder.系统管理, 2);
  assert.deepEqual(order("系统管理"), [1, 2, 3, 4]);
  assert.deepEqual(order("生产方案管理"), [0, 1, 2, 3, 4]);
  assert.deepEqual(order("统计报表"), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  assert.deepEqual(sampleActions.users?.slice(4, 6), ["用户导出", "用户导入"]);
  assert.equal(businessEntries.length, 54);
});
