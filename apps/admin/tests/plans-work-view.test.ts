import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { PlanViewButton } from "../src/app/dashboard/plans/plan-list";
import { TooltipProvider } from "../src/components/ui/tooltip";
import assert from "node:assert/strict";
import test from "node:test";

test("虚构巡检方案的眼形和查看文字共用一个带浮签的行内按钮", () => {
  const plan = { name: "虚构巡检方案", id: "sample-plan" };
  const html = renderToStaticMarkup(
    createElement(TooltipProvider, null, createElement(PlanViewButton, { plan, onClick: () => undefined })),
  );
  const buttons = html.match(/<button\b[^>]*>/g) ?? [];
  assert.equal(buttons.length, 1);
  assert.match(buttons[0], /data-slot="tooltip-trigger"/);
  assert.match(buttons[0], /aria-label="查看 虚构巡检方案 · sample-plan"/);
  assert.doesNotMatch(buttons[0], /\stitle=/);
  assert.match(html, /lucide-eye.*<\/svg>\s*查看<\/button>/);
});
