import { resizeOffset } from "../src/app/dashboard/_components/sidebar/sidebar-scroll";
import assert from "node:assert/strict";
import test from "node:test";

const view = { top: 107, bottom: 200 };
const last = { top: 385.5, bottom: 428 };

test("列表收短只补足被遮挡部分，兼容不同字号与折叠组头", () => {
  assert.equal(resizeOffset(341, view, undefined, last), 228);
  assert.equal(resizeOffset(347, { top: 105, bottom: 204 }, undefined, { top: 390, bottom: 432 }), 228);
  assert.equal(resizeOffset(341, view, undefined, { top: 168, bottom: 210.5 }), 11);
  assert.equal(resizeOffset(341, view, undefined, { top: 130, bottom: 172 }), 0);
});

test("保留可见焦点，能容纳两行时兼顾选中项", () => {
  assert.equal(resizeOffset(341, view, { top: 111, bottom: 153.5 }, last), 0);
  assert.equal(resizeOffset(341, view, { top: 255, bottom: 297.5 }, last), 98);
  assert.equal(resizeOffset(341, view, { top: 342, bottom: 384.5 }, last), 228);
  assert.equal(resizeOffset(341, view, { top: 255, bottom: 297.5 }), 98);
});

test("滚离、列表增高或未变时不拉回，过矮时保住行首", () => {
  assert.equal(resizeOffset(341, view, last, { top: 450, bottom: 492 }), 228);
  assert.equal(resizeOffset(341, view, { top: 10, bottom: 52 }, { top: 450, bottom: 492 }), 0);
  assert.equal(resizeOffset(341, view, undefined, { top: 410, bottom: 452 }), 0);
  assert.equal(resizeOffset(93, view, undefined, last), 0);
  assert.equal(resizeOffset(80, view, undefined, last), 0);
  assert.equal(resizeOffset(341, { top: 0, bottom: 28 }, undefined, { top: 80, bottom: 122 }), 80);
});

test("从图标栏展开只补足超出的部分，收起时也保住上沿", () => {
  const list = { top: 0, bottom: 520 };
  const icon = { top: 478, bottom: 516 };
  const text = { top: 527, bottom: 565 };
  assert.equal(resizeOffset(520, list, undefined, text, { selected: icon }), 45);
  assert.equal(
    resizeOffset(
      541,
      { top: 0, bottom: 541 },
      undefined,
      { top: 554, bottom: 596.5 },
      { selected: { top: 479.5, bottom: 522 } },
    ),
    56,
  );
  assert.equal(
    resizeOffset(520, list, undefined, { top: -21.5, bottom: 16.5 }, { selected: { top: 28, bottom: 66 } }),
    -22,
  );
  assert.equal(resizeOffset(520, list, undefined, text, { selected: { top: 517, bottom: 555 } }), 0);
  assert.equal(resizeOffset(520, list, { top: 3, bottom: 41 }, text, { selected: icon }), 0);
});

test("快捷键收展保住独立焦点和选中行，已滚离的焦点不拉回", () => {
  const list = { top: 0, bottom: 520 };
  const before = { selected: { top: 145, bottom: 183 }, focused: { top: 478, bottom: 516 } };
  const site = { top: 527, bottom: 565 };
  const report = { top: 156, bottom: 194 };
  assert.equal(resizeOffset(520, list, site, report, before), 45);
  assert.equal(resizeOffset(520, list, site, { top: 3, bottom: 41 }, before), 45);
  assert.equal(resizeOffset(520, list, site, report, { ...before, focused: { top: 500, bottom: 538 } }), 0);
  assert.equal(resizeOffset(520, list, { top: 250, bottom: 288 }, { top: -12, bottom: 26 }, before), -12);
  assert.equal(resizeOffset(520, list, { top: -10, bottom: 28 }, report, before), -10);
  assert.equal(
    resizeOffset(
      541,
      { top: 0, bottom: 541 },
      { top: 554, bottom: 596.5 },
      { top: 510.5, bottom: 553 },
      { focused: { top: 479.5, bottom: 522 }, selected: { top: 436, bottom: 478.5 } },
    ),
    56,
  );
});
