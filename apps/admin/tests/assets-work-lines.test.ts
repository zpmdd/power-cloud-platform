import { isLineNode, type LineRecord, lineFieldsFrom, lineRows } from "../src/app/dashboard/assets/plant-lines";
import { type PlantNode, targetKey } from "../src/app/dashboard/assets/plant-nodes";
import assert from "node:assert/strict";
import test from "node:test";

const station = "虚构示例站";
const lineName = "虚构甲线";
const profile = { ...lineFieldsFrom(), name: "虚构线路档案", type: "虚构线路", model: "虚构型号" };

function line(kind: LineRecord["kind"]): PlantNode {
  const preset = { kind, lineName };
  return { key: targetKey(preset), areaId: station, name: lineName, preset, members: ["虚构成员"], children: [] };
}

test("集电线路的空档案保持未登记，方阵仍可独立查看成员", () => {
  const collector = line("collector");
  const preset = { kind: "collector", lineName, arrayName: "虚构方阵" };
  const array = {
    key: targetKey(preset),
    areaId: station,
    name: preset.arrayName,
    preset,
    members: ["虚构成员"],
    children: [],
  };
  collector.children.push(array);
  const rows = lineRows(collector, station, [
    { stationId: station, kind: "collector", lineName, version: 0, profile: null },
  ]);
  assert.equal(rows?.[0].row.profile, null);
  assert.equal(rows?.[0].line.children[0].name, "虚构方阵");
  assert.equal(isLineNode(array), false);
});

test("同名虚构送出和集电线路按归属种类展示各自的本体档案", () => {
  const rows: LineRecord[] = [
    { stationId: station, kind: "collector", lineName, version: 1, profile: { ...profile, bayCode: "虚构集电间隔" } },
    { stationId: station, kind: "outgoing", lineName, version: 2, profile: { ...profile, bayCode: "虚构送出间隔" } },
  ];
  const preset = { kind: "outgoing" };
  const outgoing: PlantNode = {
    key: targetKey(preset),
    areaId: station,
    preset,
    name: "送出线路",
    children: [line("outgoing")],
  };
  assert.deepEqual(
    lineRows(outgoing, station, rows)?.map(({ row }) => row.profile?.bayCode),
    ["虚构送出间隔"],
  );
  assert.equal(lineRows(line("collector"), station, rows)?.[0].row.profile?.bayCode, "虚构集电间隔");
});

test("虚构手工台账只带入本体字段，未填间隔编码保持空白", () => {
  const manual = { ...profile, assetCode: "虚构内部编号", quantity: 2 };
  assert.deepEqual(lineFieldsFrom(manual), profile);
  assert.equal(lineFieldsFrom(manual).bayCode, "");
});
