import { createElement } from "react";

import { MapPinPen, PencilLine } from "lucide-react";
import { renderToStaticMarkup } from "react-dom/server";

import { PlantAction } from "../src/app/dashboard/assets/plant-table";
import { TooltipProvider } from "../src/components/ui/tooltip";
import assert from "node:assert/strict";
import test from "node:test";

test("虚构设备行仅运维查看与位置标注的设置经纬度使用浮签", () => {
  const deviceName = "虚构设备甲";
  const position = { deviceName, action: "设置经纬度" as const, title: "设置经纬度" };
  const html = renderToStaticMarkup(
    createElement(
      TooltipProvider,
      null,
      createElement(PlantAction, { deviceName, action: "查看" }, "查看"),
      createElement(PlantAction, position, createElement(MapPinPen)),
      createElement(
        PlantAction,
        { deviceName, action: "登记投运状态", title: "登记投运状态" },
        createElement(PencilLine),
      ),
      createElement(PlantAction, { ...position, classification: true }, createElement(MapPinPen)),
    ),
  );
  const buttons = html.match(/<button\b[^>]*>/g) ?? [];
  assert.equal(buttons.length, 4);
  assert.match(html, />查看<\/button>/);
  assert.match(buttons[0], /aria-label="虚构设备甲 台账详情"/);
  assert.match(buttons[1], /aria-label="设置经纬度 虚构设备甲"/);
  for (const button of buttons.slice(0, 2)) {
    assert.match(button, /data-slot="tooltip-trigger"/);
    assert.doesNotMatch(button, /\stitle=/);
  }
  assert.match(buttons[2], /title="登记投运状态"/);
  assert.match(buttons[3], /title="设置经纬度"/);
});
