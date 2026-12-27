import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { inViewHint } from "../src/app/dashboard/_components/view-hint";
import type { Assessment, Original } from "../src/app/dashboard/assessments/assessments";
import { groupView } from "../src/app/dashboard/assessments/group-detail";
import { GroupProgressButton, GroupViewButton } from "../src/app/dashboard/assessments/group-list";
import { assessmentCells, assessmentGroups } from "../src/app/dashboard/assessments/group-rows";
import { TooltipProvider } from "../src/components/ui/tooltip";
import assert from "node:assert/strict";
import test from "node:test";

const site = { id: "sample", name: "虚构电站", capacityMW: 1 };
function sample(id: string, kind: Assessment["kind"], original?: Original): Assessment {
  return {
    id,
    kind,
    original,
    stationId: site.id,
    month: "2032-04",
    itemId: "example",
    itemName: "虚构考核项",
    value: 2,
    unit: "次",
    amountFen: 101,
    version: 1,
    status: "pending",
    registeredAt: "2032-04-01",
  };
}

test("虚构考核行的查看浮签与整组进度浮签各由原按钮触发，保留站月、单位和原单标识", () => {
  const label = "虚构电站 2032-04 分钟 虚构原单";
  const view = createElement(GroupViewButton, { label, onClick: () => undefined });
  const progress = createElement(GroupProgressButton, { label, onClick: () => undefined });
  const html = renderToStaticMarkup(view) + renderToStaticMarkup(createElement(TooltipProvider, null, progress));
  const buttons = html.match(/<button\b[^>]*>/g) ?? [];
  assert.equal(buttons.length, 2);
  assert.ok(buttons[0].includes(`aria-label="查看 ${label}"`));
  assert.ok(buttons[1].includes(`aria-label="登记整组考核进度 ${label}"`));
  for (const button of buttons) {
    assert.match(button, /data-slot="tooltip-trigger"/);
    assert.doesNotMatch(button, /\stitle=/);
  }
});

test("虚构列表行查看提示保留按钮、文字和中间通道，同行及左下方空白均在范围外", () => {
  const button = { left: 60, right: 90, top: 50, bottom: 80 };
  const hint = { left: 45, right: 105, top: 10, bottom: 40 };
  assert.ok(inViewHint(75, 65, button, hint));
  assert.ok(inViewHint(72, 45, button, hint));
  assert.ok(inViewHint(55, 25, button, hint));
  assert.equal(inViewHint(25, 65, button, hint), false);
  assert.equal(inViewHint(25, 100, button, hint), false);
  assert.ok(inViewHint(72, 45, hint, button));
});

test("同站逐月查看虚构考核详情，关闭回到各月原按钮且不滚动", () => {
  const months = ["2032-12", "2032-11"];
  const rows = months.map((month) => ({ ...sample(month, "penalty"), month, unit: "分钟" }));
  const focused: string[] = [];
  const body = {};
  const views = assessmentGroups(site, rows).map((group) => {
    const button = {
      isConnected: true,
      ownerDocument: { body, activeElement: body },
      closest: () => null,
      focus(options: FocusOptions) {
        assert.equal(options.preventScroll, true);
        focused.push(group.month);
      },
    } as unknown as HTMLButtonElement;
    return groupView(group, button);
  });
  for (const view of views) {
    const event = new Event("closeAutoFocus", { cancelable: true });
    view.onCloseAutoFocus(event);
    assert.equal(event.defaultPrevented, true);
  }
  assert.deepEqual(focused, months);
});

test("虚构同单奖惩分开精确汇总，原单总额只取登记原文，整数台账仍可单独查看", () => {
  const same = { reference: "虚构单甲", unit: "分", totalYuan: "-6.0700" };
  const rows = [
    sample("a", "reward", { ...same, value: "0.0100", amountYuan: "999999999999.0001" }),
    sample("b", "reward", { ...same, value: "0.0012", amountYuan: "0.1000" }),
    sample("c", "penalty", { ...same, value: "0.0000", amountYuan: "+3.4200" }),
  ];
  const [bill] = assessmentGroups(site, rows);
  assert.deepEqual(assessmentCells(bill, site.name).slice(2, 8), [
    "分",
    "0.0112",
    "999999999999.1001",
    "0.0000",
    "+3.4200",
    "-6.0700",
  ]);
  const [ledger] = assessmentGroups(site, rows, "ledger");
  assert.deepEqual(assessmentCells(ledger, site.name).slice(2, 8), ["次", 4, "2.02", 2, "1.01", null]);
});

test("同一虚构标识下分和电量各列，未标识单笔和旧台账独立", () => {
  const ref = { reference: "虚构单乙" };
  const rows = [
    sample("a", "penalty", { ...ref, unit: "分", value: "4.0300" }),
    sample("b", "penalty", { ...ref, unit: "电量(kWh)", value: "7.1401", amountYuan: "1.9000" }),
    sample("c", "penalty", { unit: "分", totalYuan: "+0.0000" }),
    sample("d", "reward"),
  ];
  const groups = assessmentGroups(site, rows);
  assert.equal(groups.length, 4);
  assert.deepEqual(
    assessmentGroups(site, rows, "original").map((group) => [
      group.unit,
      group.penalty?.value,
      group.penalty?.amount,
      group.total,
    ]),
    [
      ["分", "4.0300", null, null],
      ["电量(kWh)", "7.1401", "1.9000", null],
      ["分", null, null, "+0.0000"],
    ],
  );
});
