import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { OriginalDetails, OriginalListTotal } from "../src/app/dashboard/assessments/original-fields";
import assert from "node:assert/strict";
import test from "node:test";

function listTotal(total: string | null, conflicting = false) {
  return renderToStaticMarkup(createElement(OriginalListTotal, { total, conflicting }));
}

test("虚构原单的负总额在列表中标红，列表和详情都保留负号与尾零", () => {
  const data = { reference: "虚构单甲", unit: "分", totalYuan: "-0.0310" };
  const list = listTotal(data.totalYuan);
  assert.match(list, /text-red-700/);
  assert.match(list, /dark:text-red-300/);
  assert.ok(list.includes(`>${data.totalYuan}<`));
  const detail = renderToStaticMarkup(createElement(OriginalDetails, { data }));
  assert.ok(detail.includes(data.totalYuan));
});

test("虚构原单的正总额和带符号零值按原文显示", () => {
  assert.equal(listTotal("+7.4000"), "+7.4000");
  assert.equal(listTotal("-0.0000"), "-0.0000");
});

test("虚构分组的总额空态与核对提示仍分开显示", () => {
  assert.equal(listTotal(null), "未提供");
  assert.equal(listTotal(null, true), "原单总额不一致");
});
