import { createElement } from "react";

import { Eye, PencilLine } from "lucide-react";
import { renderToStaticMarkup } from "react-dom/server";

import { RecordAction } from "../src/app/dashboard/equipment/record-table";
import { TooltipProvider } from "../src/components/ui/tooltip";
import assert from "node:assert/strict";
import test from "node:test";

test("虚构工器具行内查看和修改各自使用原按钮触发浮签并保留编号", () => {
  const props = { kind: "tools" as const, label: "DEMO-A" };
  const html = renderToStaticMarkup(
    createElement(
      TooltipProvider,
      null,
      createElement(RecordAction, { ...props, title: "查看" }, createElement(Eye), "查看"),
      createElement(RecordAction, { ...props, title: "修改" }, createElement(PencilLine)),
    ),
  );
  const buttons = html.match(/<button\b[^>]*>/g) ?? [];
  assert.equal(buttons.length, 2);
  for (const [index, title] of ["查看", "修改"].entries()) {
    assert.match(buttons[index], /data-slot="tooltip-trigger"/);
    assert.ok(buttons[index].includes(`aria-label="${title} DEMO-A"`));
    assert.doesNotMatch(buttons[index], /\stitle=/);
  }
  assert.match(html, />查看<\/button>/);
});
