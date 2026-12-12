import { selectOrder } from "../src/app/dashboard/defects/selection";
import assert from "node:assert/strict";
import test from "node:test";

const newer = { stationId: "S1", id: "matching-prefix-2" };
const source = { stationId: "S1", id: "matching-prefix-1" };
const elsewhere = { ...source, stationId: "S2" };

test("站内记录按本站完整缺陷单号定位，优先于首行和上次选择", () => {
  const rows = [newer, elsewhere, source];
  assert.equal(selectOrder(rows, "S1", newer.id, source.id), source);
  assert.equal(selectOrder(rows, "S2", "", source.id), elsewhere);
  assert.equal(selectOrder([...rows].reverse(), "S1", "", source.id), source);
});

test("筛掉来源单、仅有同前缀或异站同号、单号重复时均不选中其他记录", () => {
  const rows = [newer, elsewhere];
  assert.equal(selectOrder(rows, "S1", newer.id, source.id), undefined);
  assert.equal(selectOrder(rows, "S1", newer.id, "matching-prefix"), undefined);
  assert.equal(selectOrder(rows, "S1", newer.id, ""), undefined);
  assert.equal(selectOrder([...rows, source, { ...source }], "S1", newer.id, source.id), undefined);
  assert.equal(selectOrder([], "S1", "", source.id), undefined);
});

test("普通列表和解除定位后沿用本站手选单号，失配时可取本站首行", () => {
  const rows = [elsewhere, newer, source];
  assert.equal(selectOrder(rows, "S1", source.id), source);
  assert.equal(selectOrder(rows, "S1", "expired"), newer);
  assert.equal(selectOrder([elsewhere], "S1", ""), undefined);
});
