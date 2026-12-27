import { tabScrollDelta } from "../src/app/dashboard/_components/workspace/workspace-tabs";
import assert from "node:assert/strict";
import test from "node:test";

function bounds(left: number, width: number) {
  return { left, width, right: left + width };
}

test("虚构设备的第二张详情签打开后，标签条重算仍能看全当前签和关闭按钮", () => {
  const strip = bounds(0, 416);
  const main = bounds(16, 136);
  const first = bounds(main.right + 4, 168);
  const second = bounds(first.right + 4, 168);
  const slot = bounds(first.left, second.right - first.left);
  const shift = tabScrollDelta(strip, slot, second);
  assert.equal(second.right - shift, strip.right - 16);

  const movedMain = bounds(main.left - shift, main.width);
  const movedSecond = bounds(second.left - shift, second.width);
  assert.equal(tabScrollDelta(strip, movedMain, movedSecond), 0);
  assert.equal(tabScrollDelta(strip, movedMain), -shift);
});
