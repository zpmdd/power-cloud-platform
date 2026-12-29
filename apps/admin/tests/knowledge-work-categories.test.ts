import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { CategoryList } from "../src/app/dashboard/defects/category-work";
import type { Defect } from "../src/app/dashboard/defects/defects";
import { childrenOf, deviceTypes, emptyQuery, matchesQuery } from "../src/app/dashboard/knowledge/work-data";
import assert from "node:assert/strict";
import test from "node:test";

const history: Defect = {
  id: "fictional-order",
  stationId: "fictional-station",
  deviceId: null,
  deviceName: "虚构设备",
  deviceType: "二次设备",
  categoryId: null,
  categoryName: "通信装置故障",
  description: "虚构历史记录",
  location: "虚构间隔",
  level: "general",
  shutdown: false,
  lostKwh: null,
  reportedAt: "2030-01-01T00:00:00Z",
  status: "archived",
  version: 3,
  result: "虚构结果",
};

test("二次设备保留预置顺序，同名本站类别与历史名称各自检索", () => {
  const type = "二次设备";
  const names = childrenOf(type, [], []).map((item) => item.name);
  assert.deepEqual(names.slice(-3), ["自动装置故障", "通信远动装置故障", "其他"]);
  const local = { id: "fictional-local", name: history.categoryName, deviceType: type, enabled: true, limitHours: 24 };
  const rows = [history, { ...history, id: "fictional-local-order", categoryId: local.id }];
  const options = childrenOf(type, [local], rows);
  assert.ok(options.some((item) => item.name === "通信远动装置故障"));
  for (const row of rows) {
    const key = row.categoryId ? `id:${row.categoryId}` : `name:${row.categoryName}`;
    assert.ok(options.some((option) => option.id === key));
    assert.deepEqual(
      rows.filter((item) => matchesQuery(item, { ...emptyQuery, deviceType: type, category: key })),
      [row],
    );
  }
});

test("知识树按原类型区分箱逆变一体机和历史一体机", () => {
  const rows = [
    { ...history, deviceType: "一体机" },
    { ...history, id: "fictional-box", deviceType: "箱逆变一体机" },
  ];
  const types = deviceTypes([], rows).map((item) => item.id);
  const start = types.indexOf("变压器");
  assert.deepEqual(types.slice(start, start + 3), ["变压器", "箱逆变一体机", "储能系统"]);
  for (const row of rows) {
    assert.equal(types.filter((type) => type === row.deviceType).length, 1);
    assert.deepEqual(
      rows.filter((item) => matchesQuery(item, { ...emptyQuery, deviceType: row.deviceType })),
      [row],
    );
  }
});

test("故障类别按设备顺序补齐导航，本站原类别保留，预置类型不产生记录", () => {
  const html = renderToStaticMarkup(
    createElement(CategoryList, {
      deviceType: "箱逆变一体机",
      keyword: "",
      setKeyword: () => undefined,
      types: ["一体机"],
      categories: [{ id: "fictional-type", deviceType: "一体机", name: "虚构原类别", limitHours: 24 }],
      readOnly: true,
      choose: () => undefined,
      reload: () => undefined,
      select: () => undefined,
    }),
  );
  const groups = Array.from(
    html.matchAll(/<button[^>]+aria-pressed="\w+"[^>]*>([^<]+)<span[^>]*>(\d+)<\/span>/g),
    (m) => [m[1], Number(m[2])],
  );
  const names = groups.map(([name]) => name);
  for (const [before, type, after] of [
    ["组件", "接地/站用变", "风机"],
    ["变压器", "箱逆变一体机", "储能系统"],
  ]) {
    const start = names.indexOf(before);
    assert.deepEqual(names.slice(start, start + 3), [before, type, after]);
  }
  assert.deepEqual(
    groups.filter(([, count]) => count),
    [["一体机", 1]],
  );
  assert.match(html, /<td[^>]*>该设备类型暂无类别<\/td>/);
});
