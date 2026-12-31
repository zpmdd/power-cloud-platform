import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import type { Area, Asset, PlantTarget } from "../src/app/dashboard/assets/assets";
import { PlantBranch, plantDirectory } from "../src/app/dashboard/assets/plant-directory";
import { lineFieldsFrom, lineRows } from "../src/app/dashboard/assets/plant-lines";
import {
  findPlantNode,
  memberPath,
  modelYard,
  nodeDevices,
  plantNodes,
  plantTarget,
  targetKey,
} from "../src/app/dashboard/assets/plant-nodes";
import {
  type AssignmentChange,
  matchesDestination,
  matchesHistory,
  matchesImpact,
  matchesRelease,
  originalNodeKey,
  releaseReason,
} from "../src/app/dashboard/assets/plant-release";
import { AssignmentVersions, ReleaseButton, ReleaseSummary } from "../src/app/dashboard/assets/plant-release-dialog";
import { assignmentLabel, NodeAssignmentButton, nodeAssignment } from "../src/app/dashboard/assets/plant-table";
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

test("虚构已解除设备按原分区显示归属版本，未登记设备与现有线路成员各计一次", () => {
  const lineName = "虚构同名线";
  const rows: Asset[] = [
    asset("甲", null),
    asset("乙", { kind: "outgoing", lineName }),
    { ...asset("丙", null), plantAssignment: { version: 4, target: null, released: true } },
    asset("丁", { kind: "collector", lineName, arrayName: "虚构东阵" }),
    asset("戊", null),
  ];
  const { ledger, nodes } = plantDirectory(root, rows);
  assert.equal(ledger, rows);
  const yard = modelYard(nodes, "demo-A11");
  assert.ok(yard);
  const original = nodeDevices(rows, findPlantNode(nodes, "demo-A11"));
  assert.deepEqual(original, [rows[2], rows[4]]);
  assert.equal(assignmentLabel(original[0]), "虚构原方阵（原分区，已解除） · V4");
  assert.equal(assignmentLabel(original[1]), "虚构原方阵（原分区，未核定）");
  assert.equal(assignmentLabel(rows[3]), "集电线路 / 虚构同名线 / 虚构东阵");
  assert.deepEqual(yard.total.members, ["丁"]);
  assert.deepEqual(nodes[2].members, ["乙"]);
  const counted = [...original, ...[nodes[0], yard.total, nodes[2]].flatMap((node) => nodeDevices(rows, node))];
  assert.deepEqual(counted.map((row) => row.id).sort(), rows.map((row) => row.id).sort());
  const profile = { ...lineFieldsFrom(), name: "虚构集电本体" };
  const line = { stationId: root.id, kind: "collector", lineName, version: 2, profile } as const;
  assert.deepEqual(
    lineRows(yard.total, root.id, [line])?.map(({ row }) => row),
    [line],
  );
});

test("虚构运维目录分列一次设备直属与合计，直列厂区线路并展开所选线路的方阵", () => {
  const rows = [
    asset("甲", { kind: "primary", voltageKv: "35" }),
    asset("乙", { kind: "auxiliary" }),
    asset("丙", { kind: "collector", lineName: "虚构甲线", arrayName: "虚构同名阵" }),
    asset("丁", { kind: "collector", lineName: "虚构乙线", arrayName: "虚构同名阵" }),
    asset("戊", null),
  ];
  const { nodes } = plantDirectory(root, rows, undefined, true);
  const [primary] = nodes[0].children;
  const [voltage, auxiliary, total] = primary.children;
  assert.deepEqual(nodeDevices(rows, primary), []);
  assert.deepEqual(nodeDevices(rows, voltage), [rows[0]]);
  assert.deepEqual(nodeDevices(rows, auxiliary), [rows[1]]);
  assert.deepEqual(nodeDevices(rows, findPlantNode(nodes, total.key)), rows.slice(0, 2));
  assert.deepEqual(nodeDevices(rows, plantNodes(root, rows)[0].children[0]), rows.slice(0, 2));

  function tree(selected: string, openLine?: string) {
    const yard = modelYard(nodes, selected);
    const operations = { openLine, setOpenLine: () => undefined };
    return renderToStaticMarkup(
      nodes.map((node) =>
        createElement(PlantBranch, { key: node.key, node, selected, yard, operations, choose: () => undefined }),
      ),
    );
  }
  assert.match(tree(primary.key), /折叠升压站.*折叠一次设备.*35 kV 设备.*站用电系统.*一次设备成员合计/);
  const yard = modelYard(nodes, nodes[1].key);
  assert.ok(yard);
  const [first, second, original] = yard.children;
  const html = tree(second.key);
  assert.match(html, /展开升压站.*折叠厂区.*展开虚构甲线.*折叠虚构乙线.*虚构原方阵.*集电线路成员合计 2 台/);
  assert.doesNotMatch(html, /(?:展开|折叠)集电线路/);
  const array = first.children[0];
  assert.match(tree(array.key), /折叠虚构甲线.*展开虚构乙线/);
  assert.match(tree(array.key, second.key), /展开虚构甲线.*aria-pressed="true"[^>]*>虚构同名阵.*折叠虚构乙线/);
  assert.deepEqual(nodeDevices(rows, second.children[0]), [rows[3]]);
  assert.deepEqual(nodeDevices(rows, original), [rows[4]]);
  assert.deepEqual(nodeDevices(rows, yard.total), rows.slice(2, 4));
});

test("虚构厂站成员入口按原路径列出派生分支，与展开、名称和合计分开", () => {
  const lineName = "虚构同名线";
  const target = { kind: "collector", lineName, arrayName: "虚构原方阵" } as const;
  const { nodes } = plantDirectory(root, [
    asset("甲", { kind: "primary", voltageKv: "35" }),
    asset("乙", { kind: "auxiliary" }),
    asset("丙", target),
    asset("丁", { kind: "outgoing", lineName }),
    asset("戊", null),
  ]);
  const selected = targetKey(target);
  const yard = modelYard(nodes, selected);
  const html = renderToStaticMarkup(
    nodes.map((node) =>
      createElement(PlantBranch, {
        key: node.key,
        node,
        selected,
        yard,
        choose: () => undefined,
        viewMembers: () => undefined,
      }),
    ),
  );
  assert.match(html, /折叠虚构同名线.*aria-pressed="true"[^>]*>虚构原方阵.*集电线路成员合计 1 台/);
  assert.deepEqual(
    Array.from(html.matchAll(/aria-label="清除设备筛选并查看全部成员 · ([^"]+)"/g), (match) => match[1]),
    [
      "升压站 / 一次设备 / 35 kV 设备 · 1 台",
      "厂区 / 集电线路「虚构同名线」 · 1 台",
      "厂区 / 集电线路「虚构同名线」 / 方阵「虚构原方阵」 · 1 台",
      "送出线路「虚构同名线」 · 1 台",
    ],
  );
});

test("虚构厂站成员入口按整线和具体方阵原键取数，保留异线同名方阵及原分区", () => {
  const line = { kind: "collector", lineName: "虚构甲线" } as const;
  const first = { ...line, arrayName: "虚构原方阵" };
  const other = { ...first, lineName: "虚构乙线" };
  const { nodes, ledger } = plantDirectory(root, [
    asset("甲", first),
    asset("乙", { ...line, arrayName: "虚构西阵" }),
    asset("丙", other),
    asset("丁", { kind: "outgoing", lineName: line.lineName }),
    asset("戊", null),
  ]);
  assert.ok(ledger);
  const members = (key: string) => nodeDevices(ledger, findPlantNode(nodes, key)).map((row) => row.id);
  assert.deepEqual(members(targetKey(line)), ["甲", "乙"]);
  assert.deepEqual(members(targetKey(first)), ["甲"]);
  assert.deepEqual(members(targetKey(other)), ["丙"]);
  assert.deepEqual(members("demo-A11"), ["戊"]);
  assert.equal(memberPath(findPlantNode(nodes, targetKey(other))), "厂区 / 集电线路「虚构乙线」 / 方阵「虚构原方阵」");
});

test("虚构厂站新增归属按所选电压组、同名方阵的父线路和送出线路带入完整目标", () => {
  const first = { kind: "collector", lineName: "虚构甲线", arrayName: "虚构原方阵" } as const;
  const second = { ...first, lineName: "虚构乙线" };
  const voltage = { kind: "primary", voltageKv: "35" } as const;
  const outgoing = { kind: "outgoing", lineName: second.lineName } as const;
  const { nodes } = plantDirectory(root, [
    asset("甲", voltage),
    asset("乙", outgoing),
    asset("丙", first),
    asset("丁", second),
    asset("戊", null),
  ]);
  for (const [preset, fixedPath] of [
    [voltage, "升压站 / 一次设备 / 35 kV 设备"],
    [first, "厂区 / 集电线路「虚构甲线」 / 方阵「虚构原方阵」"],
    [second, "厂区 / 集电线路「虚构乙线」 / 方阵「虚构原方阵」"],
    [outgoing, "送出线路「虚构乙线」"],
  ] as const) {
    const node = findPlantNode(nodes, targetKey(preset));
    assert.deepEqual(nodeAssignment(root.id, node), { preset, fixedPath });
    const html = renderToStaticMarkup(
      createElement(NodeAssignmentButton, { node, stationId: root.id, multiple: false, begin: () => undefined }),
    );
    assert.match(html, /aria-haspopup="dialog".*新增归属/);
    assert.doesNotMatch(html, / disabled=/);
    assert.ok(html.includes(fixedPath));
  }
});

function impactFields(item: Asset, beforeTarget: PlantTarget, lineMembers: number) {
  return {
    stationId: root.id,
    deviceId: item.id,
    deviceName: item.name,
    areaId: item.areaId,
    areaPath: item.areaPath,
    areaName: item.areaName,
    beforeVersion: 1,
    beforeTarget,
    branchMembers: 1,
    branchRemaining: 0,
    lineMembers,
    lineRemaining: lineMembers - 1,
  };
}

test("虚构厂站归属按单选与本行分列，方阵末台按整站核对同线剩余成员", () => {
  const target = { kind: "collector", lineName: "虚构同名线", arrayName: "虚构东阵" } as const;
  const selected = asset("丙", target);
  const row = asset("丁", { ...target, arrayName: "虚构西阵" });
  const review = () => undefined;
  const toolbar = renderToStaticMarkup(createElement(ReleaseButton, { selected, review }));
  const inline = renderToStaticMarkup(createElement(ReleaseButton, { row, review }));
  assert.match(toolbar, /解除所选厂站归属 虚构设备丙 · 丙 · V1/);
  assert.match(inline, /解除本行厂站归属 虚构设备丁 · 丁 · V1/);
  const { ledger } = plantDirectory(root, [
    asset("甲", null),
    asset("乙", { kind: "outgoing", lineName: target.lineName }),
    selected,
    row,
    asset("戊", null),
  ]);
  assert.ok(ledger);
  const expected = impactFields(selected, target, 2);
  assert.ok(matchesImpact({ version: 1, expected }, selected, ledger));
  assert.equal(originalNodeKey(expected), "demo-A11");
  const html = renderToStaticMarkup(createElement(ReleaseSummary, { expected }));
  assert.ok(html.includes("厂区 / 集电线路 / 虚构同名线 / 虚构东阵 · V1"));
  assert.match(html, /虚构原方阵.*该分支 1 台，解除后余 0 台.*整条线路 2 台，解除后余 1 台/);
});

test("虚构厂站归属按原键保留末台线路档案，根直属去向与已有两版历史对应", () => {
  const target = { kind: "outgoing", lineName: "虚构送出线" } as const;
  const item = { ...asset("甲", target), areaId: root.id, areaName: root.name, areaPath: [root.id] };
  const expected = impactFields(item, target, 1);
  assert.ok(matchesImpact({ version: 1, expected }, item, [item]));
  assert.equal(originalNodeKey(expected), "demo/direct");
  assert.match(renderToStaticMarkup(createElement(ReleaseSummary, { expected })), /站直属设备.*无成员线路档案/);
  const released = { version: 2, target: null, released: true } as const;
  const current = { ...item, plantAssignment: released };
  const rows: AssignmentChange[] = [
    {
      ...expected,
      ...released,
      action: "release",
      reason: "虚构调整",
      role: "operator",
      at: "2026-10-12T12:00:00+08:00",
    },
    {
      stationId: root.id,
      deviceId: item.id,
      version: 1,
      action: "assign",
      target,
      role: "operator",
      at: "2026-10-11T12:00:00+08:00",
    },
  ];
  assert.ok(matchesRelease(rows[0], item, expected, releaseReason(" 虚构调整 ")));
  assert.ok(matchesDestination(current, expected));
  assert.ok(matchesHistory(rows, current));
  const html = renderToStaticMarkup(createElement(AssignmentVersions, { rows }));
  assert.match(html, /<ol class="[^"]*\bdivide-y\b/);
  assert.doesNotMatch(html, /<li [^>]*\bborder-t\b/);
  assert.match(html, /V2 · 解除归属.*虚构送出线.*站直属设备.*虚构调整.*V1 · 登记归属.*变更前 · 未记录/);
});
