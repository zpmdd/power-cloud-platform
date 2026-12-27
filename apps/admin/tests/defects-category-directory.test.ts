import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { CategoryVersions } from "../src/app/dashboard/defects/category-dialog";
import { CategoryList } from "../src/app/dashboard/defects/category-work";
import { DefectSummary } from "../src/app/dashboard/defects/defect-detail";
import { type Defect, type RemovedCategory, validReportCategories } from "../src/app/dashboard/defects/defects";
import { RemovedCategories } from "../src/app/dashboard/defects/removed-categories";
import { Statistics } from "../src/app/dashboard/defects/statistics";
import { recordCategories } from "../src/app/dashboard/defects/use-defect-report";
import { WorkSummary } from "../src/app/dashboard/defects/work-summary";
import assert from "node:assert/strict";
import test from "node:test";

const candidate = { id: "demo-a", deviceType: "线路", name: "虚构线路类别", limitHours: 12, version: 1 };
const categories = [
  { ...candidate, enabled: true },
  { ...candidate, id: "demo-b", name: "虚构停用类别", enabled: false, version: 2 },
];
const removed: RemovedCategory = {
  ...candidate,
  id: "demo-c",
  name: "虚构移出类别",
  limitHours: 36,
  enabled: false,
  version: 3,
  action: "remove",
  role: "operator",
  at: "2026-05-02T10:00:00+08:00",
  reason: "虚构目录整理",
};
const report = { categories, removedCategories: [removed] };
const controls = { select: () => undefined, reload: () => undefined, setKeyword: () => undefined };

test("虚构类别目录保留普通停用项，移出记录按原号只读展示", () => {
  assert.ok(validReportCategories([candidate], false));
  const current = renderToStaticMarkup(
    createElement(CategoryList, {
      ...controls,
      ...report,
      deviceType: "线路",
      types: ["线路"],
      keyword: "",
      choose: () => undefined,
      readOnly: false,
    }),
  );
  assert.match(current, /线路 · 2 条/);
  assert.match(current, /虚构停用类别/);
  assert.equal(current.match(/aria-label="选择类别 /g)?.length, 2);
  assert.doesNotMatch(current, /虚构移出类别/);
  const archive = renderToStaticMarkup(
    createElement(RemovedCategories, {
      ...controls,
      records: report.removedCategories,
      keyword: removed.id,
    }),
  );
  assert.match(archive, /虚构移出类别.*demo-c.*36.*移出目录 · V3.*虚构目录整理.*运行员.*2026-05-02 10:00:00/);
  assert.match(archive, /历版时限.*查看记录/);
  assert.doesNotMatch(archive, /checkbox|role="switch"|修改类别|新增|停用类别/);
});

test("虚构类别历版分别展示原名称、消缺时限和独立移出决定", () => {
  const rows = [
    {
      ...removed,
      version: 1,
      action: "create" as const,
      name: "虚构旧名",
      limitHours: 9,
      enabled: true,
      at: "2026-03-01T10:00:00+08:00",
      reason: "虚构新增",
    },
    { ...removed, version: 2, action: "update" as const, at: "2026-04-01T10:00:00+08:00", reason: "虚构调整" },
    removed,
  ];
  const history = renderToStaticMarkup(createElement(CategoryVersions, { rows }));
  assert.match(
    history,
    /V3 · 移出目录.*36 小时 · 已移出.*V2 · 变更.*36 小时 · 已停用.*V1 · 新增.*虚构旧名 · 9 小时 · 已启用/,
  );
});

test("虚构归档单按原号分组查名，两种详情保留原文且不推算当时时限", () => {
  const item: Defect = {
    id: "demo-order",
    stationId: "demo-site",
    deviceId: "demo-device",
    deviceName: "虚构设备",
    deviceType: "线路",
    categoryId: removed.id,
    categoryName: "虚构旧名",
    status: "archived",
    version: 4,
    description: "虚构历史记录",
    location: "",
    level: "general",
    shutdown: false,
    lostKwh: null,
    reportedAt: "2026-03-18T10:00:00+08:00",
    result: "",
  };
  const stats = renderToStaticMarkup(
    createElement(Statistics, {
      categories: recordCategories(report),
      records: [item],
      stats: {
        stationId: item.stationId,
        total: 1,
        open: 0,
        byStatus: { reported: 0, submitted: 0, returned: 0, archived: 1 },
        byCategory: { [removed.id]: 1 },
        byDeviceType: { 线路: 1 },
      },
      filters: {
        deviceType: "",
        categoryId: removed.id,
        deviceId: "",
        status: "",
        elapsed: "",
        shutdown: "",
        recovery: "",
      },
      expanded: true,
      emptyMessage: "",
      drill: () => undefined,
      onExpand: () => undefined,
    }),
  );
  assert.match(stats, /按缺陷类别.*「虚构移出类别」（已移出）.*1 条/);
  for (const detail of [
    createElement(WorkSummary, { item, stationName: "虚构示范站", history: [] }),
    createElement(DefectSummary, { item, currentCategory: removed }),
  ]) {
    const html = renderToStaticMarkup(detail);
    assert.match(html, /虚构旧名.*原单类别编号 #demo-c.*未记录报缺时的类别版本和消缺时限.*历版时限/);
    assert.doesNotMatch(html, /36 小时|V3/);
  }
});
