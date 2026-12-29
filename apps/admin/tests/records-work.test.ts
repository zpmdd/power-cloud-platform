import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { RecordMonths } from "../src/app/dashboard/records/record-months";
import assert from "node:assert/strict";
import test from "node:test";

test("虚构年度清单保留十二个月的可选读数、已选空月和全年峰值", () => {
  const counts = [7, 0, 1, 4, 8, 2, 3, 0, 0, 0, 0, 1];
  const html = renderToStaticMarkup(createElement(RecordMonths, { counts, selected: 2, select: () => undefined }));
  assert.equal(html.match(/<button/g)?.length, 12);
  assert.equal(html.match(/aria-pressed="true"/g)?.length, 1);
  assert.match(html, /aria-pressed="true" aria-label="2 月，0 条"/);
  assert.match(html, /aria-label="5 月，8 条"/);
  assert.match(html, /height:100%/);
});
