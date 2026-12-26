import { businessEntries } from "../src/app/dashboard/_components/workspace/business";
import { organizationView } from "../src/app/dashboard/organization/organization-view";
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
