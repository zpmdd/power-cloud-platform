import { fitStationMap, stationMap } from "../src/app/dashboard/work/station-map";
import assert from "node:assert/strict";
import test from "node:test";

test("虚构光伏站按全图等比居中，站房锚点包括上下留边", () => {
  const map = stationMap("S1");
  assert.ok(map);
  const frame = fitStationMap(map, 600, 510, 1);
  assert.equal(frame.width, 600);
  assert.equal(frame.height, 420);
  assert.equal(frame.x, 426);
  assert.ok(Math.abs((510 - frame.height) / 2 + frame.y - 301.8) < 0.001);
});

test("虚构站全图从初始档放大一档，左右留边和表面滚动只计一次", () => {
  const map = stationMap("S1");
  assert.ok(map);
  const fit = fitStationMap(map, 1000, 560, 1);
  assert.equal((1000 - fit.width) / 2 + fit.x, 668);
  const frame = fitStationMap(map, 1000, 560, 1.7 / 1.3);
  assert.ok(Math.abs(frame.width / frame.height - 10 / 7) < 0.001);
  assert.ok(Math.abs(frame.x - frame.scrollLeft - 710) < 0.001);
  assert.ok(Math.abs(frame.y - frame.scrollTop - 342.4) < 0.001);
});

test("自选虚构底图沿用视口中心站标", () => {
  const frame = fitStationMap(undefined, 600, 510, 2.2);
  assert.equal(frame.x - frame.scrollLeft, 300);
  assert.equal(frame.y - frame.scrollTop, 255);
});
