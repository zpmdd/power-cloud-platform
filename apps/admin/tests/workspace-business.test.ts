import { businessEntries, businessHref, homeHref } from "../src/app/dashboard/_components/workspace/business";
import { accountGroups, visibleWorkspace } from "../src/app/dashboard/_components/workspace/menu-apply";
import {
  dashboardGroups,
  defaultGroups,
  initialWorkspace,
  pageFor,
  pageLabel,
  searchGroups,
  visit,
  workspaceDefaults,
  workspacePages,
} from "../src/app/dashboard/_components/workspace/navigation";
import assert from "node:assert/strict";
import test from "node:test";

test("默认工作台依次列出首页、系统和生产目录，原功能保留在后面", () => {
  const groups = workspaceDefaults.filter(({ id }) => id.startsWith("work-"));
  assert.deepEqual(
    groups.slice(0, 3).map(({ id }) => id),
    ["work-home", "work-system", "work-operations"],
  );
  assert.deepEqual(
    groups[2].items.map(({ title }) => title),
    ["设备运维中心", "缺陷知识中心"],
  );
  assert.ok(groups.slice(3).every(({ id }) => id.startsWith("work-production-")));
  assert.deepEqual(
    groups.flatMap(({ items }) => items.map(({ title, url }) => [title, url])),
    businessEntries.map(({ title, key }) => [title, businessHref(key)]),
  );
  assert.deepEqual(workspaceDefaults.slice(groups.length, -1), defaultGroups);
  assert.equal(pageFor("/dashboard/aerial")?.title, "无人机管理");
  const matches = searchGroups("生产日报", [], workspacePages)[0].links;
  assert.deepEqual(
    matches.slice(0, 2).map(({ page }) => pageLabel(page, workspacePages)),
    ["生产日报", "生产日报（扩展）"],
  );
  assert.equal(searchGroups("生产日报（扩展）", [], workspacePages)[0].links[0].page.url, "/dashboard/daily");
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
  const filtered = accountGroups(defaultGroups, ["production", "devices"]);
  const groups = dashboardGroups(filtered);
  assert.deepEqual(
    groups.filter(({ id }) => id.startsWith("work-")).flatMap(({ items }) => items.map(({ url }) => url)),
    businessEntries
      .filter(({ section }) => section !== "production" && section !== "devices")
      .map(({ key }) => businessHref(key)),
  );
  assert.deepEqual(groups.slice(-filtered.length), filtered);
  const custom = [{ id: "demo", label: "虚构常用功能", items: filtered[0].items.slice(0, 2) }];
  assert.deepEqual(dashboardGroups(custom, true), [workspaceDefaults[0], ...custom]);
});
