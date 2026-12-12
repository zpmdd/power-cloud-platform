import { groupStations } from "../src/app/dashboard/assets/station-regions";
import type { Station } from "../src/lib/power";
import { authorizedStations, regionLabels, stationLocation, stationOptions } from "../src/lib/station-options";
import assert from "node:assert/strict";
import test from "node:test";

function site(id: string, province: string, city: string): Station {
  return {
    id,
    name: "虚构电站",
    capacityMW: 10,
    region: { province: { id: province, name: "虚构甲省" }, city: { id: city, name: "虚构一市" } },
  };
}

test("不完整的授权回执可重读，不能把无效站号混入授权或推断为空授权", () => {
  const a = site("A", "P", "X");
  const b = site("B", "P", "Y");
  for (const bad of [
    null,
    {},
    [],
    1,
    { id: 0 },
    { ...b, id: " " },
    { ...b, id: "B\u200b" },
    { ...b, capacityMW: {} },
  ]) {
    assert.equal(authorizedStations([a, bad]), null);
    assert.equal(authorizedStations([a, bad], ["A", "B"]), null);
  }
  for (const bad of [null, {}, 1, "站点"]) assert.equal(authorizedStations(bad), null);
  assert.deepEqual(authorizedStations([]), []);
  assert.deepEqual(authorizedStations([a, b], []), []);
  assert.deepEqual(authorizedStations([a, b], ["B"]), [b]);
  const rows = authorizedStations([a, b, { ...a, name: null }], ["A", "B"]);
  assert.ok(rows);
  assert.equal(groupStations(rows).kind, "conflict");
  assert.deepEqual(stationOptions(rows).sites, [a, b]);
  assert.equal(stationOptions(rows).selectable("A"), false);
});

test("授权范围缩减后固定当前站，补回和重排序不自动切站或带回原单据", () => {
  const a = site("A", "P", "X");
  const b = site("B", "P", "Y");
  const original = { stationId: "B", taskId: "虚构工单", recordDefectId: "虚构缺陷" };
  assert.deepEqual(stationLocation([a, b], original), { ...original, station: b });
  const current = stationLocation([a], original);
  assert.deepEqual(current, { station: a, stationId: "A", taskId: "", recordDefectId: undefined });
  assert.deepEqual(stationLocation([b, a], current), current);
  assert.equal(stationLocation([a, b], { ...current, stationId: "B" }).taskId, "");
  const empty = stationLocation([], original);
  assert.deepEqual(empty, { station: undefined, stationId: "", taskId: "", recordDefectId: undefined });
  assert.deepEqual(stationLocation([a, b], empty), current);
  for (const pending of [undefined, null]) assert.deepEqual(stationLocation(pending, original), empty);
  assert.deepEqual(stationLocation([a, b], original), { ...original, station: b });
});

test("仅按已有授权站点成树，按站号去重，同名不同号分别展示", () => {
  const [a, b, c, d] = [site("A", "P", "X"), site("B", "P", "Y"), site("C", "Q", "X"), site("D", "P", "X")];
  const input = [a, b, c, d, structuredClone(a)];
  const before = structuredClone(input);
  const tree = groupStations(input);
  assert.equal(tree.kind, "ready");
  assert.equal(tree.count, 4);
  assert.deepEqual(
    tree.provinces.map((p) => [p.id, p.count]),
    [
      ["P", 3],
      ["Q", 1],
    ],
  );
  const [first, second] = tree.provinces;
  assert.deepEqual(first.cities.get("X")?.stations, [a, d]);
  assert.deepEqual(first.cities.get("Y")?.stations, [b]);
  assert.deepEqual(second.cities.get("X")?.stations, [c]);
  assert.deepEqual(tree.provinces.map(regionLabels(tree.provinces)), ["虚构甲省 · P", "虚构甲省 · Q"]);
  const cities = [...first.cities.values()];
  assert.deepEqual(cities.map(regionLabels(cities)), ["虚构一市 · X", "虚构一市 · Y"]);
  const scoped = groupStations([b]);
  assert.equal(scoped.kind, "ready");
  assert.equal(scoped.count, 1);
  assert.deepEqual([...scoped.provinces[0].cities.keys()], ["Y"]);
  assert.equal(regionLabels([b])(b), "虚构电站");
  assert.deepEqual(input, before);
});

test("旧站点清单不猜测区域，混合或歧义资料不能拼成一个错误的省市", () => {
  const a = site("A", "P", "X");
  const legacy = { id: "B", name: "虚构二站", capacityMW: 20 };
  assert.equal(groupStations([legacy]).kind, "legacy");
  assert.equal(groupStations([]).kind, "legacy");
  const badProvince = site("B", "P", "Y");
  const badCity = site("B", "P", "X");
  assert.ok(badProvince.region && badCity.region);
  badProvince.region.province.name = "虚构乙省";
  badCity.region.city.name = "虚构二市";
  for (const b of [
    legacy,
    badProvince,
    badCity,
    site("A", "P", "Y"),
    site("A", "Q", "X"),
    { ...a, name: "虚构同号异名站" },
    { ...a, capacityMW: 11 },
    site("C", "P", " "),
    site("C", "", "X"),
    { ...a, region: null } as unknown as Station,
    { ...a, region: { province: { id: "P", name: "虚构甲省" } } } as Station,
  ]) {
    assert.equal(groupStations([a, b]).kind, "conflict");
  }
});

test("空白折叠或兼容字符使名称易混时显示完整编号", () => {
  const stations = [
    { id: "S-01-A", name: "虚构 Ａ站" },
    { id: "S-02-A", name: "虚构  A站" },
    { id: "S-03-A", name: "虚构 B站" },
  ];
  assert.deepEqual(stations.map(regionLabels(stations)), ["虚构 Ａ站 · S-01-A", "虚构  A站 · S-02-A", "虚构 B站"]);
});

test("非当前站缺名或回执类型异常时保留可用站，标号并禁用异常项", () => {
  const a = site("A", "P", "X");
  for (const badName of [undefined, null, "", "  ", 9, {}, ["虚构站"], "虚构\u200b站"]) {
    const b = { ...site("B", "P", "Y"), name: badName } as Station;
    const { sites, selectable, label } = stationOptions([a, b]);
    assert.equal(groupStations([a, b]).kind, "conflict");
    assert.equal(selectable("A"), true);
    assert.equal(selectable("B"), false);
    assert.equal(selectable("C"), false);
    assert.deepEqual(sites.map(label), ["虚构电站", "站名待核 · B"]);
    assert.equal(label(b), "站名待核 · B");
  }
});

test("工作台与台账按完整编号区分同名同容量，重复站号不得覆盖首项", () => {
  const a = site("A", "P", "X");
  const b = site("B", "P", "Y");
  const { sites, label, selectable } = stationOptions([a, b, structuredClone(a), { ...b, id: "" }]);
  assert.deepEqual(sites.map(label), ["虚构电站 · A", "虚构电站 · B"]);
  assert.equal(selectable("A"), true);
  assert.equal(selectable("B"), true);
  assert.equal(selectable(""), false);
  for (const changed of [
    { ...a, name: "虚构另站" },
    { ...a, capacityMW: 11 },
  ]) {
    const options = stationOptions([a, b, changed]);
    assert.deepEqual(options.sites, [a, b]);
    assert.equal(options.selectable("A"), false);
    assert.equal(options.selectable("B"), true);
  }
});
