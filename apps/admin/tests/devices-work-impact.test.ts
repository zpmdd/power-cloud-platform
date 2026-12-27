import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { ImpactButton, ImpactSummary, impactTarget } from "../src/app/dashboard/devices/register-impact";
import { registrationFor, withCatalog } from "../src/app/dashboard/devices/register-rows";
import type { RegisterRow } from "../src/app/dashboard/devices/registration";
import assert from "node:assert/strict";
import test from "node:test";

const stationId = "sample";
const devices = ["甲", "乙"].map((name) => ({
  stationId,
  id: `sample-${name}`,
  name: `虚构设备${name}`,
  type: "主变",
  status: "normal" as const,
}));
const records = new Map<string, RegisterRow>(
  devices.map(({ id }, index) => [
    id,
    {
      id,
      stationId,
      version: index + 1,
      assetCode: `SAMPLE-${index + 1}`,
      commissionedAt: null,
      registeredAt: null,
      organization: "虚构单位",
      note: "",
    },
  ]),
);
const [one, row] = withCatalog(stationId, devices, [], [], records);

test("工具栏单选甲与行内乙的退役影响分别指向本台原号和登记版", () => {
  const selected = impactTarget(stationId, one, registrationFor(one, records));
  const inline = impactTarget(stationId, row, registrationFor(row, records));
  assert.ok(selected && inline);
  const toolbar = renderToStaticMarkup(createElement(ImpactButton, { target: selected }));
  const action = renderToStaticMarkup(createElement(ImpactButton, { target: inline, inline: true }));
  assert.match(toolbar, /退役影响 虚构设备甲 · sample-甲 · V1（只读）/);
  assert.match(action, /退役影响 虚构设备乙 · sample-乙 · V2（只读）/);
});

test("接入设备按原号分列位置、归属和可查的当前与历史引用", () => {
  const target = impactTarget(stationId, row, registrationFor(row, records));
  assert.ok(target);
  const html = renderToStaticMarkup(
    createElement(ImpactSummary, {
      target,
      data: {
        ...target,
        source: "connected",
        readOnly: true,
        retirementSupported: false,
        scopeLimited: true,
        position: { coverage: "direct", areaId: "sample-area", version: 4, marked: true, locked: true },
        positionRecord: { coverage: "direct", present: true, version: 2 },
        plantAssignment: { coverage: "direct", version: 3, state: "released" },
        components: { coverage: "direct", count: 2 },
        defects: { coverage: "direct", active: 1, archived: 3, withdrawn: 0 },
        tasks: { coverage: "partial", active: 2, archived: null, withdrawn: 1 },
        standards: { coverage: "unverified" },
        plans: { coverage: "direct", enabled: 3, paused: 1, removed: 0, previousOnly: 2, usingStopped: 1 },
      },
    }),
  )
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");
  for (const text of [
    "sample-乙",
    "SAMPLE-2",
    "未登记",
    "已标注 · V4",
    "已锁定",
    "已登记 · V2",
    "已解除 · V3",
    "仅显示当前可查来源",
    "已归档 3",
    "已撤回 0",
    "在办 至少 2",
    "已归档 未核实",
    "已撤派 至少 1",
    "巡检标准 未核实",
    "其中沿用已停标准 1",
    "仅历史 2",
  ]) {
    assert.ok(html.includes(text), text);
  }
});
