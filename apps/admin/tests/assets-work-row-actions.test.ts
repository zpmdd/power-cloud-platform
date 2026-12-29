import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { PlantAction } from "../src/app/dashboard/assets/plant-table";
import { RowAction, RowMore } from "../src/app/dashboard/assets/row-actions";
import { TooltipProvider } from "../src/components/ui/tooltip";
import assert from "node:assert/strict";
import test from "node:test";

test("虚构设备行按业务为查看、设置经纬度和地图定位显示浮签", () => {
  const deviceName = "虚构设备甲";
  const position = { deviceName, action: "设置经纬度" as const, title: "设置经纬度" };
  const map = { deviceName, action: "地图定位" as const, title: "地图定位" };
  const html = renderToStaticMarkup(
    createElement(
      TooltipProvider,
      null,
      createElement(PlantAction, { deviceName, action: "查看", size: "sm", variant: "ghost" }, "查看"),
      createElement(PlantAction, position, "经纬度"),
      createElement(PlantAction, { ...map, operations: true }, "定位"),
      createElement(PlantAction, { deviceName, action: "登记投运状态", title: "登记投运状态" }, "投运"),
      createElement(PlantAction, { ...position, classification: true }, "经纬度"),
      createElement(PlantAction, { ...map, operations: false }, "定位"),
    ),
  );
  const buttons = html.match(/<button\b[^>]*>/g) ?? [];
  assert.equal(buttons.length, 6);
  assert.doesNotMatch(html, /<svg\b/);
  assert.deepEqual(
    Array.from(html.matchAll(/>([^<>]+)<\/button>/g), (match) => match[1]),
    ["查看", "经纬度", "定位", "投运", "经纬度", "定位"],
  );
  assert.match(buttons[0], /aria-label="虚构设备甲 台账详情"/);
  assert.match(buttons[1], /aria-label="设置经纬度 虚构设备甲"/);
  assert.match(buttons[2], /aria-label="地图定位 虚构设备甲"/);
  for (const button of buttons.slice(0, 3)) {
    assert.match(button, /data-slot="tooltip-trigger"/);
    assert.doesNotMatch(button, /\stitle=/);
  }
  assert.match(buttons[3], /title="登记投运状态"/);
  assert.match(buttons[4], /title="设置经纬度"/);
  assert.match(buttons[5], /title="地图定位"/);
  assert.match(buttons[5], /aria-label="地图定位 虚构设备甲"/);
  assert.doesNotMatch(buttons[5], /data-slot="tooltip-trigger"/);
});

test("虚构设备更多菜单以本行命名，折叠时仅显示文字入口", () => {
  const action = { label: "定位虚构设备甲", choose: () => undefined, children: "定位" };
  const menu = { label: "虚构设备甲", children: createElement(RowAction, action) };
  const html = renderToStaticMarkup(createElement(RowMore, menu));
  assert.match(html, /aria-label="更多操作 · 虚构设备甲"/);
  assert.match(html, /aria-haspopup="menu"/);
  assert.match(html, /aria-expanded="false"/);
  assert.equal(html.replace(/<[^>]*>/g, ""), "更多");
});
