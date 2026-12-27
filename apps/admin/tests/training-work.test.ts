import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { previewSize } from "../src/app/dashboard/training/image-preview";
import { CertificateMatrix, certificateMatrix } from "../src/app/dashboard/training/statistics";
import assert from "node:assert/strict";
import test from "node:test";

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
