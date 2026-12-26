import { shrinkOffset } from "../src/app/dashboard/_components/sidebar/sidebar-scroll";
import assert from "node:assert/strict";
import test from "node:test";

const view = { top: 107, bottom: 200 };
const last = { top: 385.5, bottom: 428 };

test("列表收短只补足被遮挡部分，兼容不同字号与折叠组头", () => {
  assert.equal(shrinkOffset(341, view, undefined, last), 228);
  assert.equal(shrinkOffset(347, { top: 105, bottom: 204 }, undefined, { top: 390, bottom: 432 }), 228);
  assert.equal(shrinkOffset(341, view, undefined, { top: 168, bottom: 210.5 }), 11);
  assert.equal(shrinkOffset(341, view, undefined, { top: 130, bottom: 172 }), 0);
});

test("保留可见焦点，能容纳两行时兼顾选中项", () => {
  assert.equal(shrinkOffset(341, view, { top: 111, bottom: 153.5 }, last), 0);
  assert.equal(shrinkOffset(341, view, { top: 255, bottom: 297.5 }, last), 98);
  assert.equal(shrinkOffset(341, view, { top: 342, bottom: 384.5 }, last), 228);
  assert.equal(shrinkOffset(341, view, { top: 255, bottom: 297.5 }), 98);
});

test("滚离、列表增高或未变时不拉回，过矮时保住行首", () => {
  assert.equal(shrinkOffset(341, view, last, { top: 450, bottom: 492 }), 228);
  assert.equal(shrinkOffset(341, view, { top: 10, bottom: 52 }, { top: 450, bottom: 492 }), 0);
  assert.equal(shrinkOffset(341, view, undefined, { top: 410, bottom: 452 }), 0);
  assert.equal(shrinkOffset(93, view, undefined, last), 0);
  assert.equal(shrinkOffset(80, view, undefined, last), 0);
  assert.equal(shrinkOffset(341, { top: 0, bottom: 28 }, undefined, { top: 80, bottom: 122 }), 80);
});
