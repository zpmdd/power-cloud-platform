import { businessEntries, businessHref, homeHref } from "../src/app/dashboard/_components/workspace/business";
import { accountGroups, visibleWorkspace } from "../src/app/dashboard/_components/workspace/menu-apply";
import {
  availablePages,
  dashboardGroups,
  defaultGroups,
  initialWorkspace,
  pageFor,
  pages,
  searchGroups,
  visit,
  workspaceDefaults,
  workspacePages,
} from "../src/app/dashboard/_components/workspace/navigation";
import assert from "node:assert/strict";
import test from "node:test";

test("菜单合并后，所有业务入口和原模块地址仍可独立打开、固定与恢复", () => {
  const registered = [
    ...businessEntries.map(({ key }) => businessHref(key)),
    ...pages.map(({ url }) => url),
    "/dashboard/aerial",
  ];
  assert.equal(registered.length, 78);
  assert.deepEqual(workspacePages.map(({ url }) => url).sort(), registered.sort());
  for (const path of registered) {
    const state = visit(initialWorkspace, path);
    const view = visibleWorkspace({ ...state, path, pinned: [path] }, workspacePages, {});
    assert.equal(view.current?.url, path);
    assert.ok(view.tabs.includes(path));
    assert.deepEqual(view.pinned, [path]);
    assert.equal(view.recent[0], path);
  }
  assert.equal(pageFor("/dashboard/aerial")?.title, "无人机管理（预留）");
});

test("各工作台原名和每个关联模块可精确检索，月年及周月视图保留各自地址", () => {
  for (const { key, title } of businessEntries) {
    const hits = searchGroups(title, [], workspacePages)[0].links;
    assert.deepEqual(
      hits.map(({ page }) => page.url),
      [businessHref(key)],
      title,
    );
  }
  const linked = workspacePages.filter((page) => page.alternateOf && !page.id.startsWith("work-"));
  assert.equal(linked.length, 19);
  for (const { url, formerTitle, alternateOf } of linked) {
    const hits = searchGroups(`${formerTitle}（扩展）`, [], workspacePages)[0].links;
    assert.deepEqual(
      hits.map(({ page }) => page.url),
      [url],
    );
    assert.ok(workspacePages.some((page) => page.id === alternateOf && page.url.startsWith("/dashboard/work/")));
  }
});

test("同模块的方案和审核可独立搜索、访问和恢复，首页始终在首位", () => {
  const plan = businessHref("production-plans");
  const review = businessHref("production-review");
  const first = visit(initialWorkspace, plan);
  const state = visit({ ...first, pinned: [...first.pinned, plan], closed: [review] }, review);
  const view = visibleWorkspace({ ...state, path: review }, workspacePages, {});
  assert.deepEqual(view.tabs, [homeHref, plan, review]);
  assert.deepEqual(view.pinned, [homeHref, plan]);
  assert.deepEqual(view.closed, []);
  assert.deepEqual(view.recent, [review, plan]);
  assert.equal(view.current, pageFor(review));
  assert.equal(searchGroups("生产任务审核", view.recent, workspacePages)[0].links[0].page.url, review);
  assert.equal(searchGroups("生产计划方案", view.recent, workspacePages)[0].links[0].page.url, plan);
});

test("虚构工作台沿用已有模块范围，定制导航只补首页", () => {
  const hidden = ["production", "devices", "reports", "records"];
  const filtered = accountGroups(defaultGroups, hidden);
  const groups = dashboardGroups(filtered);
  const visible = availablePages(groups);
  assert.deepEqual(
    visible.map(({ url }) => url).sort(),
    [
      ...businessEntries.filter(({ section }) => !hidden.includes(section)).map(({ key }) => businessHref(key)),
      ...filtered.flatMap(({ items }) => items.map(({ url }) => url)),
    ].sort(),
  );
  assert.ok(!visible.some(({ id }) => id === "aerial"));
  for (const name of ["采集与共享", "业主电量对照", "上网电量统计", "执行前预审", "设备台账（扩展）"]) {
    assert.deepEqual(searchGroups(name, [], visible), [], name);
  }
  const custom = [{ id: "demo", label: "虚构常用功能", items: filtered[0].items.slice(0, 2) }];
  assert.deepEqual(dashboardGroups(custom, true), [workspaceDefaults[0], ...custom]);
});
