import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import type { Detail } from "../src/app/dashboard/defects/defects";
import type { KnowledgeCase } from "../src/app/dashboard/knowledge/case-info";
import { finalSubmission, samePublication } from "../src/app/dashboard/knowledge/case-source";
import { faultHours, type WorkRow } from "../src/app/dashboard/knowledge/work-data";
import { DefectFields } from "../src/app/dashboard/knowledge/work-detail";
import { WorkChoice } from "../src/app/dashboard/knowledge/work-page";
import { WorkViewButton } from "../src/app/dashboard/knowledge/work-table";
import { TooltipProvider } from "../src/components/ui/tooltip";
import assert from "node:assert/strict";
import test from "node:test";

const sample = {
  stationId: "fictional",
  id: "example-order",
  deviceId: "example-device",
  deviceName: "虚构设备",
  deviceType: "逆变器",
  categoryId: "example-category",
  categoryName: "虚构类别",
  description: "虚构记录",
  location: "虚构位置",
  discoveredAt: "2026-02-01T08:00:00+08:00",
  reportedAt: "2026-02-01T08:10:00+08:00",
};
const open: Detail = {
  ...sample,
  status: "reported",
  level: "general",
  version: 1,
  shutdown: false,
  result: "",
  lostKwh: null,
  history: [{ version: 1, action: "report", role: "operator", status: "reported", at: sample.reportedAt, note: "" }],
};

function fields(row: WorkRow, order: Detail) {
  return renderToStaticMarkup(createElement(DefectFields, { row, order, stationName: "虚构站点" }));
}

test("虚构知识中心与共享管理选中筛选值后保留框外名称和原列宽", () => {
  for (const [label, id, name] of [
    ["设备类型", sample.deviceType, sample.deviceType],
    ["状态", "archived", "已归档"],
    ["共享状态", "true", "已共享"],
  ]) {
    const width = label === "设备类型" ? "w-40" : undefined;
    const html = renderToStaticMarkup(
      createElement(WorkChoice, { label, width, value: id, options: [{ id, name }], onChange: () => undefined }),
    );
    assert.ok(html.includes(`>${label}</span><div class="${width ?? "w-36"} min-w-0">`));
    assert.ok(html.includes(`aria-label="${label}"`));
    assert.ok(html.includes(`title="${name}"`));
  }
});

test("虚构共享管理的查看眼形保留完整工单号，仅使用一枚页内提示", () => {
  const button = createElement(WorkViewButton, { row: open, manage: true, busy: false, view: () => undefined });
  const html = renderToStaticMarkup(createElement(TooltipProvider, null, button));
  const buttons = html.match(/<button\b[^>]*>/g) ?? [];
  assert.equal(buttons.length, 1);
  assert.match(buttons[0], /data-slot="tooltip-trigger"/);
  assert.ok(buttons[0].includes(`aria-label="查看 ${open.deviceName} · ${open.id}"`));
  assert.doesNotMatch(buttons[0], /\stitle=/);
  assert.match(html, /lucide-eye/);
});

test("待消缺详情回看报缺时登记的发现人、零功率和措施，操作人独立留空", () => {
  const item = { ...open, discoveredBy: "虚构发现人甲", affectedPowerKw: 0, safetyMeasures: "虚构措施甲" };
  const html = fields(item, item);
  assert.match(html, /发现人<\/dt><dd>虚构发现人甲<\/dd>/);
  assert.match(html, /影响发电功率（kW）<\/dt><dd>0\.000<\/dd>/);
  assert.match(html, /报缺时登记<\/span>虚构措施甲/);
  assert.match(html, /操作人<\/dt><dd><\/dd>/);
  const step = html.split("</dl>").find((part) => part.includes(">安全措施</dt>"));
  assert.ok(step);
  assert.match(step, /@xl:grid-cols-2/);
  const cells = Array.from(step.matchAll(/<div class="([^"]*)"><dt[^>]*>([^<]+)<\/dt>/g));
  assert.deepEqual(
    cells.map(([, classes, label]) => [label, classes.includes("col-span-full")]),
    [
      ["安全措施", true],
      ["附件", true],
      ["操作人", false],
      ["操作时间", false],
    ],
  );
  assert.equal(faultHours(item, Date.parse("2026-02-01T09:30:00+08:00")), "约 1.5");
});

test("归档案例核对原单后同时显示共享摘要和原单登记值", () => {
  const recoveredAt = "2026-02-01T09:00:00+08:00";
  const archivedAt = "2026-02-01T10:00:00+08:00";
  const result = "虚构处理结果";
  const row: KnowledgeCase = {
    ...sample,
    source: "defect",
    sourceVersion: 3,
    version: 1,
    shared: true,
    changedAt: archivedAt,
    currentCategoryName: sample.categoryName,
    categoryVersion: 1,
    categoryEnabled: true,
    result,
    recoveredAt,
    recoverySeconds: 3600,
    archivedAt,
    elapsedSeconds: 6600,
    limitHours: null,
    limitStatus: null,
  };
  const order: Detail = {
    ...open,
    version: 3,
    status: "archived",
    result,
    recoveredAt,
    archivedAt,
    recoverySeconds: 3600,
    discoveredBy: "虚构发现人乙",
    affectedPowerKw: 1.125,
    safetyMeasures: "虚构措施乙",
    history: [
      ...open.history,
      {
        version: 2,
        action: "submit",
        role: "operator",
        status: "submitted",
        at: recoveredAt,
        recoveredAt,
        note: result,
      },
      { version: 3, action: "archive", role: "reviewer", status: "archived", at: archivedAt, note: "" },
    ],
  };
  const current = { ...row };
  assert.ok(samePublication(row, current, sample.stationId, true));
  assert.ok(finalSubmission(current, order));
  const html = fields(current, order);
  for (const value of [row.description, row.result, "虚构发现人乙", "1.125", "虚构措施乙"])
    assert.ok(html.includes(value));
  assert.match(html, /操作人<\/dt><dd><\/dd>/);
  assert.equal(faultHours(row, Date.parse(archivedAt)), "1.0");
});

test("未选填报缺信息的旧单保留空栏", () => {
  const html = fields(open, open);
  assert.match(html, /发现人<\/dt><dd><\/dd>/);
  assert.match(html, /影响发电功率（kW）<\/dt><dd><\/dd>/);
  assert.match(html, /安全措施<\/dt><dd[^>]*><\/dd>/);
});
