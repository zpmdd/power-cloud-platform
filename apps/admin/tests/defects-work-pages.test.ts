import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import {
  CategoryActions,
  CategoryCommands,
  type CategoryView,
  resumeCategoryHistory,
} from "../src/app/dashboard/defects/category-dialog";
import { RemovalSummary } from "../src/app/dashboard/defects/category-removal";
import { CategoryList, categoryTargets } from "../src/app/dashboard/defects/category-work";
import {
  categoryRemovalRequest,
  matchesCategoryRemoval,
  type RemovedCategory,
} from "../src/app/dashboard/defects/defects";
import { DateFields, rangeError } from "../src/app/dashboard/defects/query-controls";
import { ReportedChart } from "../src/app/dashboard/defects/statistics";
import { periodCounts, periodCsv } from "../src/app/dashboard/defects/statistics-period";
import { StatisticsTables } from "../src/app/dashboard/defects/statistics-work";
import { renderCommands } from "./defect-menu";
import assert from "node:assert/strict";
import test from "node:test";

test("虚构类别按所选设备类型分页，行首可勾选并显示时限和开关", () => {
  const categories = Array.from({ length: 11 }, (_, i) => ({
    id: `demo-${i}`,
    deviceType: "逆变器",
    name: `虚构类别${i}`,
    limitHours: 24,
    enabled: i !== 1,
    version: 1,
  }));
  const html = renderToStaticMarkup(
    createElement(CategoryList, {
      deviceType: "逆变器",
      keyword: "",
      setKeyword: () => undefined,
      types: ["逆变器", "箱变"],
      categories: [...categories, { ...categories[0], id: "demo-box", deviceType: "箱变", name: "虚构箱变类别" }],
      readOnly: false,
      choose: () => undefined,
      reload: () => undefined,
      select: () => undefined,
    }),
  );
  assert.match(html, /全选本页[\s\S]+类别名称[\s\S]+消缺时限（h）[\s\S]+状态[\s\S]+操作/);
  assert.equal(html.match(/aria-label="选择类别 /g)?.length, 10);
  assert.equal(html.match(/role="switch"/g)?.length, 10);
  const removals = html.match(/<button[^>]*aria-label="[^"]*移出目录"[^>]*>.*?<\/button>/g) ?? [];
  assert.equal(removals.length, 1);
  assert.match(removals[0], /将所选类别移出目录/);
  assert.match(removals[0], /disabled=""/);
  const body = html.split("<tbody>")[1].split("</tbody>")[0];
  assert.equal(body.match(/aria-haspopup="menu"/g)?.length, 10);
  assert.doesNotMatch(body, /<svg/);
  for (const item of categories.slice(0, 2)) {
    assert.ok(body.includes(`aria-label="更多操作 · 类别 ${item.name} · ${item.id}"`));
    assert.ok(body.includes(`aria-label="修改类别 ${item.name}"`));
    const menu = renderCommands(
      createElement(CategoryCommands, {
        item,
        show: () => undefined,
        remove: { disabled: false, open: () => undefined },
      }),
    );
    assert.ok(menu.includes(`aria-label="类别历史 ${item.name}"`));
    assert.ok(menu.includes(`aria-label="将类别 ${item.name} 移出目录"`));
    assert.doesNotMatch(menu, /aria-disabled="true"/);
  }
  const original = renderCommands(createElement(CategoryCommands, { item: categories[0], show: () => undefined }));
  assert.match(original, /历史.*停用/);
  assert.doesNotMatch(original, /移出目录/);
  assert.match(html, /虚构类别0<\/td><td>24<\/td>/);
  assert.match(html, /第 2 页/);
  assert.doesNotMatch(html, /虚构箱变类别/);
});

test("虚构类别的历史、移出和启停沿用本行更多入口", () => {
  const item = { id: "demo-line", name: "虚构接点", deviceType: "线路", limitHours: 24, enabled: true, version: 2 };
  const views: CategoryView[] = [];
  const show = (view: CategoryView) => views.push(view);
  const current = { name: "虚构现行目录行" } as HTMLButtonElement;
  const original = { name: "虚构管理窗行" } as HTMLButtonElement;
  const removals: unknown[] = [];
  const [history, remove] = CategoryCommands({
    item,
    show,
    remove: { disabled: false, open: (target, trigger) => removals.push({ target, trigger }) },
  }).props.children;
  history.props.select(current);
  remove.props.select(current);
  const [versions, toggle] = CategoryCommands({ item, show }).props.children;
  versions.props.select(original);
  toggle.props.select(original);
  assert.deepEqual(views, [
    { mode: "history", item, trigger: current },
    { mode: "history", item, trigger: original },
    { mode: "toggle", item, trigger: original },
  ]);
  assert.deepEqual(removals, [{ target: item, trigger: current }]);
});

test("虚构同名类别从历史返回原行入口，保留已移到筛选框的焦点", () => {
  const first = { id: "demo-a", name: "虚构接点", deviceType: "线路", limitHours: 24, enabled: true, version: 1 };
  const second = { ...first, id: "demo-b", deviceType: "箱变" };
  const html = renderToStaticMarkup(
    createElement(CategoryActions, {
      row: second,
      item: second,
      writable: false,
      show: () => undefined,
      select: () => undefined,
    }),
  );
  assert.match(html, /<button[^>]*data-category-history=""[^>]*>历史<\/button>/);

  const dialog = {};
  const doc = { body: {}, activeElement: dialog };
  function button() {
    return {
      isConnected: true,
      ownerDocument: doc,
      closest: (selector: string) => (selector === '[role="dialog"]' ? dialog : null),
      focus() {
        doc.activeElement = this;
      },
    };
  }
  const rows = [first, second].map((item) => ({
    dataset: { categoryId: item.id },
    history: button(),
    more: button(),
    querySelector(selector: string) {
      if (selector === "button[data-category-history]") return this.history;
      if (selector === 'button[aria-haspopup="menu"]') return this.more;
      return null;
    },
  }));
  const list = { rows } as unknown as HTMLTableSectionElement;
  resumeCategoryHistory(list, second.id, false);
  assert.equal(doc.activeElement, rows[1].history);
  doc.activeElement = doc.body;
  resumeCategoryHistory(list, second.id, true);
  assert.equal(doc.activeElement, rows[1].more);
  const filter = {};
  doc.activeElement = filter;
  resumeCategoryHistory(list, second.id, false);
  assert.equal(doc.activeElement, filter);
});

test("虚构类别按本页单选和操作行分别定位到各自的类别版本", () => {
  const first = { id: "demo-a", name: "虚构接点", deviceType: "线路", limitHours: 24, enabled: true, version: 2 };
  const second = { ...first, id: "demo-b", name: "虚构导线", enabled: false, version: 3 };
  const { single, items } = categoryTargets([first, second], new Set([second.id]), [second, first]);
  assert.equal(single, second);
  assert.equal(items.get(first.id), first);
});

test("虚构类别按原站和原版核对移出信息及下一版回执", () => {
  const station = { id: "sample-station", name: "虚构示范站" };
  const item = { id: "demo-line", name: "虚构接点", deviceType: "线路", limitHours: 24, enabled: true, version: 2 };
  const html = renderToStaticMarkup(createElement(RemovalSummary, { station, item }));
  assert.match(html, /虚构示范站.*sample-station.*demo-line.*虚构接点.*线路.*24 小时.*已启用.*V2/);
  const reason = "虚构目录整理";
  const request = categoryRemovalRequest(station.id, item, true, ` ${reason} `);
  assert.ok(request);
  assert.deepEqual(request, { stationId: station.id, ...item, confirmed: true, reason });
  const receipt: RemovedCategory = {
    ...item,
    enabled: false,
    version: 3,
    action: "remove",
    role: "operator",
    at: "2026-05-02T10:00:00+08:00",
    reason,
  };
  assert.ok(matchesCategoryRemoval(request, receipt));
});

test("虚构缺陷类别重读后仍按同一设备类型和名称关键字显示新结果", () => {
  const current = { id: "sample-line", deviceType: "线路", name: "虚构接点", limitHours: 24 };
  const render = (limitHours: number) =>
    renderToStaticMarkup(
      createElement(CategoryList, {
        deviceType: current.deviceType,
        keyword: "接点",
        setKeyword: () => undefined,
        choose: () => undefined,
        types: ["线路", "箱变"],
        categories: [
          { ...current, limitHours },
          { ...current, id: "sample-other", name: "虚构导线" },
          { ...current, id: "sample-box", deviceType: "箱变", name: "虚构箱变接点" },
        ],
        readOnly: true,
        reload: () => undefined,
        select: () => undefined,
      }),
    );
  assert.match(render(24), /虚构接点<\/td><td>24<\/td>/);
  const updated = render(12);
  assert.match(updated, /value="接点"/);
  assert.match(updated, /虚构接点<\/td><td>12<\/td>/);
  assert.equal(updated.match(/aria-label="选择类别 /g)?.length, 1);
});

const dates = { startDate: "2026-04-01", endDate: "2026-04-20" };

test("报缺日期保留单边查询、起止名称和按需范围说明", () => {
  for (const [start, end] of [
    ["2026-04-01", ""],
    ["", "2026-04-30"],
  ]) {
    const error = rangeError("报缺", start, end);
    assert.equal(error, "");
    const html = renderToStaticMarkup(
      createElement(DateFields, {
        kind: "报缺",
        start,
        end,
        error,
        change: () => undefined,
      }),
    );
    assert.match(html, /aria-label="报缺开始日期"/);
    assert.match(html, /aria-label="报缺结束日期"/);
    assert.match(html, /aria-description="[^"]*东八区[^"]*包含起止日/);
    const hint = html.match(/<button[^>]*aria-label="报缺日期范围"[^>]*>/)?.[0] ?? "";
    assert.match(hint, /type="button"/);
    assert.match(hint, /aria-expanded="false"/);
    assert.equal(html.replace(/<[^>]*>/g, "").trim(), "至");
  }
});

test("缺陷统计首屏保留三项页签和站级八列表头", () => {
  const counts = periodCounts([], dates);
  assert.equal(counts.rate, null);
  const html = renderToStaticMarkup(createElement(StatisticsTables, { counts }));
  assert.match(html, /缺陷统计[\s\S]+按设备类型[\s\S]+按缺陷类别/);
  assert.deepEqual(
    Array.from(html.matchAll(/<th>([^<]+)<\/th>/g), (match) => match[1]),
    [
      "电站名称",
      "核定容量（MW）",
      "期内新增缺陷",
      "期内逾期完成",
      "期内合格",
      "期内未完成",
      "消缺合格率（%）",
      "消缺完成率（%）",
    ],
  );
  assert.match(html, /请选择电站/);
  assert.doesNotMatch(html, /<figure/);
});

test("虚构工单按东八区报缺日期分组，跨月只显示有记录的月份，未记时单列", () => {
  const draw = (...times: string[]) =>
    renderToStaticMarkup(createElement(ReportedChart, { records: times.map((reportedAt) => ({ reportedAt })) }));
  const april = "2026-03-31T16:00:00Z";
  const days = draw("2026-04-03T09:00:00+08:00", april, "");
  assert.match(days, /2026-04-01，报缺工单 1 条.*2026-04-03，报缺工单 1 条/);
  assert.match(days, /报缺时间不明 1 条/);
  assert.doesNotMatch(days, /2026-04-02/);
  const months = draw("2026-06-01T11:00:00+08:00", april, "2026-04-03T09:00:00+08:00");
  assert.match(months, /2026-04，报缺工单 2 条.*2026-06，报缺工单 1 条/);
  assert.doesNotMatch(months, /2026-05/);
  assert.match(draw(""), /报缺时间不明，无法按日期统计/);
});

test("缺陷统计按东八区截止日核对虚构报缺，横表与页面同值", () => {
  const site = { id: "demo", name: "虚构示范站", capacityMW: 55, approvedMW: 48, owner: "虚构业主" };
  const reportedAt = "2026-03-31T16:00:00Z";
  const counts = periodCounts(
    [
      { reportedAt, status: "archived", archivedAt: "2026-04-20T15:59:59Z" },
      { reportedAt, status: "archived", archivedAt: "2026-04-20T16:00:00Z" },
      { reportedAt, status: "reported" },
    ],
    dates,
  );
  const html = renderToStaticMarkup(
    createElement(StatisticsTables, {
      site,
      counts,
      records: [{ reportedAt }, { reportedAt }, { reportedAt }],
      stats: {
        stationId: "demo",
        total: 3,
        open: 1,
        byStatus: { reported: 1, submitted: 0, returned: 0, archived: 2 },
        byDeviceType: { 逆变器: 3 },
        byCategory: { "demo-category": 3 },
      },
    }),
  );
  assert.match(html, /本地演示口径/);
  assert.match(html, /期内完成 1 条 \/ 新增 3 条/);
  assert.match(html, /2026-04-01，报缺工单 3 条/);
  assert.deepEqual(
    Array.from(html.matchAll(/<td[^>]*>([^<]*)<\/td>/g), (match) => match[1]),
    [site.name, "48", "3", "—", "—", "2", "—", "33.33"],
  );
  const csv = decodeURIComponent(periodCsv(site, dates, counts));
  assert.ok(csv.includes('"虚构示范站",48,3,,,2,,"33.33",1,0,'));
});

test("缺陷统计跨月筛选仅计报缺当月明确归档的虚构工单", () => {
  const counts = periodCounts(
    [
      { reportedAt: "2026-04-30T21:00:00+08:00", status: "archived", archivedAt: "2026-05-01T09:00:00+08:00" },
      { reportedAt: "2026-05-01T09:00:00+08:00", status: "archived", archivedAt: "2026-05-02T10:00:00+08:00" },
    ],
    { startDate: "2026-04-30", endDate: "2026-05-02" },
  );
  assert.deepEqual(counts, { added: 2, completed: 1, unfinished: 1, rate: "50.00", unconfirmed: 0 });
});
