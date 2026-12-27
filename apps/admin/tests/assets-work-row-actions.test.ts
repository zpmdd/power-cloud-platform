import { createElement } from "react";

import { LocateFixed, MapPinPen, PencilLine } from "lucide-react";
import { renderToStaticMarkup } from "react-dom/server";

import { PlantAction } from "../src/app/dashboard/assets/plant-table";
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
      createElement(PlantAction, { deviceName, action: "查看", size: "sm", variant: "outline" }, "查看"),
      createElement(PlantAction, position, createElement(MapPinPen)),
      createElement(PlantAction, { ...map, operations: true }, createElement(LocateFixed)),
      createElement(
        PlantAction,
        { deviceName, action: "登记投运状态", title: "登记投运状态" },
        createElement(PencilLine),
      ),
      createElement(PlantAction, { ...position, classification: true }, createElement(MapPinPen)),
      createElement(PlantAction, { ...map, operations: false }, createElement(LocateFixed)),
    ),
  );
  const buttons = html.match(/<button\b[^>]*>/g) ?? [];
  assert.equal(buttons.length, 6);
  assert.equal(html.match(/lucide-eye\b/g)?.length, 1);
  assert.match(html, /lucide-eye.*<\/svg>\s*查看<\/button>/);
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
