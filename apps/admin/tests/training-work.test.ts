import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { createPreviewViewportRef, previewSize } from "../src/app/dashboard/training/image-preview";
import {
  CertificateGroups,
  CertificateMatrix,
  certificateColumns,
  certificateMatrix,
  Statistics,
} from "../src/app/dashboard/training/statistics";
import assert from "node:assert/strict";
import test from "node:test";

test("虚构横竖图在弹窗视口挂载后得到裁剪尺寸，关闭时解除监听", (t) => {
  const sizes: { width: number; height: number }[] = [];
  const attach = createPreviewViewportRef((size) => sizes.push(size));
  const viewport = {} as HTMLDivElement;
  const disconnect = t.mock.fn();
  const original = globalThis.ResizeObserver;
  t.after(() => {
    if (original) globalThis.ResizeObserver = original;
    else Reflect.deleteProperty(globalThis, "ResizeObserver");
  });
  globalThis.ResizeObserver = class {
    constructor(private readonly notify: ResizeObserverCallback) {}
    observe(target: Element) {
      const entry = { target, contentRect: { width: 981, height: 921 } } as ResizeObserverEntry;
      assert.equal(target, viewport);
      this.notify([entry], this);
    }
    disconnect = disconnect;
    unobserve = disconnect;
  };

  const detach = attach(viewport);
  assert.deepEqual(sizes, [{ width: 981, height: 921 }]);
  function pixels(width: number, height: number) {
    const { frame } = previewSize({ width, height }, sizes[0], 0, 1);
    return [Math.round(frame.width), Math.round(frame.height)];
  }
  assert.deepEqual(pixels(720, 480), [981, 654]);
  assert.deepEqual(pixels(480, 720), [614, 921]);
  detach?.();
  assert.equal(disconnect.mock.callCount(), 1);
});

test("虚构横竖图按视口等比适配，旋转后按新方向缩放", () => {
  const viewport = { width: 800, height: 600 };
  const portrait = { width: 600, height: 1200 };
  const landscape = { width: 1200, height: 600 };
  assert.deepEqual(previewSize(landscape, viewport, 0, 1).frame, { width: 800, height: 400 });
  assert.deepEqual(previewSize(portrait, viewport, 0, 1).frame, { width: 300, height: 600 });
  assert.deepEqual(previewSize(portrait, viewport, -1, 1.5), {
    frame: { width: 1200, height: 600 },
    image: { width: 600, height: 1200 },
  });
  assert.deepEqual(previewSize(landscape, viewport, 1, 0.5).frame, { width: 150, height: 300 });
});

const sample = { department: "虚构部门甲", project: "虚构项目甲", category: "虚构甲证", personId: "DEMO-01" };

test("持证复审图随表格分组按份计数，去重人数与七天内复审仅在表中单列", () => {
  const counts = { total: 3, people: 1, valid: 1, due: 2, urgent: 1, expired: 0 };
  const ledger = {
    summary: counts,
    byCategory: [{ ...counts, category: sample.category }],
    byDepartment: [{ ...counts, department: sample.department }],
    byPerson: [{ ...counts, ...sample, person: "虚构人员" }],
  };
  for (const [group, label] of [
    ["byCategory", "「虚构甲证」"],
    ["byDepartment", "「虚构部门甲」"],
    ["byPerson", "虚构人员 · DEMO-01"],
  ] as const) {
    const tabs = renderToStaticMarkup(createElement(CertificateGroups, { group, setGroup: () => undefined }));
    assert.equal(tabs.match(/aria-pressed="true"/g)?.length, 1);
    const html = renderToStaticMarkup(createElement(Statistics, { ledger, group, open: () => undefined }));
    assert.ok(html.includes(`aria-label="${label}，有效 1 份，即将到期 2 份，已过期 0 份"`));
    assert.ok(html.includes(`${label} · 全部证件 3 证，查看明细`));
    assert.ok(html.includes(`${label} · 7 天内复审 1 证，查看明细`));
    assert.match(html, /去重人数<\/th>/);
  }
});

test("持证统计按常用顺序显示空表，其他名称保留单独列", () => {
  const categories = certificateColumns(["调度证", "虚构甲证"]);
  assert.deepEqual(categories, [
    "高压证",
    "低压证",
    "登高证",
    "调度证",
    "电缆试验证",
    "电气试验证",
    "继电保护证",
    "虚构甲证",
  ]);
  const html = renderToStaticMarkup(createElement(CertificateMatrix, { items: [], categories, open: () => undefined }));
  assert.ok(html.includes("暂无数据") && html.includes("调度证") && html.includes("虚构甲证"));
});

test("同一人两类证件分别计数，按部门和项目部区分同名项目", () => {
  const rows = certificateMatrix([
    sample,
    { ...sample, category: "虚构乙证" },
    { ...sample, department: "虚构部门乙", personId: "DEMO-02" },
    { ...sample, project: "虚构项目乙", personId: "DEMO-03" },
  ]);
  assert.deepEqual(
    rows.map(({ total }) => total),
    [2, 1, 1],
  );
  assert.deepEqual(
    [...rows[0].counts],
    [
      ["虚构甲证", 1],
      ["虚构乙证", 1],
    ],
  );
});

test("筛选后的虚构类别与合计均给出带部门和项目部的明细入口", () => {
  const html = renderToStaticMarkup(
    createElement(CertificateMatrix, {
      items: [sample],
      categories: [sample.category],
      open: () => undefined,
    }),
  );
  assert.match(html, /「虚构部门甲」 \/ 「虚构项目甲」 · 「虚构甲证」 1 证，查看明细/);
  assert.match(html, /「虚构部门甲」 \/ 「虚构项目甲」 · 合计 1 证，查看明细/);
});
