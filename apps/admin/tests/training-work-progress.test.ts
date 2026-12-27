import { canMaintainLesson } from "../src/app/dashboard/training/training-photo";
import assert from "node:assert/strict";
import test from "node:test";

test("虚构培训的工作台按登记进度展示操作，独立页可维护已完成记录", () => {
  assert.equal(canMaintainLesson("operator", true, null), true);
  assert.equal(canMaintainLesson("operator", true, "processing"), true);
  assert.equal(canMaintainLesson("operator", true, "completed"), false);
  assert.equal(canMaintainLesson("operator", false, "completed"), true);
});
