import { sidebarSections } from "../src/app/dashboard/_components/sidebar/sidebar-sections";
import { businessEntries } from "../src/app/dashboard/_components/workspace/business";
import { homeGroup, workspaceDefaults, workspacePages } from "../src/app/dashboard/_components/workspace/navigation";
import { organizationView, workspaceCatalog } from "../src/app/dashboard/organization/organization-view";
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

test("工作台目录与左栏同序，首页独立，关联地址归入原行", () => {
  const { home, groups } = workspaceCatalog(workspaceDefaults, [
    {
      id: "station",
      name: "虚构站点档案",
      component: "stations",
      parentId: "fictional",
      sort: 1,
      enabled: true,
      actions: { "demo.view": "虚构查看" },
    },
  ]);
  const sidebar = sidebarSections(workspaceDefaults);
  assert.equal(home?.name, sidebar.home?.title);
  assert.equal(home?.sources[0].componentPath, "dashboard/work/home");
  assert.equal(groups.length, 9);
  assert.deepEqual(
    groups.map((group) => [group.name, group.pages.map((item) => item.name)]),
    sidebar.roots.map((root) => [root.label, root.children.map((item) => item.title)]),
  );
  const pages = groups.flatMap((group) => group.pages);
  const urls = [...(home?.sources ?? []), ...pages.flatMap((page) => page.sources)].map((source) => source.pageHref);
  assert.equal(urls.length, new Set(urls).size);
  assert.equal(pages.find((page) => page.name === "电站管理")?.sources.flatMap((item) => item.actions).length, 1);
  assert.deepEqual(urls.sort(), workspacePages.map((page) => page.url).sort());
  assert.deepEqual(
    pages.find((page) => page.name === "发电量统计")?.sources.map((source) => source.pageHref),
    ["/dashboard/work/generation-month", "/dashboard/reports", "/dashboard/work/generation-year"],
  );
  assert.equal(pages.find((page) => page.name === "站内记录")?.sources[0].componentPath, "dashboard/records/page");
  assert.ok(pages.find((page) => page.name === "巡检方案")?.sources[0].samplePlan);
});

test("虚构自定义目录只投影传入分组，分栏地址、岗位动作与示例相互独立", () => {
  const component = "organization/users";
  const item = { ...homeGroup.items[0], id: component, title: "虚构档案", url: "/dashboard/organization?menu=users" };
  const { groups } = workspaceCatalog(
    [homeGroup, { id: "fictional", label: "虚构目录", items: [item] }],
    [
      {
        id: "profile",
        name: item.title,
        component,
        parentId: "fictional",
        sort: 1,
        enabled: true,
        actions: { "demo.read": "虚构查阅" },
      },
    ],
  );
  assert.equal(groups.length, 1);
  assert.equal(groups[0].pages.length, 1);
  const page = groups[0].pages[0];
  assert.equal(page.name, item.title);
  assert.equal(page.order, 1);
  assert.equal(page.sources.length, 1);
  const [source] = page.sources;
  assert.equal(source.componentPath, "dashboard/organization/page");
  assert.equal(source.componentId, component);
  assert.equal(source.pageHref, item.url);
  assert.deepEqual(source.actions, [["demo.read", "虚构查阅"]]);
  assert.deepEqual(source.examples.slice(4, 6), ["用户导出", "用户导入"]);
});
