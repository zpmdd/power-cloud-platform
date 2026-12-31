import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { PreviewHeader } from "../src/app/dashboard/standards/preview";
import { Dialog } from "../src/components/ui/dialog";
import assert from "node:assert/strict";
import test from "node:test";

const station = "虚构示例站";
const plans = [
  { name: "虚构日常巡检", id: "S1-P1" },
  { name: "虚构图例巡检", id: `S1-P-${"0123456789abcdef".repeat(2)}` },
];

test("巡检方案详情和历史分别保留整词标题和完整编号，只有详情显示派单规则", () => {
  for (const plan of plans) {
    for (const history of [false, true]) {
      const target = { ...plan, kind: "plan" as const, history };
      const html = renderToStaticMarkup(createElement(Dialog, null, createElement(PreviewHeader, { target, station })));
      for (const text of [plan.name, history ? "版本历史" : "方案详情", station, plan.id]) {
        assert.ok(html.includes(`>${text}<`));
      }
      assert.equal(html.includes("启用后按引用版本手动派单"), !history);
    }
  }
});

test("已移出方案的历史保留原站名、版本与查阅限制", () => {
  const target = { ...plans[1], kind: "plan" as const, history: true };
  const removed = { stationName: "虚构示例二站", version: 3 };
  const html = renderToStaticMarkup(
    createElement(Dialog, null, createElement(PreviewHeader, { target, station, removed })),
  );
  assert.ok(html.includes(removed.stationName));
  assert.ok(html.includes("V3 已移出目录，仅供查阅"));
  assert.doesNotMatch(html, /手动派单/);
});
