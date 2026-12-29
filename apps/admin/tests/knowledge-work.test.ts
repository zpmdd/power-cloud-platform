import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import type { Defect } from "../src/app/dashboard/defects/defects";
import type { KnowledgeCase } from "../src/app/dashboard/knowledge/case-info";
import { LibraryKeywordStatus } from "../src/app/dashboard/knowledge/case-search";
import {
  matchesNotes,
  NoteRevisions,
  noteReference,
  noteTarget,
  type ShareNotes,
} from "../src/app/dashboard/knowledge/share-notes";
import {
  childrenOf,
  deviceTypes,
  emptyQuery,
  faultHours,
  matchesQuery,
  workRows,
  workStatus,
} from "../src/app/dashboard/knowledge/work-data";
import { WithdrawButton, WorkViewButton, withdrawTargets } from "../src/app/dashboard/knowledge/work-table";
import { renderCommands } from "./defect-menu";
import assert from "node:assert/strict";
import test from "node:test";

const device = {
  stationId: "fictional",
  deviceId: "sample-device",
  deviceType: "二次设备",
  deviceName: "虚构保护装置",
  categoryId: "relay",
  categoryName: "保护装置故障",
  description: "虚构样例告警",
  location: "示意间隔",
  discoveredAt: "2026-03-01T16:00:00Z",
  reportedAt: "2026-03-01T16:05:00Z",
};
const pending: Defect = {
  ...device,
  id: "sample-open",
  status: "reported",
  version: 1,
  level: "general",
  result: "",
  shutdown: false,
  lostKwh: null,
};
const published: KnowledgeCase = {
  ...device,
  id: "sample-shared",
  source: "defect",
  sourceVersion: 3,
  version: 1,
  shared: true,
  changedAt: null,
  currentCategoryName: device.categoryName,
  categoryEnabled: true,
  categoryVersion: 1,
  result: "虚构样例已处理",
  recoveredAt: "2026-03-01T17:30:00Z",
  recoverySeconds: 5400,
  archivedAt: "2026-03-01T18:05:00Z",
  elapsedSeconds: 7200,
  limitHours: null,
  limitStatus: null,
};

test("取消共享常显可撤回数，只取本页勾选的已共享案例", () => {
  const example: KnowledgeCase = { ...published, id: "example-demo", source: "example", sourceVersion: null };
  const draft = { ...published, id: "sample-unshared", shared: false, version: 0 };
  const checked = [published, draft, example];
  assert.deepEqual(withdrawTargets({ checked }), [published, example]);
  const toolbar = (items: KnowledgeCase[]) =>
    renderToStaticMarkup(createElement(WithdrawButton, { checked: items, preview: () => undefined }));
  const initial = toolbar([]);
  assert.match(initial, /disabled=""/);
  assert.match(initial, /勾选已共享案例/);
  assert.match(initial, /取消共享（0）/);
  const selected = toolbar(checked);
  assert.match(selected, /取消共享（2）/);
  assert.doesNotMatch(selected, /disabled=/);
});

test("取消共享的行末入口只取本行完整案例，保留其他勾选", () => {
  const checked = [published];
  const row = { ...published, id: "sample-shared-other", version: 3 };
  assert.deepEqual(withdrawTargets({ row }), [row]);
  assert.deepEqual(withdrawTargets({ checked }), [published]);
  const view = renderToStaticMarkup(
    createElement(WorkViewButton, { row, manage: true, busy: false, view: () => undefined }),
  );
  const html = renderCommands(createElement(WithdrawButton, { row, preview: () => undefined }));
  assert.ok(view.includes(`aria-label="查看 ${row.deviceName} · ${row.id}"`));
  assert.ok(html.includes(`aria-label="取消共享 ${row.deviceName} · ${row.id}"`));
  assert.match(html, /aria-description="从本站知识中心移除，保留原案例"/);
  assert.match(view, /data-slot="tooltip-trigger"/);
  assert.match(view, />查看<\/button>/);
  assert.match(html, /role="menuitem"/);
  assert.match(html, />取消共享<\/div>/);
  assert.doesNotMatch(view + html, /aria-disabled="true"|\stitle=|删除|<svg/);
});

test("取消共享的行末提示区分未共享案例和未归档工单", () => {
  const render = (row: KnowledgeCase | Defect) =>
    renderCommands(createElement(WithdrawButton, { row, preview: () => undefined }));
  const unshared = render({ ...published, shared: false });
  const unarchived = render(pending);
  assert.match(unshared, /aria-description="尚未共享，保留原案例"/);
  assert.match(unarchived, /aria-description="未归档，保留原工单"/);
  for (const html of [unshared, unarchived]) {
    assert.match(html, /aria-disabled="true"/);
    assert.match(html, /保留原(案例|工单)<\/span>/);
  }
});

test("共享说明分别取单选案例和本行案例，管理详情展示原文及修订", () => {
  const example: KnowledgeCase = { ...published, id: "example-demo", source: "example", sourceVersion: null };
  const checked = [example];
  const toolbar = noteTarget(checked, device.stationId);
  const inline = noteTarget([published], device.stationId);
  assert.equal(toolbar, example);
  assert.equal(inline, published);
  assert.deepEqual(checked, [example]);
  const first = {
    noteVersion: 1,
    shareVersion: 1,
    categoryVersion: 1,
    previousNote: null,
    note: "虚构首版说明",
    reason: "首次登记",
    role: "operator",
    changedAt: "2026-03-02T09:15:00+08:00",
  } as const;
  const second = {
    ...first,
    noteVersion: 2,
    previousNote: first.note,
    note: "虚构案例补充说明",
    reason: "补充登记",
    changedAt: "2026-03-02T11:15:00+08:00",
  };
  const data: ShareNotes = { ...noteReference(inline), noteVersion: 2, note: second.note, revisions: [second, first] };
  assert.ok(matchesNotes(inline, data));
  const html = renderToStaticMarkup(createElement(NoteRevisions, { data }));
  assert.match(html, /当前说明 · V2 · 虚构案例补充说明/);
  assert.match(
    html,
    /说明 V2 · 共享 V1 · 运行员 · 2026-03-02 11:15:00.*原文 · 虚构首版说明.*变更原因 · 补充登记.*说明 V1/,
  );
});

test("直达知识中心换词时标记已生效的关键词，输入与查询一致后收起提示", () => {
  const render = (search: string, keyword: string) =>
    renderToStaticMarkup(createElement(LibraryKeywordStatus, { search, keyword }));
  const first = "功率值";
  const next = "监测曲线";
  const initial = render(first, "");
  assert.match(initial, /role="status"/);
  assert.doesNotMatch(initial, /<bdi/);
  assert.equal(render(first, first), "");
  const pending = render(next, first);
  assert.match(pending, /role="status"/);
  assert.equal(pending.match(/<bdi[^>]*>(.*?)<\/bdi>/)?.[1], first);
  assert.equal(render(` ${first} `, first), "");
  assert.equal(render(next, next), "");
  assert.equal(render("", ""), "");
  assert.equal(render("   ", ""), "");
});

test("知识中心按设备类型、本站类别编号和位置检索已共享案例", () => {
  const rows = workRows(device.stationId, false, [published], []);
  const catalog = [
    {
      id: device.categoryId,
      deviceType: device.deviceType,
      name: device.categoryName,
      enabled: true,
      limitHours: null,
    },
  ];
  const type = deviceTypes(catalog, rows).find((option) => option.name === device.deviceType);
  assert.ok(type);
  const children = childrenOf(type.id, catalog, rows);
  const category = children.find((child) => child.name === device.categoryName);
  assert.ok(category);
  assert.deepEqual(
    rows.filter((row) =>
      matchesQuery(row, { ...emptyQuery, deviceType: type.id, category: category.id, keyword: "示意间隔" }),
    ),
    [published],
  );
});

test("共享清单按发现日和工单状态找到待消缺记录，归档案例只列一次", () => {
  const rows = workRows(
    device.stationId,
    true,
    [published],
    [pending, { ...pending, id: published.id, status: "archived", version: 3 }],
  );
  assert.deepEqual(rows.map(workStatus).sort(), ["archived", "reported"]);
  const query = { ...emptyQuery, discoveredFrom: "2026-03-02", discoveredTo: "2026-03-02", status: "reported" };
  assert.deepEqual(
    rows.filter((row) => matchesQuery(row, query)),
    [pending],
  );
  assert.deepEqual(
    rows.filter((row) => matchesQuery(row, { ...emptyQuery, shared: "true" })),
    [published],
  );
});

test("故障小时按发现至恢复计，未恢复工单单独标出估算", () => {
  const now = Date.parse("2026-03-01T18:00:00Z");
  assert.equal(faultHours(published, now), "1.5");
  assert.equal(faultHours(pending, now), "约 2.0");
});
