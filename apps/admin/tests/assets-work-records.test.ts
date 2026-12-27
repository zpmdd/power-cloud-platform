import type { PositionRecord } from "../src/app/dashboard/assets/assets";
import { degreeLabel, plantRecord, recordChange, recordDraft } from "../src/app/dashboard/assets/plant-record";
import assert from "node:assert/strict";
import test from "node:test";

const unrecorded: PositionRecord = { version: 0, longitude: null, latitude: null, operation: null };

test("虚构资料初次登记经纬度时留空，成对填写后原样回填", () => {
  const row = plantRecord({ positionRecord: unrecorded });
  assert.equal(degreeLabel(row), "—");
  assert.deepEqual(recordDraft(row), { longitude: "", latitude: "", operation: "" });
  const pair = { longitude: "0.000000", latitude: "0" };
  const change = recordChange(row, "设置经纬度", { ...recordDraft(row), ...pair });
  assert.deepEqual(change, pair);
  const saved = plantRecord({ positionRecord: { ...unrecorded, ...pair, version: 1 } });
  assert.equal(degreeLabel(saved), "0.000000°，0°");
  assert.deepEqual(recordDraft(saved), { ...pair, operation: "" });
});

test("虚构投运状态单独登记，回读不补写经纬度", () => {
  const change = recordChange(unrecorded, "登记投运状态", { ...recordDraft(unrecorded), operation: "在运" });
  assert.deepEqual(change, { operation: "在运" });
  const row = plantRecord({ positionRecord: { ...unrecorded, version: 1, operation: "在运" } });
  assert.deepEqual(recordDraft(row), { longitude: "", latitude: "", operation: "在运" });
  assert.equal(degreeLabel(row), "—");
});
