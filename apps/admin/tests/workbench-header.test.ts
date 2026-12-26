import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { WorkbenchFullscreen } from "../src/app/dashboard/_components/header/workbench-tools";
import assert from "node:assert/strict";
import test from "node:test";

test("工作台初次显示提供独立的全屏按钮", () => {
  const html = renderToStaticMarkup(createElement(WorkbenchFullscreen));
  assert.match(html, /aria-label="工作台全屏"/);
  assert.match(html, /aria-pressed="false"/);
});
