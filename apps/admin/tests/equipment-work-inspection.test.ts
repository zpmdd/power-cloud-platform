import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { InspectionAction } from "../src/app/dashboard/equipment/record-table";
import { inspectionReceipt, matchesToolVersion, type ToolDetail } from "../src/app/dashboard/equipment/records";
import { InspectionEditor, MaterialInputs } from "../src/app/dashboard/equipment/tool-materials";
import { TooltipProvider } from "../src/components/ui/tooltip";
import assert from "node:assert/strict";
import test from "node:test";

const fields = {
  version: 1,
  project: "虚构项目部",
  name: "虚构器具",
  code: "DEMO-A",
  model: "虚构型号",
  serialNumber: "",
  location: "虚构器具柜",
  status: "stored",
  cycleMonths: 3,
  lastCheckDate: null,
  nextCheckDate: null,
  remarks: "",
} as const;
const first = { ...fields, role: "operator", at: "2026-10-10T08:00:00+08:00" } as const;
const row = {
  ...fields,
  id: "demo-tool",
  stationId: "demo-station",
  dueStatus: "missing",
  daysRemaining: null,
} as const;
const tool: ToolDetail = { ...row, history: [first] };

test("虚构工器具行末登记检验对应本行原号，仅日期和单份凭据必填", () => {
  const action = renderToStaticMarkup(
    createElement(
      TooltipProvider,
      null,
      createElement(InspectionAction, { tool: row, tableId: "demo", open: () => undefined }),
    ),
  );
  assert.match(action, /aria-label="登记检验 DEMO-A"/);
  const html = renderToStaticMarkup(createElement(InspectionEditor, { tool }));
  assert.match(html, /编号 DEMO-A · V1.*检验周期 3 个月.*本次校验日期.*本次校验报告或合格证.*历版检验记录.*暂无数据/);
  assert.doesNotMatch(html, /role="alert"|aria-invalid="true"|text-destructive/);
  assert.match(html, /虚构 PNG 或 JPEG 原图.*40 KiB/);
  const inputs = html.match(/<input\b[^>]*>/g) ?? [];
  assert.deepEqual(
    inputs.map((input) => input.match(/name="([^"]+)"/)?.[1]),
    ["lastCheckDate", "inspectionReport"],
  );
  assert.ok(inputs.every((input) => input.includes("required=") && !input.includes("multiple=")));
  const optional = renderToStaticMarkup(createElement(MaterialInputs));
  assert.match(optional, /工器具图片（选填.*校验报告或合格证（选填/);
});

test("虚构工器具按原站原号和版本核对同次日期、周期与凭据标记", () => {
  // 仅作同版文本比对，无文件、图片或上传。
  const inspectionReport = "虚构凭据标记";
  const lastCheckDate = "2026-11-10";
  const last = {
    ...first,
    version: 2,
    at: "2026-11-10T09:00:00+08:00",
    lastCheckDate,
    nextCheckDate: "2027-02-10",
    inspectionReport,
  };
  const archive: ToolDetail = {
    ...row,
    version: last.version,
    lastCheckDate,
    nextCheckDate: last.nextCheckDate,
    dueStatus: "later",
    daysRemaining: 92,
    history: [first, last],
  };
  assert.ok(matchesToolVersion(row, tool));
  assert.ok(inspectionReceipt(tool, { version: 1, lastCheckDate, inspectionReport }, archive));
});
