import { indexedRoot, sidebarSections } from "../src/app/dashboard/_components/sidebar/sidebar-sections";
import { businessHref } from "../src/app/dashboard/_components/workspace/business";
import { accountGroups, visibleWorkspace } from "../src/app/dashboard/_components/workspace/menu-apply";
import {
  dashboardGroups,
  defaultGroups,
  homeGroup,
  initialWorkspace,
  pageFor,
  pages,
  searchGroups,
  tabGroups,
  workspaceDefaults,
  workspacePages,
} from "../src/app/dashboard/_components/workspace/navigation";
import { resizeWidth, sidebarWidth } from "../src/components/preference-sidebar";
import { PREFERENCE_DEFAULTS } from "../src/lib/preferences/preferences-config";
import assert from "node:assert/strict";
import test from "node:test";

test("首页独立，九组二级目录的名称、次序和直达入口固定", () => {
  const { home, roots, parents } = sidebarSections(workspaceDefaults, homeGroup.items[0]);
  assert.equal(home?.title, "首页");
  assert.deepEqual(parents, []);
  assert.deepEqual(
    roots.map(({ label, children }) => [label, children.map(({ title }) => title).join("、")]),
    [
      ["运维中心", "设备运维、缺陷知识库、站内记录、采集与共享"],
      ["电站模型管理", "电站管理、设备模型分类、设备型号、设备台账、设备位置标注、PAD 终端"],
      ["电量管理", "发电计划与计量、生产日报、月度对账、两个细则考核"],
      [
        "生产任务管理",
        "生产计划方案、方案任务清单、生产任务新建、工作任务下达、生产任务审核、生产任务执行、生产任务维护",
      ],
      ["巡检管理", "巡检标准、巡检方案、巡检任务新建、巡检任务执行、巡检任务审核、巡检任务维护、无人机管理（预留）"],
      ["缺陷管理", "缺陷登记与消缺、消缺审核、缺陷故障类别、缺陷共享管理"],
      [
        "安全管理",
        "安全生产检查、隐患排查治理、不安全事件、两票管理、安全工器具管理、月度检查填报、其他检查项维护、培训工作填报、安全持证管理",
      ],
      [
        "统计报表",
        "发电量统计、上网电量统计、月度电量分析、业主电量对照、设备台账统计、任务执行统计、巡检统计与追溯、缺陷统计、安全管理报表、持证情况统计",
      ],
      ["系统功能", "用户管理、部门管理、角色管理、菜单管理、电站授权"],
    ],
  );
  const leaves = roots.flatMap(({ children }) => children);
  assert.equal(leaves.length, 56);
  assert.deepEqual(
    leaves.filter(({ id }) => !id.startsWith("work-")).map(({ id }) => id),
    ["records", "energy", "tasks", "aerial", "inspections"],
  );
  for (const leaf of leaves) {
    assert.deepEqual(
      searchGroups(leaf.title, [], workspacePages)[0].links.map(({ page }) => page.url),
      [leaf.url],
    );
  }
});

test("每个旧地址的侧栏、面包屑和分栏都定位到唯一的可见主入口", () => {
  for (const page of workspacePages) {
    const section = sidebarSections(workspaceDefaults, page);
    assert.equal(section.current?.id, page.alternateOf ?? page.id);
    if (page.id === "work-home") continue;
    assert.equal(section.parents.length, 1);
    assert.equal(section.contextFor(page), page.group);
    assert.equal(indexedRoot(section.roots, section.parents)?.label, page.group);
  }
  const destinations = {
    assets: "operations",
    knowledge: "knowledge",
    stations: "stations",
    devices: "devices",
    terminals: "terminals",
    metering: "generation-plan",
    daily: "daily",
    assessments: "assessments",
    production: "production-plans",
    standards: "standards",
    plans: "inspection-plans",
    defects: "defects",
    safety: "safety-checks",
    equipment: "incidents",
    tickets: "tickets",
    checklists: "monthly-checks",
    training: "training",
    reports: "generation-month",
    organization: "users",
    "work/generation-year": "generation-month",
    "work/safety-month": "safety-week",
  } as const;
  for (const [route, target] of Object.entries(destinations)) {
    const page = pageFor(`/dashboard/${route}`);
    assert.ok(page);
    const section = sidebarSections(workspaceDefaults, page);
    assert.equal(section.current?.url, businessHref(target));
    if (route.startsWith("work/")) continue;
    assert.equal(section.pathTitle, page.title);
    assert.deepEqual(section.related, { target: section.current, returning: true });
    const main = sidebarSections(workspaceDefaults, section.current);
    assert.equal(main.pathTitle, section.current?.title);
    assert.deepEqual(main.related, { target: page, returning: false });
    assert.equal(main.parents[0].id, section.parents[0].id);
  }
});

test("报表周期与独立模块分开，切换月份年度不新增同名导航", () => {
  const section = (url: string) => sidebarSections(workspaceDefaults, pageFor(url));
  for (const key of ["generation-month", "generation-year"] as const) {
    const view = section(businessHref(key));
    assert.equal(view.pathTitle, "发电量统计");
    assert.equal(view.related?.target.url, "/dashboard/reports");
    assert.equal(view.related?.returning, false);
  }
  for (const key of ["safety-week", "safety-month"] as const) {
    const view = section(businessHref(key));
    assert.equal(view.pathTitle, "安全管理报表");
    assert.equal(view.related, undefined);
  }
  const shortcuts = workspacePages.filter(({ url }) => section(url).related);
  assert.equal(shortcuts.length, 19 * 2 + 1);
});

test("隐藏模块及其旧页不显示关联入口，恢复后仍能沿原链接往返", () => {
  const groups = dashboardGroups(accountGroups(defaultGroups, ["reports", "tickets"]));
  for (const url of [
    businessHref("generation-month"),
    businessHref("generation-year"),
    "/dashboard/reports",
    businessHref("tickets"),
    "/dashboard/tickets",
  ]) {
    const page = pageFor(url);
    assert.equal(sidebarSections(groups, page).related, undefined);
    assert.equal(sidebarSections([homeGroup], page).related, undefined);
    assert.ok(sidebarSections(workspaceDefaults, page).related);
  }
});

test("旧名可检索，合并入口只占一个键盘选项，最近访问保留实际地址", () => {
  const recent = ["/dashboard/daily", businessHref("daily"), "/dashboard/assets", "/dashboard/energy"];
  const groups = searchGroups("", recent, workspacePages);
  assert.deepEqual(
    groups[0].links.map(({ page }) => page.url),
    [recent[0], recent[2], recent[3]],
  );
  const results = groups.flatMap(({ links }) => links);
  assert.equal(results.length, 57);
  assert.equal(new Set(results.map(({ page }) => page.alternateOf ?? page.id)).size, 57);
  for (const original of pages) {
    const matches = searchGroups(original.title, [], workspacePages)[0].links;
    assert.equal(matches.length, 1, original.title);
    assert.equal(
      sidebarSections(workspaceDefaults, matches[0].page).current?.id,
      pageFor(original.url)?.alternateOf ?? original.id,
    );
    if (!workspacePages.some((page) => !page.alternateOf && [page.title, page.formerTitle].includes(original.title))) {
      assert.equal(matches[0].page.url, original.url);
    }
  }
  for (const [name, url] of [
    ["设备运维中心", businessHref("operations")],
    ["生产日报（扩展）", "/dashboard/daily"],
    ["生产电量年度统计", businessHref("generation-year")],
    ["安全管理月报", businessHref("safety-month")],
    ["缺陷知识中心", businessHref("knowledge")],
    ["生产方案", businessHref("production-items")],
    ["电站与设备 位置标注", "/dashboard/assets"],
    ["生产与巡检 结果审核", "/dashboard/production"],
    ["电站 终端", "/dashboard/terminals"],
    ["模型 终端", businessHref("terminals")],
    ["ＰＡＤ终端", businessHref("terminals")],
    ["逐日核对", "/dashboard/reports"],
  ])
    assert.equal(searchGroups(name, [], workspacePages)[0].links[0].page.url, url, name);
});

test("打开设备详情时定位台账，返回恢复运维中心，隐藏入口不进入树或路径", () => {
  const source = pageFor(businessHref("operations"));
  const target = businessHref("devices");
  const detail = sidebarSections(workspaceDefaults, source, target);
  assert.equal(detail.current?.url, target);
  assert.equal(detail.related, undefined);
  assert.deepEqual(
    detail.parents.map(({ label }) => label),
    ["电站模型管理"],
  );
  assert.equal(sidebarSections(workspaceDefaults, source).current, source);

  const filtered = dashboardGroups(accountGroups(defaultGroups, ["devices"]));
  const blocked = sidebarSections(filtered, source, target);
  assert.equal(blocked.current, undefined);
  assert.deepEqual(blocked.parents, []);
  assert.ok(
    !blocked.roots.flatMap(({ children }) => children).some(({ url }) => url === target || url === "/dashboard/aerial"),
  );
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
  assert.equal(section.related, undefined);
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
  const [operations, models, power] = roots;
  const system = roots.at(-1);
  assert.ok(system);
  assert.equal(indexedRoot(roots, []), operations);
  assert.equal(indexedRoot(roots, parents, system.id), system);
  assert.equal(indexedRoot(roots, parents, power.id), power);
  assert.deepEqual(
    roots.flatMap(({ id }) => {
      const root = indexedRoot(roots, parents, id);
      assert.ok(root);
      return root.children;
    }),
    workspacePages.slice(1).filter((page) => !page.alternateOf),
  );
  assert.equal(parents[0], models);
  assert.equal(current?.url, businessHref("stations"));
  assert.equal(indexedRoot([system], parents, power.id), system);
  assert.equal(indexedRoot([], parents), undefined);
});
