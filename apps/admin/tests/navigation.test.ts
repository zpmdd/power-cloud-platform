import { pageFor, pages, searchGroups, sidebarItems } from "../src/app/dashboard/_components/workspace/navigation";
import assert from "node:assert/strict";
import test from "node:test";

function results(query: string, recent: string[] = []) {
  return searchGroups(query, recent).flatMap((group) => group.links);
}

test("按业务入口定位，完整名称首先命中承载该功能的页面", () => {
  const routes = {
    stations: ["首页", "电站管理"],
    organization: ["用户管理", "角色管理", "菜单管理", "部门管理", "电站授权"],
    assets: [
      "设备运维中心",
      "地理位置",
      "基础数据",
      "设备台账详情",
      "设备型号",
      "设备模型分类",
      "设备位置标注",
      "设备台账统计",
    ],
    records: ["年度生产任务", "年度巡检任务", "缺陷记录"],
    devices: ["设备台账"],
    terminals: ["PAD终端"],
    daily: ["生产日报"],
    energy: ["月度对账"],
    metering: ["发电计划", "月度电量分析统计"],
    reports: ["生产电量月度统计", "生产电量年度统计"],
    assessments: ["两个细则管理"],
    production: [
      "生产计划方案",
      "生产方案",
      "工作任务下达",
      "生产任务新建",
      "生产任务审核",
      "生产任务执行",
      "生产任务维护",
    ],
    standards: ["巡检标准"],
    plans: ["巡检方案", "巡检任务新建"],
    tasks: ["巡检任务审核", "巡检任务维护"],
    inspections: ["任务执行情况统计"],
    defects: ["缺陷故障管理", "消缺审核", "缺陷统计"],
    knowledge: ["缺陷知识中心", "缺陷故障类别", "缺陷共享管理"],
    safety: ["安全管理周报", "安全管理月报", "安全生产检查", "隐患排查治理"],
    equipment: ["不安全事件", "安全工器具管理"],
    tickets: ["两票管理"],
    checklists: ["其他检查项维护", "月度检查填报"],
    training: ["持证情况统计", "培训工作填报", "安全持证管理"],
  };
  for (const [route, queries] of Object.entries(routes)) {
    for (const query of queries) {
      const first = results(query)[0];
      assert.equal(first?.page.url, `/dashboard/${route}`, query);
      assert.ok(first.topic && first.page.group, query);
    }
  }
});

test("核对优先月度对账，完整报表词显示目标页签，短词和可见范围不变", () => {
  const report = pages.find((page) => page.id === "reports");
  assert.ok(report);
  // 定制菜单中生产月报排在月度对账之前。
  const custom = [{ ...report, title: "生产月报", short: "月报" }, ...pages.filter((page) => page !== report)];
  for (const available of [pages, custom]) {
    const hits = (query: string, hidden: string[] = []): string[][] => {
      const visible = hidden.length ? available.filter((page) => !hidden.includes(page.id)) : available;
      return searchGroups(query, [report.url], visible).flatMap(({ links }) =>
        links.map(({ page, topic }) => [page.id, topic]),
      );
    };
    assert.deepEqual(hits("核对"), [
      ["energy", "月度对账"],
      ["reports", "逐日核对"],
    ]);
    assert.deepEqual(hits("核对", ["reports"]), [["energy", "月度对账"]]);
    assert.deepEqual(hits("核对", ["energy"]), [["reports", "逐日核对"]]);
    assert.deepEqual(hits("核对", ["energy", "reports"]), []);
    assert.equal(hits("核")[0][0], "stations");
    assert.deepEqual(hits("　发电量报表 "), [["reports", "发电量报表"]]);
    assert.deepEqual(hits("发电量报表", ["reports"]), []);
    assert.deepEqual(hits("发电量 报表"), [["reports", "生产电量月度统计"]]);
    assert.deepEqual(hits("逐日核对"), [["reports", "逐日核对"]]);
    assert.deepEqual(hits("上网月报"), [["reports", "上网月报"]]);
  }
});

test("演练查询服从原页面可见范围，隐藏后最近记录不再命中", () => {
  for (const [word, id, topic] of [
    ["低电告警", "devices", "航巡演练"],
    ["周期计划", "devices", "航巡演练"],
    ["到点回执", "devices", "航巡演练"],
    ["延迟告警", "records", "采集与共享"],
    ["红外复检", "devices", "影像判读"],
    ["复检趋势", "devices", "航巡报告"],
    ["数据监控", "records", "采集与共享"],
    ["模拟许可", "tickets", "两票流程演练"],
  ]) {
    const first = results(word)[0];
    assert.deepEqual([first.page.id, first.topic], [id, topic]);
    const visible = pages.filter((page) => page.id !== id);
    assert.deepEqual(searchGroups(word, [first.page.url], visible), []);
  }
});

test("默认导航的组名组合兼容全称、短名、词序和全角输入", () => {
  for (const query of ["电站 终端", "电站 ＰＡＤ终端", "终端 电站与设备", "电站与设备 PAD终端"]) {
    assert.equal(results(query)[0].page.id, "terminals", query);
  }
  assert.deepEqual(results("计划 部门"), []);
});

test("别名返回对应主题和分组，兼容中英文间隔、全角与词序", () => {
  for (const [query, title, topic, group] of [
    ["审核 消缺", "缺陷与消缺", "消缺审核", "缺陷管理"],
    [" 新建生产任务 ", "生产任务", "生产任务新建", "生产与巡检"],
    ["安全检查", "检查与隐患", "安全生产检查", "安全管理"],
    ["经纬度", "设备运维中心", "设备位置标注", "电站与设备"],
    ["电站与设备 位置标注", "设备运维中心", "设备位置标注", "电站与设备"],
    ["生产任务 批量审核", "生产任务", "生产任务审核", "生产与巡检"],
    ["  ｐＡＤ　终端  ", "PAD终端", "PAD终端", "电站与设备"],
    ["角色 权限", "组织与授权", "角色管理", "系统管理"],
    ["上网电量年报", "电量报表", "上网年报", "电量管理"],
    ["计划日期", "巡检任务", "巡检任务执行", "生产与巡检"],
  ]) {
    const match = results(query)[0];
    assert.deepEqual([match.page.title, match.topic, match.page.group], [title, topic, group], query);
  }
});

test("空输入保留最近三页与侧栏顺序，搜索时一个页面只占一个键盘选项", () => {
  const recent = ["/dashboard/tasks", "/dashboard/production", "/dashboard/defects", "/dashboard/energy"];
  const [visited, all] = searchGroups("　", recent);
  assert.deepEqual(
    visited.links.map(({ page }) => page.url),
    recent.slice(0, 3),
  );
  assert.deepEqual(
    all.links.map(({ page }) => page.id),
    sidebarItems.flatMap((group) => group.items.map((item) => item.id)),
  );
  const matches = results("审核", recent);
  assert.equal(new Set(matches.map((match) => match.page.url)).size, matches.length);
  assert.equal(results("消缺审核", recent)[0].page.url, "/dashboard/defects");
  assert.deepEqual(results("没有对应的工作台功能", recent), []);
});

test("标题和英文路由仍可检索，命中结果只使用已注册页面", () => {
  for (const page of pages) {
    assert.equal(results(page.title)[0].page, page);
    assert.equal(results(page.id)[0].page, page);
    assert.equal(pageFor(page.url, pages), page);
  }
  const group = "安全管理";
  const inGroup = pages.filter((page) => page.group === group);
  assert.deepEqual(
    results(group)
      .map((item) => item.page)
      .filter((page) => page.group === group),
    inGroup,
  );
  assert.ok(!results("", ["/dashboard/unknown"]).some(({ page }) => page.url === "/dashboard/unknown"));
});
