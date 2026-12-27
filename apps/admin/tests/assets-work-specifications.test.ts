import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { ComponentRows } from "../src/app/dashboard/assets/component-specs";
import assert from "node:assert/strict";
import test from "node:test";

test("虚构设备的铭牌和同名线路参数保留登记对象、值、单位和来源", () => {
  const html = renderToStaticMarkup(
    createElement(ComponentRows, {
      parts: [
        {
          id: "虚构部件甲",
          deviceId: "虚构设备",
          name: "虚构开关",
          serialNumber: "",
          model: "虚构型号",
          properties: [{ name: "额定电压", value: "12.00", unit: "kV", version: 1, sourceLine: 2 }],
        },
      ],
      lines: ["甲", "乙"].map((name, i) => ({
        lineId: `虚构线路${name}`,
        name: "线路长度（公里）",
        value: String(i + 1),
        unit: "km",
        version: 2,
        sourceLine: i + 3,
      })),
    }),
  );
  assert.match(html, /虚构部件甲.*额定电压.*12\.00 kV.*登记 v1 · 样表第 2 行/);
  assert.match(html, /关联线路 虚构线路甲.*>1<span.*登记 v2 · 样表第 3 行.*km/);
  assert.match(html, /关联线路 虚构线路乙.*>2<span.*登记 v2 · 样表第 4 行.*km/);
});
