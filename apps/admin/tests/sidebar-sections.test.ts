import {
  type Directory,
  indexedRoot,
  sidebarSections,
} from "../src/app/dashboard/_components/sidebar/sidebar-sections";
import { businessHref } from "../src/app/dashboard/_components/workspace/business";
import { accountGroups, visibleWorkspace } from "../src/app/dashboard/_components/workspace/menu-apply";
import {
  dashboardGroups,
  defaultGroups,
  homeGroup,
  initialWorkspace,
  type Page,
  pageFor,
  pageLabel,
  searchGroups,
  tabGroups,
  workspaceDefaults,
  workspacePages,
} from "../src/app/dashboard/_components/workspace/navigation";
import { resizeWidth, sidebarWidth } from "../src/components/preference-sidebar";
import { PREFERENCE_DEFAULTS } from "../src/lib/preferences/preferences-config";
import assert from "node:assert/strict";
import test from "node:test";

function leaves(node: Directory | Page): Page[] {
  return "url" in node ? [node] : node.children.flatMap(leaves);
}

test("首页独立，默认三根完整保留授权顺序、生产直达入口和无人机占位", () => {
  const { home, roots, parents } = sidebarSections(workspaceDefaults, homeGroup.items[0]);
  assert.deepEqual(parents, []);
  assert.deepEqual(
    roots.map(({ label }) => label),
    ["系统功能管理", "生产管理", "扩展功能"],
  );
  assert.deepEqual([home, ...roots.flatMap(leaves)], workspacePages);
  assert.deepEqual(
    roots.map((root) => leaves(root).length),
    [4, 46, 24],
  );
  assert.deepEqual(
    roots[1].children.map((child) => ("url" in child ? child.title : child.label)),
    [
      "设备运维中心",
      "缺陷知识中心",
      "电站模型管理",
      "电量管理",
      "生产方案管理",
      "生产计划管理",
      "缺陷故障管理",
      "统计报表",
      "安全管理",
    ],
  );
  assert.equal(roots[2].children.at(-1), pageFor("/dashboard/aerial"));
});

test("搜索回跳用完整入口区分同名业务，路径与扩展后缀一致", () => {
  for (const name of ["设备运维中心", "设备台账", "PAD终端", "生产日报", "巡检标准", "巡检方案"]) {
    const matches = searchGroups(name, [], workspacePages)[0].links.filter(({ page }) => page.title === name);
    assert.equal(matches.length, 2);
    for (const { page } of matches) {
      const section = sidebarSections(workspaceDefaults, page);
      const extra = !page.id.startsWith("work-");
      assert.equal(section.current, page);
      assert.equal(section.parents[0].label, extra ? "扩展功能" : "生产管理");
      assert.equal(pageLabel(page, workspacePages), extra ? `${name}（扩展）` : name);
      assert.equal(section.contextFor(page), section.parents.map(({ label }) => label).join(" › "));
    }
  }
});

test("打开设备详情时定位台账，返回恢复运维中心，隐藏入口不进入树或路径", () => {
  const source = pageFor(businessHref("operations"));
  const target = businessHref("devices");
  const detail = sidebarSections(workspaceDefaults, source, target);
  assert.equal(detail.current?.url, target);
  assert.deepEqual(
    detail.parents.map(({ label }) => label),
    ["生产管理", "电站模型管理"],
  );
  assert.equal(sidebarSections(workspaceDefaults, source).current, source);

  const filtered = dashboardGroups(accountGroups(defaultGroups, ["devices"]));
  const blocked = sidebarSections(filtered, source, target);
  assert.equal(blocked.current, undefined);
  assert.deepEqual(blocked.parents, []);
  assert.ok(!blocked.roots.flatMap(leaves).some(({ url }) => url === target || url === "/dashboard/aerial"));
  assert.deepEqual(sidebarSections([homeGroup], source).roots, []);
});

test("定制导航按已应用分组和目标分栏定位，同名也不合并", () => {
  const path = "/dashboard/organization";
  const base = pageFor(path);
  assert.ok(base);
  const available = ["roles", "users"].map((id) => ({ ...base, id, title: "示例管理", url: `${path}?menu=${id}` }));
  const groups = dashboardGroups(
    available.map((item) => ({ id: item.id, label: item.id, items: [item] })),
    true,
  );
  const view = visibleWorkspace({ ...initialWorkspace, path }, available, { [path]: available[1].url });
  const section = sidebarSections(groups, view.current);
  assert.deepEqual(
    section.roots.map(({ id }) => id),
    ["roles", "users"],
  );
  assert.equal(section.current, available[1]);
  assert.equal(section.contextFor(available[1]), "users");
  assert.equal(indexedRoot(section.roots, section.parents)?.id, "users");
  assert.equal(indexedRoot(section.roots, section.parents, "roles")?.children[0], available[0]);
  assert.equal(section.contextFor(available[0]), "roles");
});

test("43 个已开页签保留首页、固定项、顺序及最近关闭的入口", () => {
  const tabs = workspacePages.slice(0, 43).map(({ url }) => url);
  const path = businessHref("stations");
  const pinned = [tabs[0], tabs[1]];
  const closed = [workspacePages[43].url];
  const view = visibleWorkspace({ ...initialWorkspace, tabs, path, pinned, closed }, workspacePages, {});
  const sections = tabGroups(view, path);
  assert.equal(view.tabs.length, 43);
  assert.deepEqual(view.tabs, tabs);
  assert.deepEqual(view.closed, closed);
  assert.deepEqual(sections[0].items, [path]);
  assert.deepEqual(sections[1].items, pinned);
  assert.equal(new Set(sections.flatMap(({ items }) => items)).size, 43);
});

test("未调宽的三种工作台匹配各自目录宽度，已有手动宽度跨主题保留", () => {
  const defaults = PREFERENCE_DEFAULTS.sidebar_width;
  assert.equal(sidebarWidth("haiyue-blue", defaults), 240);
  assert.equal(sidebarWidth("spruce-green", defaults), 64 + 184);
  assert.equal(sidebarWidth("obsidian-blue", defaults), 216);
  for (const preset of ["haiyue-blue", "spruce-green", "obsidian-blue"]) {
    assert.equal(sidebarWidth(preset, 320), 320);
    assert.equal(sidebarWidth(preset, 212), 212);
    assert.equal(sidebarWidth(preset, 116), 208);
  }
});

test("拖动或方向键经过原宽度默认值时不会退回当前主题的起点", () => {
  const width = PREFERENCE_DEFAULTS.sidebar_width;
  assert.ok(resizeWidth(width + 12, width) < width);
  assert.ok(resizeWidth(width - 12, width) > width);
  assert.equal(resizeWidth(248, 350), 320);
  assert.equal(resizeWidth(216, 42), 60);
});

test("云杉青分栏允许浏览其他分组，路径与授权归属不随浏览改变", () => {
  const { roots, parents, current } = sidebarSections(workspaceDefaults, pageFor(businessHref("stations")));
  const [system, production, extra] = roots;
  assert.equal(indexedRoot(roots, []), production);
  assert.equal(indexedRoot(roots, parents, system.id), system);
  assert.equal(indexedRoot(roots, parents, extra.id), extra);
  assert.deepEqual(
    roots.flatMap(({ id }) => {
      const root = indexedRoot(roots, parents, id);
      assert.ok(root);
      return leaves(root);
    }),
    workspacePages.slice(1),
  );
  assert.equal(parents[0], production);
  assert.equal(current?.url, businessHref("stations"));
  assert.equal(indexedRoot([system], parents, extra.id), system);
  assert.equal(indexedRoot([], parents), undefined);
});
