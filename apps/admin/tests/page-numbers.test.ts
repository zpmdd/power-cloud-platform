import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { PageNumbers } from "../src/app/dashboard/_components/page-numbers";
import assert from "node:assert/strict";
import test from "node:test";

function rendered(pages: number, current: number) {
  const html = renderToStaticMarkup(createElement(PageNumbers, { pages, current, onChange: () => undefined }));
  const buttons = [...html.matchAll(/<button[^>]+aria-label="第 (\d+) 页"[^>]*>/g)];
  assert.deepEqual(
    buttons.filter(([markup]) => markup.includes('aria-current="page"')).map(([, page]) => Number(page)),
    [current],
  );
  return buttons.map(([, page]) => Number(page));
}

test("短清单按页数列出可选页码", () => {
  assert.deepEqual(rendered(1, 1), [1]);
  assert.deepEqual(rendered(2, 2), [1, 2]);
});

test("长清单首尾常驻，页码窗口跟随当前页", () => {
  assert.deepEqual(rendered(80, 1), [1, 2, 3, 4, 5, 6, 80]);
  assert.deepEqual(rendered(80, 32), [1, 30, 31, 32, 33, 34, 80]);
  assert.deepEqual(rendered(80, 80), [1, 75, 76, 77, 78, 79, 80]);
});
