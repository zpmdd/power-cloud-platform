import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { PlanDetailHeader } from "../src/app/dashboard/standards/preview";
import { Dialog } from "../src/components/ui/dialog";
import assert from "node:assert/strict";
import test from "node:test";

test("巡检方案详情按名称、站点、完整方案号和派单规则分组", () => {
  const station = "虚构示例站";
  for (const plan of [
    { name: "虚构日常巡检", id: "S1-P1" },
    { name: "虚构图例巡检", id: `S1-P-${"0123456789abcdef".repeat(2)}` },
  ]) {
    const html = renderToStaticMarkup(createElement(Dialog, null, createElement(PlanDetailHeader, { plan, station })));
    for (const text of [plan.name, "方案详情", station, plan.id, "启用后按引用版本手动派单"]) {
      assert.ok(html.includes(`>${text}<`));
    }
  }
});
