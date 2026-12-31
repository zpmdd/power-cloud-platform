import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { RetirementPreview } from "../src/app/dashboard/equipment/record-dialog";
import { RetireTool, toolMaintenance } from "../src/app/dashboard/equipment/record-table";
import {
  retirementReceipt,
  retirementRemarks,
  retirementTarget,
  type Tool,
  type ToolDetail,
} from "../src/app/dashboard/equipment/records";
import { TooltipProvider } from "../src/components/ui/tooltip";
import assert from "node:assert/strict";
import test from "node:test";

const original = {
  version: 1,
  project: "虚构项目部",
  name: "虚构面罩",
  code: "DEMO-A",
  model: "虚构型号",
  serialNumber: "",
  location: "虚构器具柜",
  status: "stored",
  cycleMonths: 3,
  lastCheckDate: null,
  nextCheckDate: null,
  remarks: "虚构旧备注",
} as const;
const tool: Tool = {
  ...original,
  id: "demo-first",
  stationId: "demo-station",
  dueStatus: "missing",
  daysRemaining: null,
  loan: { state: "blocked", reason: "未登记校验日期，不能领用", asOf: "2026-11-15" },
};

test("虚构工器具单选甲与行内乙的报废入口分别标明原编号", () => {
  const row = { ...tool, id: "demo-second", code: "DEMO-B" };
  const onRetire = () => undefined;
  const html = renderToStaticMarkup(
    createElement(
      TooltipProvider,
      null,
      createElement(RetireTool, { tool, onRetire }),
      createElement(RetireTool, { tool: row, row: true, onRetire }),
    ),
  );
  assert.match(html, /aria-label="报废所选工器具 DEMO-A".*报废需单独确认，保留台账.*aria-label="报废 DEMO-B"/);
  assert.equal(html.match(/type="button"/g)?.length, 2);
});

test("虚构工器具从更多打开修改和报废核对，关闭时分别回到本行更多", () => {
  const focused: string[] = [];
  const body = {};
  const second = { ...tool, id: "demo-second", code: "DEMO-B" };
  for (const [row, action] of [
    [tool, "edit"],
    [second, "retire"],
  ] as const) {
    const trigger = {
      isConnected: true,
      ownerDocument: { body, activeElement: body },
      closest: () => null,
      focus(options: FocusOptions) {
        assert.equal(options.preventScroll, true);
        focused.push(row.code);
      },
    } as unknown as HTMLButtonElement;
    const view = toolMaintenance(row, trigger, action);
    assert.equal(view.id, row.id);
    assert.equal(view.startEditing, true);
    assert.equal(view.retirement, action === "retire" ? row : undefined);
    const event = new Event("closeAutoFocus", { cancelable: true });
    view.onCloseAutoFocus(event);
    assert.equal(event.defaultPrevented, true);
  }
  assert.deepEqual(focused, ["DEMO-A", "DEMO-B"]);
});

test("虚构工器具单件确认按台账与历史原版匹配，备注保留原因", () => {
  const first = { ...original, at: "2026-11-01T08:00:00+08:00", role: "operator" } as const;
  const detail: ToolDetail = { ...tool, history: [first] };
  assert.ok(retirementTarget(tool, detail));
  const html = renderToStaticMarkup(createElement(RetirementPreview, { tool }));
  assert.match(html, /虚构面罩.*编号 DEMO-A · V1.*在库 → 报废.*不能再领用.*台账版本和领还记录.*虚构旧备注/);

  const last = {
    ...first,
    at: "2026-11-15T08:00:00+08:00",
    version: 2,
    status: "retired",
    remarks: "虚构旧备注\n报废原因 · 虚构样例到期",
  } as const;
  const archive: ToolDetail = {
    ...tool,
    version: last.version,
    status: last.status,
    remarks: last.remarks,
    history: [first, last],
    loan: { state: "blocked", reason: "已报废，不能领用", asOf: "2026-11-15" },
  };
  assert.ok(retirementReceipt(detail, retirementRemarks(tool, "虚构样例到期"), archive));
});
