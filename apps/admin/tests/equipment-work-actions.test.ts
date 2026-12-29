import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { RecordAction } from "../src/app/dashboard/equipment/record-table";
import { TooltipProvider } from "../src/components/ui/tooltip";
import assert from "node:assert/strict";
import test from "node:test";

test("虚构工器具行内查看和事件修改保留编号和文字入口", () => {
  const props = { kind: "tools" as const, label: "DEMO-A" };
  const html = renderToStaticMarkup(
    createElement(
      TooltipProvider,
      null,
      createElement(RecordAction, { ...props, title: "查看" }, "查看"),
      createElement(RecordAction, { kind: "events", label: "DEMO-B", title: "修改" }, "修改"),
    ),
  );
  const buttons = html.match(/<button\b[^>]*>/g) ?? [];
  assert.equal(buttons.length, 2);
  assert.match(buttons[0], /data-slot="tooltip-trigger"/);
  assert.match(buttons[0], /aria-label="查看 DEMO-A"/);
  assert.doesNotMatch(buttons[0], /\stitle=/);
  assert.match(buttons[1], /aria-label="修改 DEMO-B"/);
  assert.match(buttons[1], /title="修改"/);
  assert.match(html, />查看<\/button>.*>修改<\/button>/);
  assert.doesNotMatch(html, /<svg/);
});
