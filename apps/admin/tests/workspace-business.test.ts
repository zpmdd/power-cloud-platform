import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { PageHeading } from "../src/app/dashboard/_components/controls";
import { businessEntries, businessHref, homeHref } from "../src/app/dashboard/_components/workspace/business";
import { BusinessContext } from "../src/app/dashboard/_components/workspace/business-view";
import { accountGroups, visibleWorkspace } from "../src/app/dashboard/_components/workspace/menu-apply";
import {
  availablePages,
  dashboardGroups,
  defaultGroups,
  initialWorkspace,
  pageFor,
  pageHeadingTitle,
  pages,
  searchGroups,
  visit,
  workspaceDefaults,
  workspacePages,
} from "../src/app/dashboard/_components/workspace/navigation";
import { syncWorkspaceTitle } from "../src/app/dashboard/_components/workspace/workspace-tabs";
import { metadata as knowledge } from "../src/app/dashboard/knowledge/layout";
import { metadata as safety } from "../src/app/dashboard/safety/layout";
import { metadata as standards } from "../src/app/dashboard/standards/layout";
import { generateMetadata } from "../src/app/dashboard/work/[view]/page";
import assert from "node:assert/strict";
import test from "node:test";

test("工作台页头首次渲染直接采用对应页签名，保留只读限制和独立标题", () => {
  for (const [value, title, expected] of [
    ["operations", "电站概览", "设备运维"],
    ["operations", "设备运维中心", "设备运维"],
    ["classifications", "厂站模型", "设备模型分类"],
    ["tickets", "两票档案", "两票管理"],
    ["defect-statistics", "缺陷登记与消缺", "缺陷统计"],
    ["knowledge", "缺陷知识库", "缺陷知识库"],
    ["assessments", "两个细则管理", "两个细则考核"],
    ["defects", "缺陷登记与消缺", "缺陷登记与消缺"],
    ["generation-plan", "发电计划与计量", "发电计划与计量"],
    ["terminals", "PAD 终端", "PAD 终端"],
    ["generation-month", "电量统计", "发电量统计"],
    ["generation-year", "电量统计", "生产电量年度统计"],
    ["monthly-analysis", "电量统计", "月度电量分析"],
    ["standards", "巡检方案", "巡检方案"],
    ["operations", "多站设备统计", "多站设备统计"],
    ["tickets", "两票流程演练", "两票流程演练"],
    ["tickets", "两票流转回查", "两票流转回查"],
  ] as const) {
    const heading = createElement(PageHeading, { title, detail: "只读" });
    const html = renderToStaticMarkup(createElement(BusinessContext.Provider, { value }, heading));
    assert.ok(html.includes(`<h1>${expected}</h1>`), value);
    assert.ok(html.includes("只读"));
  }
  const standalone = renderToStaticMarkup(createElement(PageHeading, { title: "虚构任务", detail: null }));
  assert.ok(standalone.includes("<h1>虚构任务</h1></div>"));
});

test("原模块按实际地址取页签标题，不覆盖定制菜单、独立面板和同页内嵌方案", () => {
  for (const page of workspacePages.filter((item) => item.alternateOf && !item.id.startsWith("work-"))) {
    const title = page.id === "daily" ? "生产日报" : page.formerTitle;
    assert.ok(title);
    assert.equal(pageHeadingTitle(title, undefined, page.url), page.title, page.url);
  }
  assert.equal(pageHeadingTitle("生产日报", undefined, "/dashboard/daily"), "发电日报");
  assert.equal(pageHeadingTitle("缺陷知识与共享", undefined, "/dashboard/knowledge"), "故障类别与案例");
  assert.equal(pageHeadingTitle("电量报表", undefined, "/dashboard/reports"), "电量综合报表");
  assert.equal(pageHeadingTitle("生产日报", undefined, "/dashboard/daily", pages), "生产日报");
  assert.equal(pageHeadingTitle("巡检方案", undefined, "/dashboard/standards"), "巡检方案");
  assert.equal(pageHeadingTitle("菜单管理 · 角色权限", undefined, "/dashboard/organization"), "菜单管理 · 角色权限");
  assert.equal(pageHeadingTitle("用户管理 · 部门成员", undefined, businessHref("departments")), "用户管理 · 部门成员");
});

test("工作页服务端标题使用当前页签名，交给根布局追加平台名", async () => {
  for (const { key } of businessEntries) {
    const metadata = await generateMetadata({ params: Promise.resolve({ view: key }) });
    assert.equal(metadata.title, pageFor(businessHref(key))?.title, key);
  }
  const missing = await generateMetadata({ params: Promise.resolve({ view: "unknown" }) });
  assert.equal(missing.title, undefined);
});

test("原模块的路由元数据独立于复用同一业务页面的工作入口", () => {
  assert.equal(standards.title, "标准库与方案");
  assert.equal(knowledge.title, "故障类别与案例");
  assert.equal(safety.title, "检查与隐患");
});

test("浏览器标题区分全部工作台入口，离开后保留后续页面的标题", () => {
  const target = { title: "电力云平台" };
  const titles = new Set<string>();
  for (const page of workspacePages) {
    const restore = syncWorkspaceTitle(target, page);
    assert.equal(target.title, `${page.title} · 电力云平台`);
    titles.add(target.title);
    restore?.();
    assert.equal(target.title, "电力云平台");
  }
  assert.equal(titles.size, 78);
  assert.ok(titles.has("生产日报 · 电力云平台"));
  assert.ok(titles.has("发电日报 · 电力云平台"));

  const page = pageFor("/dashboard/knowledge");
  assert.ok(page);
  target.title = `${knowledge.title} · 电力云平台`;
  const custom = { ...page, title: "案例查阅" };
  syncWorkspaceTitle(target, custom)?.();
  assert.equal(target.title, "故障类别与案例 · 电力云平台");
  const restore = syncWorkspaceTitle(target, custom);
  assert.equal(target.title, "案例查阅 · 电力云平台");
  target.title = "其他页面";
  restore?.();
  syncWorkspaceTitle(target, undefined);
  assert.equal(target.title, "其他页面");
});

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
