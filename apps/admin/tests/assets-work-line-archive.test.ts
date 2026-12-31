import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { LineArchive, LineArchiveRows, LineVersions } from "../src/app/dashboard/assets/plant-line-archive";
import {
  type LineRevision,
  lineFieldsFrom,
  lineHistoryPath,
  lineRows,
  validLineArchive,
  validLineHistory,
} from "../src/app/dashboard/assets/plant-lines";
import { targetKey } from "../src/app/dashboard/assets/plant-nodes";
import assert from "node:assert/strict";
import test from "node:test";

const stationId = "虚构站";
const lineName = "虚构甲线 + 乙&丙";
const latest: LineRevision = {
  stationId,
  lineName,
  kind: "outgoing",
  version: 2,
  profile: { ...lineFieldsFrom(), name: "虚构修订名称", lineParameters: [{ name: "线径大小", value: "007.5000" }] },
  role: "operator",
  at: "2026-04-02T08:00:00+08:00",
};

test("虚构站没有线路节点也有只读入口，未登记线路不生成版本", () => {
  assert.ok(validLineArchive([], stationId, []));
  const button = renderToStaticMarkup(createElement(LineArchive, { nodes: [] }));
  assert.match(button, /无成员线路档案/);
  const empty = renderToStaticMarkup(createElement(LineArchiveRows, { stationName: stationId, rows: [] }));
  assert.match(empty, /虚构站.*本站暂无已登记且当前无成员的线路档案/);
  const line = { ...latest, version: 0, profile: null };
  assert.equal(renderToStaticMarkup(createElement(LineArchive, { line })), "");
});

test("同名集电线路的两个虚构方阵共用本体，送出线独立列入无成员档案", () => {
  const preset = { kind: "collector", lineName } as const;
  const children = ["虚构东阵", "虚构西阵"].map((arrayName) => {
    const target = { ...preset, arrayName };
    return { name: arrayName, key: targetKey(target), areaId: stationId, preset: target, children: [] };
  });
  const node = { name: "虚构目录显示名", key: targetKey(preset), areaId: stationId, preset, children };
  const collector = { ...latest, ...preset, profile: { ...lineFieldsFrom(), name: "虚构集电本体" } };
  const current = lineRows(node, stationId, [collector]);
  assert.equal(current?.length, 1);
  assert.equal(current?.[0].line.children.length, 2);
  const history = renderToStaticMarkup(createElement(LineVersions, { stationName: stationId, rows: [collector] }));
  assert.match(history, /集电线路（各方阵共用档案） · 原线路名「虚构甲线 \+ 乙&amp;丙」.*虚构集电本体/);
  assert.ok(validLineArchive([latest], stationId, [node]));
  const html = renderToStaticMarkup(createElement(LineArchiveRows, { stationName: stationId, rows: [latest] }));
  assert.match(html, /送出线路.*虚构修订名称.*最新登记 V2.*查看历版/);
  assert.doesNotMatch(html, /修订档案|登记档案|虚构集电本体/);
});

test("虚构线路历版按原站、种类及原名定位，原文和登记时间随各版保留", () => {
  const path = lineHistoryPath(latest);
  const [resource, query] = path.split("?");
  assert.equal(resource, `/stations/${encodeURIComponent(stationId)}/assets/plant-lines`);
  assert.deepEqual(Object.fromEntries(new URLSearchParams(query)), { view: "history", kind: "outgoing", lineName });
  const first = {
    ...latest,
    version: 1,
    at: "2026-04-01T08:00:00+08:00",
    profile: { ...lineFieldsFrom(), name: "虚构初版名称" },
  };
  const rows = [latest, first];
  assert.ok(validLineHistory(rows, latest));
  const html = renderToStaticMarkup(createElement(LineVersions, { stationName: stationId, rows }));
  assert.match(html, /送出线路 · 原线路名「虚构甲线 \+ 乙&amp;丙」.*版本与登记时间/);
  assert.doesNotMatch(html, /集电线路|各方阵共用档案/);
  assert.match(html, /电站名称.*虚构站/);
  assert.equal(html.match(/虚构站/g)?.length, 1);
  assert.match(html, /V2 · 2026-04-02 08:00:00 · 运行员.*V1 · 2026-04-01 08:00:00 · 运行员/);
  assert.match(html, /虚构修订名称.*007\.5000/);
});
