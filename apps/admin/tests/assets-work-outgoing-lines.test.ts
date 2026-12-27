import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { ReadOnlyLineTable } from "../src/app/dashboard/assets/plant-line-panel";
import { type LineRecord, lineFieldsFrom, lineRows } from "../src/app/dashboard/assets/plant-lines";
import { type PlantNode, targetKey } from "../src/app/dashboard/assets/plant-nodes";
import assert from "node:assert/strict";
import test from "node:test";

test("虚构送出线路按目录逐条展示只读本体，选择子线只显示本线", () => {
  const stationId = "虚构站";
  const preset = { kind: "outgoing" };
  const children = ["虚构甲线", "虚构乙线"].map((lineName) => {
    const target = { ...preset, lineName };
    return {
      key: targetKey(target),
      areaId: stationId,
      name: lineName,
      preset: target,
      members: [`${lineName}成员`],
      children: [],
    };
  });
  const group = { key: targetKey(preset), areaId: stationId, name: "送出线路", preset, children };
  const profile = { ...lineFieldsFrom(), name: "虚构甲线本体", type: "虚构线路" };
  const records: LineRecord[] = [
    { stationId, kind: "collector", lineName: "虚构甲线", version: 1, profile: { ...profile, name: "虚构集电本体" } },
    { stationId, kind: "outgoing", lineName: "虚构乙线", version: 0, profile: null },
    { stationId, kind: "outgoing", lineName: "虚构甲线", version: 1, profile },
  ];
  function render(node: PlantNode) {
    const lines = lineRows(node, stationId, records);
    assert.ok(lines);
    return renderToStaticMarkup(createElement(ReadOnlyLineTable, { lines }));
  }

  const parent = render(group);
  assert.match(parent, /虚构甲线本体.*虚构线路.*虚构乙线.*未登记线路本体档案/);
  assert.doesNotMatch(parent, /虚构集电本体|成员|修订档案|登记档案/);
  const child = render(children[0]);
  assert.match(child, /虚构甲线本体.*虚构线路.*查看线路本体 虚构甲线/);
  assert.equal(child.match(/未提供/g)?.length, 3);
  assert.doesNotMatch(child, /虚构乙线/);
});
