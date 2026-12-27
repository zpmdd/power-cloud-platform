import type { Area, Asset, PlantTarget } from "../src/app/dashboard/assets/assets";
import {
  findPlantNode,
  modelYard,
  nodeDevices,
  plantNodes,
  plantTarget,
  targetKey,
} from "../src/app/dashboard/assets/plant-nodes";
import assert from "node:assert/strict";
import test from "node:test";

const root: Area = {
  id: "demo",
  name: "虚构示例站",
  deviceIds: [],
  deviceCount: 5,
  children: [
    { id: "demo-A2", name: "升压区", deviceCount: 2, deviceIds: ["甲", "乙"], children: [] },
    {
      id: "demo-A1",
      name: "发电区",
      deviceCount: 3,
      deviceIds: [],
      children: [{ id: "demo-A11", name: "虚构原方阵", deviceCount: 3, deviceIds: ["丙", "丁", "戊"], children: [] }],
    },
  ],
};

function asset(id: string, target: PlantTarget | null): Asset {
  const boost = id === "甲" || id === "乙";
  const area = boost ? root.children[0] : root.children[1].children[0];
  return {
    id,
    name: `虚构设备${id}`,
    stationId: root.id,
    areaId: area.id,
    areaName: area.name,
    areaPath: boost ? [root.id, area.id] : [root.id, "demo-A1", area.id],
    type: "箱变",
    model: "虚构同型号",
    manufacturer: "虚构厂家",
    status: "normal",
    attachmentId: "demo",
    componentCount: 0,
    locked: false,
    marked: false,
    position: null,
    version: 1,
    updatedAt: null,
    plantAssignment: { version: target ? 1 : 0, target },
  };
}

test("虚构同型号台账按登记电压、站用电和二次设备分开，未核定设备留在原方阵", () => {
  const rows = [
    asset("甲", { kind: "auxiliary" }),
    asset("乙", { kind: "primary", voltageKv: "35" }),
    asset("丙", { kind: "primary", voltageKv: "110" }),
    asset("丁", { kind: "secondary" }),
    asset("戊", null),
  ];
  const nodes = plantNodes(root, rows);
  const [primary, secondary] = nodes[0].children;
  assert.deepEqual(
    primary.children.map((node) => node.name),
    ["110 kV 设备", "35 kV 设备", "站用电系统"],
  );
  assert.deepEqual(
    primary.children.map((node) => nodeDevices(rows, node).map((item) => item.id)),
    [["丙"], ["乙"], ["甲"]],
  );
  assert.deepEqual(secondary.members, ["丁"]);
  assert.deepEqual(findPlantNode(nodes, "demo-A11")?.members, ["戊"]);
  assert.deepEqual(nodes[0].members, []);
  const yard = modelYard(nodes, "demo-A11");
  assert.ok(yard);
  assert.deepEqual(
    yard.children.map((child) => child.key),
    ["demo-A11"],
  );
  assert.deepEqual(yard.total.members, []);
  assert.equal(yard.collapse, undefined);
});

test("虚构集电线路按名称区分同名方阵，送出线路独立，台账归属与原分区合计不重不漏", () => {
  const first = plantTarget({ kind: "collector", lineName: "虚构甲线", arrayName: "虚构同名阵" });
  assert.ok(first);
  const second = { kind: "collector", lineName: "虚构乙线", arrayName: "虚构同名阵" } as const;
  const rows = [
    asset("甲", null),
    asset("乙", { kind: "outgoing", lineName: "虚构出线" }),
    asset("丙", first),
    asset("丁", second),
    asset("戊", first),
  ];
  const nodes = plantNodes(root, rows);
  const collector = nodes[1].children[0];
  assert.equal(collector.children.length, 2);
  const yard = modelYard(nodes, "demo-A1");
  assert.ok(yard);
  assert.equal(yard.collapse, nodes[0]);
  assert.equal(yard.node, nodes[1]);
  assert.deepEqual(nodeDevices(rows, yard.node), []);
  assert.deepEqual(yard.children, [...collector.children, nodes[1].children[1]]);
  assert.equal(yard.total, collector);
  assert.deepEqual(
    nodeDevices(rows, yard.total).map((row) => row.id),
    ["丙", "丁", "戊"],
  );
  assert.deepEqual(findPlantNode(nodes, targetKey(first))?.members, ["丙", "戊"]);
  assert.deepEqual(findPlantNode(nodes, targetKey(second))?.members, ["丁"]);
  assert.deepEqual(nodes[2].children[0].members, ["乙"]);
  assert.deepEqual(
    [nodes[0], collector, nodes[2], nodes[1].children[1]]
      .flatMap((node) => nodeDevices(rows, node).map((row) => row.id))
      .sort(),
    rows.map((row) => row.id).sort(),
  );
});
