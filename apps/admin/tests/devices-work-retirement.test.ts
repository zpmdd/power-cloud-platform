import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import {
  type ManualRow,
  manualFields,
  retirementReceived,
  sameManualVersion,
  validManualHistory,
  validManualList,
} from "../src/app/dashboard/devices/register-manual";
import { ManualValues } from "../src/app/dashboard/devices/register-manual-details";
import { RetireButton } from "../src/app/dashboard/devices/register-retirement";
import { defaults, filterDevices } from "../src/app/dashboard/devices/register-rows";
import assert from "node:assert/strict";
import test from "node:test";

const first: ManualRow = {
  ...manualFields({}),
  source: "manual",
  id: `M-${"a".repeat(32)}`,
  stationId: "sample",
  version: 1,
  at: "2026-02-01T09:00:00+08:00",
  role: "operator",
  assetCode: "SAMPLE-A",
  name: "虚构组件甲",
  type: "组件",
  quantity: 16,
};
const current: ManualRow = { ...first, version: 2, runState: "停运", at: "2026-02-02T10:00:00+08:00" };

test("在册停运手工档案可核对退役目标，单选甲和乙行各显示本笔登记号", () => {
  const other = { ...first, id: `M-${"b".repeat(32)}`, assetCode: "SAMPLE-B", name: "虚构组件乙" };
  const actions = { blocked: false, review: () => undefined };
  const toolbar = renderToStaticMarkup(createElement(RetireButton, { ...actions, one: current }));
  const inline = renderToStaticMarkup(createElement(RetireButton, { ...actions, row: other }));
  assert.ok(toolbar.includes(`退役留档 虚构组件甲 · ${current.id} · V2`));
  assert.ok(inline.includes(`退役留档 虚构组件乙 · ${other.id} · V1`));
  assert.doesNotMatch(toolbar + inline, /disabled=/);
});

test("按原号查询虚构退役档案，核对回执、首版至退役版和保留的运行资料", () => {
  const reason = "虚构样件已完成展示";
  const receipt = {
    ...current,
    version: 3,
    at: "2026-02-03T11:00:00+08:00",
    retirement: { beforeVersion: 2, reason },
  };
  const retired = [{ ...receipt }];
  assert.ok(validManualList(retired, first.stationId, true));
  const [row] = filterDevices(retired, { ...defaults, query: first.id });
  assert.ok(retirementReceived(current, reason, receipt));
  assert.ok(sameManualVersion(row, receipt));
  assert.ok(validManualHistory([row, current, first], row));
  const html = renderToStaticMarkup(createElement(ManualValues, { row }));
  for (const value of [first.assetCode, "停运", "16 台", "退役前版本", "V2", reason]) assert.ok(html.includes(value));
});
