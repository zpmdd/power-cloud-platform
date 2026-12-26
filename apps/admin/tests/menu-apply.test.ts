import {
  accountGroups,
  deviceSearch,
  menuMarker,
  menuScope,
  menuSelection,
  namedTabSearch,
  pendingOrganizationTab,
  productionSearch,
  recordSearch,
  reportSearch,
  searchDestination,
  verifyMenu,
  visibleWorkspace,
  workspaceGroups,
} from "../src/app/dashboard/_components/workspace/menu-apply";
import {
  defaultGroups,
  initialWorkspace,
  pageFor,
  pages,
  searchGroups,
  shortGroupLabel,
  tabGroups,
  visit,
} from "../src/app/dashboard/_components/workspace/navigation";
import { type LayoutNode, type MenuLayout, menuProjection } from "../src/app/dashboard/organization/menu-navigation";
import { consumeRecordTarget } from "../src/app/dashboard/production/record-link";
import assert from "node:assert/strict";
import test from "node:test";

// 虚构站的已保存方案。日报已从电量组移至巡检组，月报保留原开关但父组停用。
function group(id: string, name: string, sort: number, enabled = true): LayoutNode {
  return { id, name, sort, parentId: null, enabled, component: null, actions: {} };
}
function entry(
  parentId: string,
  id: string,
  component: string,
  name: string,
  sort: number,
  enabled = true,
): LayoutNode {
  return { id, name, sort, parentId, enabled, component, actions: { [`${id}.read`]: "查看" } };
}
const nodes = [
  group("work", "巡检管理", 1),
  entry("work", "tasks", "tasks", "巡检审核", 1),
  entry("work", "daily", "daily", "生产日报", 2),
  entry("work", "plans", "plans", "巡检方案", 3, false),
  group("energy", "电量管理", 2, false),
  entry("energy", "monthly", "reports", "生产月报", 1),
  group("system", "组织与授权", 3),
  entry("system", "users", "organization/users", "用户管理", 1, false),
  entry("system", "roles", "organization/roles", "角色管理", 2),
  entry("system", "menus", "organization/menus", "菜单管理", 3, false),
  entry("system", "grants", "organization/grants", "电站授权", 4),
  entry("system", "departments", "organization/departments", "部门管理", 5),
  group("production", "生产计划任务", 4),
  entry("production", "production-requests", "production/requests", "执行前预审", 1),
  entry("production", "production-tasks", "production/tasks", "生产任务", 2, false),
  group("resources", "站点与设备", 5),
  entry("resources", "register", "devices", "设备登记资料", 1),
  entry("resources", "stations", "stations", "站点列表", 2),
  entry("resources", "assets", "assets", "设备台账", 3),
];
const layout: MenuLayout = {
  stationId: "S1",
  fictional: true,
  applied: false,
  version: 2,
  savedAt: "2026-12-01T01:02:03+08:00",
  nodes,
};
const groups = workspaceGroups(layout);
const visible = groups.flatMap((g) => g.items);
const urls = visible.map((page) => page.url);
const organization = "/dashboard/organization";
const production = "/dashboard/production";
const key = menuScope("S1", "operator", false) as string;
const marker = menuMarker(key, layout) as string;

test("账号菜单选择同时过滤默认和本站导航，同页分栏、最近、已固定和搜索结果全程一致", () => {
  const applied = workspaceGroups({ ...layout, nodes: nodes.map((row) => ({ ...row, enabled: true })) });
  for (const base of [defaultGroups, applied]) {
    assert.equal(accountGroups(base), base);
    assert.equal(accountGroups(base, []), base);
    const filtered = accountGroups(base, ["daily", "production", "tasks", "plans"]);
    const available = filtered.flatMap((g) => g.items);
    assert.ok(filtered.every((g) => g.items.length));
    assert.ok(base.flatMap((g) => g.items).some((p) => p.url.startsWith(production)));
    assert.ok(!available.some((p) => p.url.startsWith(production) || p.url === "/dashboard/daily"));
    const tabs = ["/dashboard/daily", production, "/dashboard/energy"];
    const state = { ...initialWorkspace, path: production, tabs, pinned: tabs, closed: tabs, recent: tabs };
    const view = visibleWorkspace(state, available, { [production]: `${production}?menu=requests` });
    for (const list of [view.tabs, view.pinned, view.closed, view.recent]) assert.deepEqual(list, [tabs[2]]);
    assert.equal(view.current, undefined);
    assert.deepEqual(searchGroups("执行前预审", tabs, available), []);
    assert.deepEqual(searchGroups("日报录入", tabs, available), []);
    assert.equal(state.tabs.length, 3);
  }
  assert.deepEqual(
    accountGroups(
      defaultGroups,
      pages.map((p) => p.id),
    ).flatMap((g) => g.items.map((p) => p.id)),
    ["energy", "organization"],
  );
});

test("已保存的层级和顺序映射到注册页面，组编号不会替代组件标识", () => {
  assert.deepEqual(
    groups.slice(0, 4).map((g) => [g.label, g.items.map((p) => p.id)]),
    [
      ["巡检管理", ["tasks", "daily"]],
      ["组织与授权", ["organization/roles", "organization/grants", "organization/departments"]],
      ["生产计划任务", ["production/requests"]],
      ["站点与设备", ["devices", "stations", "assets"]],
    ],
  );
  assert.equal(new Set(urls).size, urls.length);
  assert.ok(urls.every((url) => pageFor(url)));
  assert.equal(pageFor("/dashboard/daily", visible)?.group, "巡检管理");
  assert.equal(pageFor("/dashboard/energy", visible)?.title, "月度对账");
  assert.equal(pageFor("/dashboard/devices", visible)?.title, "设备登记资料");
  assert.equal(pageFor("/dashboard/assets", visible)?.title, "设备台账");
  assert.ok(!groups.some((g) => g.label === "电量管理"));
  const enabled = workspaceGroups({ ...layout, nodes: nodes.map((item) => ({ ...item, enabled: true })) });
  assert.equal(enabled[1].items[0].url, "/dashboard/reports");
  assert.ok(enabled.flatMap((group) => group.items).every((item) => pageFor(item.url)));
});

test("紧凑侧栏可区分定制生产计划组和默认生产巡检组", () => {
  const labels = groups.map(({ label }) => shortGroupLabel(label));
  assert.ok(labels.includes("计划") && labels.includes("生产"));
  assert.equal(new Set(labels).size, labels.length);
});

test("短组名跟随跨组后的可见分栏，组内同分按菜单顺序", () => {
  const moved = nodes.map((node) => {
    if (node.id === "departments") return { ...node, parentId: "production", sort: 3 };
    if (node.id === "roles") return { ...node, parentId: "work", sort: 4 };
    return node;
  });
  const current = workspaceGroups({ ...layout, nodes: moved }).flatMap((group) => group.items);
  for (const [query, section] of [
    ["计划 部门", "departments"],
    ["部门管理 计划", "departments"],
    ["生产计划任务 部门管理", "departments"],
    ["巡检 角色", "roles"],
    ["巡检 角色管理", "roles"],
  ]) {
    const result = searchGroups(query, [], current)[0].links[0];
    assert.equal(result.page.url, `${organization}?menu=${section}`, query);
    assert.equal(result.topic, result.page.title);
  }
  assert.deepEqual(searchGroups("计划 部门", [], visible), []);
  assert.deepEqual(searchGroups("计划 用户", [], current), []);
  assert.deepEqual(
    searchGroups("生产计划任务", [], current)[0].links.map(({ page }) => page.id),
    ["production/requests", "organization/departments"],
  );
});

test("审核旧名保留两个目标，预审送审与结果审核分别跟随所属入口", () => {
  const lookup = (disabled: string, query: string) => {
    const available = workspaceGroups({
      ...layout,
      nodes: nodes.map((node) => ({ ...node, enabled: node.component !== disabled })),
    }).flatMap((group) => group.items);
    return searchGroups(query, [], available).flatMap((group) => group.links.map(({ page }) => page.id));
  };
  const requests = "production/requests";
  const tasks = "production/tasks";
  assert.deepEqual(lookup("", "生产任务审核"), [tasks, requests]);
  for (const query of ["计划 结果审核", "结果审核　计划", "生产计划任务 结果审核"]) {
    assert.deepEqual(lookup("", query), [tasks], query);
    assert.deepEqual(lookup(tasks, query), [], query);
  }
  for (const id of [requests, tasks]) {
    const other = id === requests ? tasks : requests;
    assert.deepEqual(lookup(other, "生产任务审核"), [id]);
    for (const query of id === requests ? ["执行前预审", "新建方案并送审", "提请审核"] : ["结果审核", "生产任务执行"]) {
      assert.deepEqual(lookup(other, query), [id]);
      assert.deepEqual(lookup(id, query), []);
    }
  }
});

test("同页和跨页审核搜索都携带一次性目标，仅当前可见的原入口可消费", () => {
  const both = workspaceGroups({ ...layout, nodes: nodes.map((node) => ({ ...node, enabled: true })) }).flatMap(
    (group) => group.items,
  );
  for (const available of [pages, both, visible, both.filter((page) => page.id !== "production/requests")]) {
    for (const query of ["执行前预审", "预审", "结果审核", "生产任务结果审核", "生产任务审核"]) {
      const hits = searchGroups(query, [], available).flatMap((group) => group.links);
      for (const { page, topic } of hits) {
        const match = productionSearch(page, topic);
        assert.ok(match);
        assert.equal(match.url, page.url);
        assert.equal(match.entry, page.id.endsWith("/requests") || query.includes("预审") ? "requests" : "review");
        assert.notEqual(match.href, production);
        assert.notEqual(match.href, page.url);
        const target = { ...match, scope: key };
        assert.equal(searchDestination(target, match.href, key, available), target);
        for (const from of [production, organization]) {
          const state = { ...visit(visit(initialWorkspace, from), production), path: production };
          const view = visibleWorkspace(state, available, { [production]: target.url });
          assert.equal(view.current?.url, page.url);
          assert.deepEqual(
            view.tabs.filter((href) => href.startsWith(production)),
            [page.url],
          );
          assert.equal(view.recent[0], page.url);
        }
        assert.equal(searchDestination(undefined, match.href, key, available), undefined);
        assert.equal(searchDestination(target, match.href, marker, available), undefined);
        const hidden = available.filter((item) => item !== page);
        assert.equal(searchDestination(target, match.href, key, hidden), undefined);
        for (const href of [
          page.url,
          `${match.href}&menu=tasks`,
          `${match.href}&station=S1`,
          `${match.href}&extra=1`,
        ]) {
          assert.equal(searchDestination(target, href, key, available), undefined);
        }
      }
    }
  }
  for (const query of ["生产任务", "生产任务执行", "生产方案", "缺陷审核"]) {
    const { page, topic } = searchGroups(query, [])[0].links[0];
    assert.equal(productionSearch(page, topic), undefined);
  }
});

test("仅报表完整搜索词指定页签，核对原入口、可见性和作用域后才接受定位", () => {
  const custom = workspaceGroups({ ...layout, nodes: nodes.map((node) => ({ ...node, enabled: true })) });
  const queries = [
    ["上网月报", "grid-month"],
    ["逐日核对", "grid-month"],
    ["月度分析与逐日核对", "grid-month"],
    ["上网年报", "grid-year"],
    ["业主对照", "owners"],
    ["发电量报表", "generation"],
  ];
  for (const groups of [defaultGroups, custom]) {
    const available = groups.flatMap((group) => group.items);
    const hidden = accountGroups(groups, ["reports"]).flatMap((group) => group.items);
    const ids = (query: string) => searchGroups(query, [], available)[0].links.map(({ page }) => page.id);
    assert.deepEqual(ids("月度电量分析统计"), ["metering", "reports"]);
    assert.deepEqual(ids("上网"), groups === custom ? ["reports", "metering"] : ["metering", "reports"]);
    assert.equal(ids("月报")[0], groups === custom ? "reports" : "energy");
    const reports = available.find((page) => page.id === "reports");
    const meter = available.find((page) => page.id === "metering");
    assert.ok(reports && meter);
    for (const [query, entry] of queries) {
      assert.deepEqual(ids(query), ["reports"]);
      assert.equal(reportSearch(meter, query), undefined);
      const match = reportSearch(reports, `　${query} `);
      assert.equal(match?.entry, entry);
      assert.ok(match);
      const pending = { ...match, scope: key };
      assert.equal(searchDestination(pending, match.href, key, available), pending);
      assert.equal(searchDestination(undefined, match.href, key, available), undefined);
      assert.equal(searchDestination(pending, match.href, marker, available), undefined);
      assert.equal(searchDestination(pending, `${match.href}&menu=other`, key, available), undefined);
      for (const restricted of [visible, hidden, []]) {
        assert.deepEqual(searchGroups(query, [reports.url], restricted), []);
        assert.equal(searchDestination(pending, match.href, key, restricted), undefined);
      }
    }
    for (const query of ["", "月报", "上网", "业主", "月度电量分析统计", "电量 上网月报", "上网电量年报", "生产月报"]) {
      assert.equal(reportSearch(reports, query), undefined);
    }
  }
});

test("设备登记、导入与航巡按当前入口完整词定位，清单和模糊搜索不切换页签", () => {
  for (const source of [defaultGroups, groups]) {
    const available = source.flatMap((group) => group.items);
    const hidden = accountGroups(source, ["devices"]).flatMap((group) => group.items);
    const devices = pageFor("/dashboard/devices", available);
    const assets = pageFor("/dashboard/assets", available);
    assert.ok(devices && assets);
    for (const [entry, words] of [
      ["devices", "设备登记 设备登记资料 设备登记维护 导入台账 台账导入 设备台账导入 设备导入 设备附件"],
      ["aerial", "航巡演练 低电告警 到点回执 周期计划"],
      ["imagery", "影像判读 航巡影像 红外复检"],
      ["report", "航巡报告 复检趋势 航巡报告下载"],
    ]) {
      for (const word of words.split(" ")) {
        const [first] = searchGroups(word, [], available)[0].links;
        assert.equal(first.page, devices, word);
        assert.equal(deviceSearch(assets, word), undefined);
        const match = deviceSearch(first.page, `　${word} `);
        assert.ok(match);
        assert.equal(match.entry, entry);
        assert.equal(match.href, `/dashboard/devices?menu=search-${entry}`);
        const target = { ...match, scope: key };
        assert.equal(searchDestination(target, match.href, key, available), target);
        assert.equal(searchDestination(target, match.href, marker, available), undefined);
        assert.equal(searchDestination(target, match.href, key, hidden), undefined);
        assert.equal(searchDestination(undefined, match.href, key, available), undefined);
      }
    }
    assert.equal(deviceSearch(devices, "设备台账")?.entry, source === defaultGroups ? "devices" : undefined);
    for (const word of ["", "设备", "导入", "台账", "航巡", "报告", "航巡 报告", "登记", "设备清单"]) {
      assert.equal(deviceSearch(devices, word), undefined);
    }
  }
});

test("站内记录只按已登记的完整词切换外层页签，限定当前入口和身份", () => {
  const custom = workspaceGroups({ ...layout, nodes: nodes.map((node) => ({ ...node, enabled: true })) });
  for (const source of [defaultGroups, custom]) {
    const available = source.flatMap((group) => group.items);
    const hidden = accountGroups(source, ["records"]).flatMap((group) => group.items);
    const records = available.find((page) => page.id === "records");
    assert.ok(records);
    for (const [entry, terms] of [
      ["production", "年度生产任务 年度生产记录"],
      ["inspections", "年度巡检任务 年度巡检记录"],
      ["defects", "缺陷记录 站内缺陷记录"],
      ["exchange", "采集与共享 数据采集 数据共享 数据监控 订阅 本地投递 收件箱 拒收告警 延迟告警 投递监控"],
    ]) {
      for (const word of terms.split(" ")) {
        const [first] = searchGroups(word, [], available)[0].links;
        assert.equal(first.page.id, records.id, word);
        const target = recordSearch(first.page, `　${word} `);
        assert.ok(target);
        assert.equal(target.entry, entry);
        assert.equal(target.href, `/dashboard/records?menu=search-${entry}`);
        const pending = { ...target, scope: key };
        assert.equal(searchDestination(pending, target.href, key, available), pending);
        assert.equal(searchDestination(pending, target.href, marker, available), undefined);
        assert.equal(searchDestination(pending, target.href, key, hidden), undefined);
        assert.equal(searchDestination(undefined, target.href, key, available), undefined);
        assert.equal(searchDestination(pending, `${target.href}&other=1`, key, available), undefined);
        assert.ok(available.every((page) => page.id === records.id || !recordSearch(page, word)));
      }
    }
    for (const query of [
      "",
      records.group,
      records.title,
      "年度",
      "生产任务",
      "巡检",
      "缺陷",
      "记录",
      "采集",
      "共享",
      "年度 巡检任务",
      "本站操作记录",
    ]) {
      assert.equal(recordSearch(records, query), undefined, query);
    }
    assert.equal(recordSearch({ ...records, topics: [] }, "缺陷记录"), undefined);
    assert.equal(recordSearch({ ...records, url: "/dashboard/safety" }, "年度巡检任务"), undefined);
  }
});

test("巡检标准和安全业务按完整名称定位可见页签，字段、泛词、周月报及其他页面保持原行为", () => {
  const custom = workspaceGroups({ ...layout, nodes: nodes.map((node) => ({ ...node, enabled: true })) });
  for (const source of [defaultGroups, custom]) {
    const available = source.flatMap((group) => group.items);
    for (const [id, entry, terms] of [
      ["standards", "library", "巡检标准 标准库 巡视标准 标准版本"],
      ["standards", "plans", "巡检方案配置 方案启停 关联标准 标准引用"],
      ["equipment", "events", "不安全事件 安全事件"],
      ["equipment", "tools", "安全工器具管理 安全工器具 工器具台账"],
      ["safety", "inspections", "安全生产检查 安全检查"],
      ["safety", "hazards", "隐患排查治理 安全隐患排查 隐患治理 隐患整改"],
      ["checklists", "catalog", "其他检查项维护 检查项管理"],
      ["checklists", "monthly", "月度检查填报 月检填报 月度检查表"],
      ["training", "records", "培训工作填报 培训记录 月度培训"],
      ["training", "certificates", "安全持证管理 证件台账 证书管理"],
      ["training", "statistics", "持证情况统计 持证统计 证件统计"],
    ]) {
      const hidden = accountGroups(source, [id]).flatMap((group) => group.items);
      for (const word of terms.split(" ")) {
        const [first] = searchGroups(word, [], available)[0].links;
        assert.equal(first.page.id, id, word);
        const target = namedTabSearch(first.page, `　${word} `);
        assert.ok(target);
        assert.equal(target.entry, entry);
        assert.equal(target.href, `/dashboard/${id}?menu=search-${entry}`);
        const pending = { ...target, scope: key };
        assert.equal(searchDestination(pending, target.href, key, available), pending);
        assert.equal(searchDestination(pending, target.href, marker, available), undefined);
        assert.equal(searchDestination(pending, target.href, key, hidden), undefined);
        assert.equal(searchDestination(undefined, target.href, key, available), undefined);
        assert.equal(searchDestination(pending, `${target.href}&other=1`, key, available), undefined);
        assert.deepEqual(searchGroups(word, [target.url], hidden), []);
        assert.ok(available.every((page) => page.id === id || !namedTabSearch(page, word)));
      }
    }
    for (const query of [
      "巡检方案",
      "标准",
      "方案",
      "版本对比",
      "事件",
      "工器具",
      "培训",
      "安全 工器具",
      "隐患",
      "责任人",
      "检查单位",
      "证件类别",
      "安全管理周报",
      "安全管理月报",
      "月度检查",
      "检查类别",
      "检查月报",
      "历史月份",
    ]) {
      assert.ok(
        available.every((page) => !namedTabSearch(page, query)),
        query,
      );
    }
  }
});

test("单栏切换始终保留唯一可见入口，全部隐藏时不恢复标签", () => {
  const state = { ...initialWorkspace, path: production, tabs: [production], recent: [production] };
  for (const enabled of ["tasks", "requests", "none"]) {
    const available = workspaceGroups({
      ...layout,
      nodes: nodes.map((node) => ({
        ...node,
        enabled: !node.component?.startsWith("production/") || node.component === `production/${enabled}`,
      })),
    }).flatMap((group) => group.items);
    const expected = enabled === "none" ? undefined : `${production}?menu=${enabled}`;
    for (const tab of ["requests", "tasks"]) {
      const target = menuSelection(production, tab, available);
      assert.equal(target, expected);
      const view = visibleWorkspace(state, available, target ? { [production]: target } : {});
      assert.equal(view.current?.url, expected);
      assert.deepEqual(view.tabs, expected ? [expected] : []);
      assert.deepEqual(view.recent, view.tabs);
    }
  }
});

test("默认和定制均只索引可见的台账、类别、预审和审核入口", () => {
  const custom = workspaceGroups({ ...layout, nodes: nodes.map((node) => ({ ...node, enabled: true })) });
  for (const source of [defaultGroups, custom]) {
    const lookup = (query: string, hidden: string[] = []) =>
      searchGroups(
        query,
        [],
        accountGroups(source, hidden).flatMap((group) => group.items),
      ).flatMap((group) => group.links.map(({ page }) => page.id));
    assert.deepEqual(lookup("设备台账"), source === custom ? ["assets", "devices"] : ["devices", "assets"]);
    assert.deepEqual(lookup("缺陷故障类别"), ["knowledge", "defects"]);
    for (const [query, id, other, old] of [
      ["导入台账", "devices", "assets", "设备台账"],
      ["设备清单", "assets", "devices", "设备台账"],
      ["缺陷类别管理", "defects", "knowledge", "缺陷故障类别"],
      ["查看案例", "knowledge", "defects", "缺陷故障类别"],
    ]) {
      assert.deepEqual(lookup(query, [other]), [id]);
      assert.deepEqual(lookup(query, [id]), []);
      assert.deepEqual(lookup(old, [other]), [id]);
    }
    for (const query of ["生产任务审核", "执行前预审", "结果审核", "新建方案并送审"]) {
      assert.ok(lookup(query).length);
      assert.deepEqual(lookup(query, ["production"]), []);
    }
  }
});

test("停用上级、单项、共享页面的子项均不出现在搜索和最近入口", () => {
  const recent = [
    "/dashboard/reports",
    "/dashboard/plans",
    `${organization}?menu=menus`,
    `${production}?menu=tasks`,
    "/dashboard/daily",
    "/dashboard/energy",
    "/dashboard/records",
    "/dashboard/defects",
  ];
  const [last, all] = searchGroups("", recent, visible);
  assert.deepEqual(
    last.links.map(({ page }) => page.url),
    recent.slice(4, 7),
  );
  assert.deepEqual(
    all.links.map(({ page }) => page.url),
    urls,
  );
  for (const phrase of ["生产月报", "生产电量年度统计", "菜单管理", "权限标识", "用户名称", "生产任务执行"]) {
    assert.deepEqual(searchGroups(phrase, recent, visible), [], phrase);
  }
  // 巡检标准仍可配置方案，不能因为停用巡检方案入口而屏蔽另一项业务。
  assert.deepEqual(
    searchGroups("巡检方案", recent, visible)[0].links.map(({ page }) => page.url),
    ["/dashboard/standards"],
  );
  for (const [query, url] of [
    ["角色 权限", `${organization}?menu=roles`],
    ["预审", `${production}?menu=requests`],
    ["发电日报", "/dashboard/daily"],
    ["设备台账", "/dashboard/assets"],
  ]) {
    assert.equal(searchGroups(query, [], visible)[0].links[0].page.url, url, query);
  }
});

test("隐藏已打开、已固定、最近关闭的目标，恢复后不丢原始标签、别名及顺序", () => {
  const tabs = ["/dashboard/reports", organization, production, "/dashboard/daily", "/dashboard/defects"];
  const state = {
    ...initialWorkspace,
    path: organization,
    tabs,
    pinned: tabs.slice(0, 2),
    recent: [...tabs].reverse(),
    closed: ["/dashboard/plans", "/dashboard/records"],
  };
  const original = structuredClone(state);
  const selections = { [organization]: `${organization}?menu=roles`, [production]: `${production}?menu=tasks` };
  const result = visibleWorkspace(state, visible, selections);
  assert.equal(result.current?.title, "角色管理");
  assert.deepEqual(result.tabs, [selections[organization], ...tabs.slice(3)]);
  assert.deepEqual(result.pinned, [organization]);
  assert.deepEqual(result.closed, ["/dashboard/records"]);
  assert.deepEqual(
    tabGroups(result, state.path).flatMap((group) => group.items),
    [selections[organization], "/dashboard/defects", "/dashboard/daily"],
  );
  assert.equal(visibleWorkspace(state, visible, { [organization]: `${organization}?menu=menus` }).current, undefined);
  assert.deepEqual(state, original);
  const restored = visibleWorkspace(state, pages, selections);
  assert.equal(restored.current?.title, "组织与授权");
  assert.deepEqual(restored.tabs, original.tabs);
  assert.deepEqual(restored.closed, original.closed);
  assert.equal(searchGroups("权限标识", [])[0].links[0].page.url, organization);
  assert.deepEqual(
    defaultGroups.flatMap((group) => group.items),
    pages,
  );
});

test("组织调整历史沿用最近有效的分栏，标签、顶栏和最近访问跟随该分栏的新分组", () => {
  const moved = nodes.map((item) => (item.id === "grants" ? { ...item, parentId: "work", sort: 4 } : item));
  const available = workspaceGroups({ ...layout, nodes: moved }).flatMap((g) => g.items);
  const previous = menuSelection(organization, "grants", available);
  assert.equal(previous, `${organization}?menu=grants`);
  const target = menuSelection(organization, "history", available, previous);
  assert.equal(target, previous);
  const state = {
    ...initialWorkspace,
    path: organization,
    tabs: [organization],
    recent: [organization],
    pinned: [organization],
  };
  const result = visibleWorkspace(state, available, { [organization]: target });
  assert.equal(result.current?.group, "巡检管理");
  assert.equal(result.current?.title, "电站授权");
  assert.deepEqual(result.tabs, [previous]);
  assert.deepEqual(result.pinned, [organization]);
  assert.deepEqual(
    searchGroups("", result.recent, available)[0].links.map(({ page }) => page.url),
    [previous],
  );
  assert.equal(menuSelection(organization, "roles", available, target), `${organization}?menu=roles`);
  assert.equal(visibleWorkspace(state, pages, {}).current?.title, "组织与授权");
});

test("重读中连选可见分栏再进调整历史，完成后保留最后一项，停用项不抢占", () => {
  const moved = {
    ...layout,
    nodes: nodes.map((item) => (item.id === "roles" ? { ...item, parentId: "work", sort: 4 } : item)),
  };
  const available = workspaceGroups(moved).flatMap((g) => g.items);
  const saved = menuMarker(key, moved);
  const before = `${organization}?menu=roles`;
  const expected = `${organization}?menu=grants`;
  const state = { ...initialWorkspace, path: organization, tabs: [organization], recent: [organization] };
  let last = pendingOrganizationTab(saved, "roles", available);
  for (const current of ["departments", "grants", "users", "history"]) {
    last = pendingOrganizationTab(saved, current, available, last);
  }
  assert.equal(last?.href, expected);
  assert.equal(visibleWorkspace(state, available, { [organization]: before }).current?.group, "巡检管理");
  const confirmed = pendingOrganizationTab(menuMarker(key, structuredClone(moved)), "history", available, last);
  const target = menuSelection(organization, "history", available, confirmed?.href ?? before);
  assert.equal(target, expected);
  const result = visibleWorkspace(state, available, { [organization]: target });
  assert.equal(result.current?.group, "组织与授权");
  assert.deepEqual(result.tabs, [expected]);
  assert.equal(searchGroups("", result.recent, available)[0].links[0].page.id, "organization/grants");
  assert.equal(menuSelection(organization, "history", available, target), expected);
});

test("重读暂记不跨身份、站点或方案，失效、停用及恢复默认时不重放", () => {
  const first = menuScope("S1", "operator", true, "a".repeat(32));
  assert.ok(first);
  const saved = menuMarker(first, layout);
  const last = pendingOrganizationTab(saved, "grants", visible);
  assert.ok(last);
  for (const scope of [
    key,
    menuScope("S1", "operator", true, "b".repeat(32)),
    menuScope("S1", "reviewer", true, "a".repeat(32)),
    menuScope("S2", "operator", true, "a".repeat(32)),
  ]) {
    assert.ok(scope);
    assert.equal(pendingOrganizationTab(menuMarker(scope, layout), "history", visible, last), undefined);
  }
  const hidden = visible.filter((page) => page.id !== "organization/grants");
  assert.equal(pendingOrganizationTab(saved, "history", hidden, last), undefined);
  assert.equal(pendingOrganizationTab(saved, "history", pages, last), undefined);
  assert.equal(pendingOrganizationTab(undefined, "history", visible, last), undefined);
  assert.equal(
    pendingOrganizationTab(menuMarker(first, { ...layout, version: 3 }), "history", visible, last),
    undefined,
  );
  const changed = nodes.map((item) => (item.id === "grants" ? { ...item, enabled: false } : item));
  assert.equal(
    pendingOrganizationTab(menuMarker(first, { ...layout, nodes: changed }), "history", visible, last),
    undefined,
  );
});

test("调整历史不会恢复停用项、借用生产入口或显示全部停用的组织组", () => {
  const prior = `${organization}?menu=grants`;
  assert.equal(menuSelection(organization, "menus", visible, prior), prior);
  for (const stale of [`${organization}?menu=menus`, `${production}?menu=requests`, undefined]) {
    assert.equal(menuSelection(organization, "history", visible, stale), `${organization}?menu=roles`);
  }
  const hidden = workspaceGroups({
    ...layout,
    nodes: nodes.map((item) => (item.id === "system" ? { ...item, enabled: false } : item)),
  }).flatMap((g) => g.items);
  assert.equal(menuSelection(organization, "history", hidden, prior), undefined);
  const state = { ...initialWorkspace, path: organization, tabs: [organization], recent: [organization] };
  const result = visibleWorkspace(state, hidden, { [organization]: prior });
  assert.equal(result.current, undefined);
  assert.deepEqual(result.tabs, []);
  assert.deepEqual(result.recent, []);
});

test("混合链接优先定位工单，一次消费冲突参数，后续单独菜单和再次定位各自有效", () => {
  const id = `prod-${"a".repeat(32)}`;
  const params = new URLSearchParams(`menu=requests&taskId=${id}&station=S1&keep=1&menu=tasks&keep=2`);
  assert.deepEqual(consumeRecordTarget(params, "S1"), { id });
  assert.equal(params.toString(), "keep=1&keep=2");
  assert.equal(consumeRecordTarget(params, "S2"), undefined);
  const next = new URLSearchParams("menu=requests");
  assert.equal(consumeRecordTarget(next, "S1"), undefined);
  assert.equal(next.get("menu"), "requests");
  assert.deepEqual(consumeRecordTarget(new URLSearchParams(`taskId=${id}&station=S1&menu=requests`), "S1"), { id });
});

test("混合链接错站、缺项及重复字段只给记录错误，切站后不能继承原单或预审目标", () => {
  const id = `prod-${"b".repeat(32)}`;
  for (const query of [
    `taskId=${id}&station=S2`,
    `taskId=${id}`,
    "station=S1",
    "taskId=bad&station=S1",
    `taskId=${id}&station=S1&station=S2`,
    `taskId=${id}&station=S1&taskId=${id}`,
  ]) {
    const params = new URLSearchParams(`${query}&menu=requests`);
    const target = consumeRecordTarget(params, "S1");
    assert.equal(target?.id, undefined);
    assert.match(target?.error ?? "", query === `taskId=${id}&station=S2` ? /电站不一致/ : /记录链接无效/);
    assert.equal(params.toString(), "");
    assert.equal(consumeRecordTarget(params, "S2"), undefined);
  }
});

test("全停用仍保留未映射业务，陌生组件不能拼成链接", () => {
  const future = [group("future", "虚构扩展", 6), entry("future", "other", "/dashboard/energy", "同名扩展", 1)];
  const retained = workspaceGroups({
    ...layout,
    nodes: [...nodes.map((item) => ({ ...item, enabled: false })), ...future],
  });
  const links = retained.flatMap((g) => g.items.map((item) => item.url));
  assert.deepEqual(
    links,
    pages
      .filter(
        (item) =>
          ![
            "daily",
            "reports",
            "stations",
            "assets",
            "devices",
            "production",
            "organization",
            "plans",
            "tasks",
          ].includes(item.id),
      )
      .map((item) => item.url),
  );
  assert.ok(links.includes("/dashboard/energy"));
  assert.ok(links.includes("/dashboard/records"));
  assert.ok(retained.every((g) => g.items.length > 0));
});

const directory = {
  stationId: "S1",
  menuLayoutEditing: true,
  menus: nodes.map(({ enabled: _enabled, ...node }) => node),
};
const navigation = { ...layout, roleId: null, nodes: menuProjection(nodes) };
function reader(changes: Record<string, unknown> = {}, reads: string[] = []) {
  const replies: Record<string, unknown> = {
    organization: directory,
    "organization/menu-layout": layout,
    "organization/menu-layout/navigation": navigation,
    ...changes,
  };
  return async (path: string) => {
    reads.push(path);
    assert.ok(Object.hasOwn(replies, path));
    return replies[path];
  };
}

test("演示角色、账号稳定标识与站点分别隔离，初始方案不应用，重读只接受当前范围保存的版本", async () => {
  const scopes = [
    key,
    menuScope("S1", "manager", false),
    menuScope("S1", "reviewer", false),
    menuScope("S1", "operator", true, "a".repeat(32)),
    menuScope("S1", "operator", true, "b".repeat(32)),
    menuScope("S1", "reviewer", true, "a".repeat(32)),
  ];
  assert.equal(new Set(scopes).size, scopes.length);
  assert.ok(!scopes.includes(menuScope("S2", "manager", false)));
  assert.equal(menuScope("S1", "operator", true), undefined);
  assert.equal(menuScope("", "manager", false), undefined);
  assert.equal(menuMarker(key, { ...layout, version: 1, savedAt: null }), undefined);
  for (const scope of scopes) {
    assert.ok(scope);
    const own = menuMarker(scope, layout);
    assert.ok(own);
    assert.equal(await verifyMenu("S1", scope, own, reader()), layout);
    if (scope !== key) await assert.rejects(verifyMenu("S1", scope, marker, reader()), /过期/);
  }
  assert.ok(!marker.includes("用户管理") && !marker.includes("查看"));
  await assert.rejects(verifyMenu("S2", key, marker, reader()), /站点/);
});

test("旧服务无方案读写，错站、错版、同版异内容和岗位预览均不能替换工作台", async () => {
  const reads: string[] = [];
  await assert.rejects(
    verifyMenu("S1", key, marker, reader({ organization: { ...directory, menuLayoutEditing: undefined } }, reads)),
    /不支持/,
  );
  assert.deepEqual(reads, ["organization"]);
  const repeated = directory.menus.map((node) => (node.id === "daily" ? { ...node, component: "tasks" } : node));
  await assert.rejects(
    verifyMenu("S1", key, marker, reader({ organization: { ...directory, menus: repeated } })),
    /组件/,
  );
  const incomplete = directory.menus.map((node) => (node.id === "daily" ? { ...node, name: null } : node));
  await assert.rejects(
    verifyMenu("S1", key, marker, reader({ organization: { ...directory, menus: incomplete } })),
    /名称/,
  );
  for (const patch of [
    { stationId: "S2" },
    { version: 3 },
    { savedAt: "2026-12-02T01:02:03+08:00" },
    { applied: true },
    { fictional: false },
    { nodes: nodes.slice(1) },
    { nodes: nodes.map((item) => (item.id === "monthly" ? { ...item, enabled: false } : item)) },
  ]) {
    await assert.rejects(
      verifyMenu("S1", key, marker, reader({ "organization/menu-layout": { ...layout, ...patch } })),
      /过期/,
    );
  }
  for (const patch of [
    { stationId: "S2" },
    { version: 3 },
    { roleId: "preview" },
    { nodes: [] },
    { nodes: [...navigation.nodes].reverse() },
  ]) {
    await assert.rejects(
      verifyMenu("S1", key, marker, reader({ "organization/menu-layout/navigation": { ...navigation, ...patch } })),
      /导航/,
    );
  }
  await assert.rejects(
    verifyMenu("S1", key, marker, async () => {
      throw new Error("读取失败");
    }),
    /读取失败/,
  );
});
