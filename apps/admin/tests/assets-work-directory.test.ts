import { directoryWidth, dragWidth, keyWidth } from "../src/app/dashboard/assets/directory-width";
import assert from "node:assert/strict";
import test from "node:test";

test("虚构站目录按当前字号换算拖动距离，保留列表空间", () => {
  assert.equal(dragWidth(directoryWidth.initial, 48, 16), 18);
  assert.equal(dragWidth(directoryWidth.initial, 60, 20), 18);
  assert.equal(dragWidth(22, 48, 16), 23);
  assert.equal(dragWidth(14, -48, 16), 13);
});

test("虚构站目录支持键盘微调、两端定位和恢复默认", () => {
  assert.equal(keyWidth(15, "ArrowRight"), 16);
  assert.equal(keyWidth(16, "ArrowLeft"), 15);
  assert.equal(keyWidth(16, "Home"), 13);
  assert.equal(keyWidth(16, "End"), 23);
  assert.equal(keyWidth(23, "Enter"), 15);
});
