import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { DraftDescription } from "../src/app/dashboard/devices/register-draft";
import { type Draft, type ManualRow, manualFields } from "../src/app/dashboard/devices/register-manual";
import { copySource } from "../src/app/dashboard/devices/register-rows";
import { Dialog } from "../src/components/ui/dialog";
import assert from "node:assert/strict";
import test from "node:test";

const sample: ManualRow = {
  ...manualFields({}),
  stationId: "sample",
  source: "manual",
  id: `M-${"0123456789abcdef".repeat(2)}`,
  name: "虚构备用组件",
  type: "组件",
  assetCode: "SAMPLE-A",
  role: "operator",
  version: 2,
  at: "2026-01-01T10:00:00+08:00",
};

function description(draft: Draft) {
  const html = renderToStaticMarkup(
    createElement(Dialog, null, createElement(DraftDescription, { station: "虚构站", draft })),
  );
  assert.match(html, /虚构站.*仅填虚构资料，不接入采集或告警。/);
  return html;
}

test("复制和修改同一虚构手工档案，完整设备号一次选取，来源和版本在选区外", () => {
  const copy = description({ copy: copySource(sample) });
  const edit = description({ edit: sample });
  for (const html of [copy, edit]) {
    const number = html.match(/<bdi class="([^"]+)">([^<]+)<\/bdi>/);
    assert.equal(number?.[2], sample.id);
    assert.match(number[1], /select-all/);
    assert.match(number[1], /text-balance/);
    assert.match(number[1], /break-all/);
  }
  assert.match(copy, /复制自.*虚构备用组件.*设备编号/);
  assert.match(edit, /设备编号.*V2/);
});

test("虚构短号按原值呈现，新增手工档案不占来源和编号行", () => {
  const copy = description({ copy: { ...copySource(sample), id: "DEMO-1" } });
  assert.match(copy, />DEMO-1<\/bdi>/);
  assert.doesNotMatch(description({}), /复制自|设备编号/);
});
