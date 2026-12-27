import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { certificateScope, organizationChoices } from "../src/app/dashboard/training/certificate-filters";
import { CertificateMatrix, certificateMatrix } from "../src/app/dashboard/training/statistics";
import assert from "node:assert/strict";
import test from "node:test";

const department = "虚构部门甲";
const other = "虚构部门乙";
const project = "虚构项目一";
const second = "虚构项目二";
const category = "虚构甲证";
const sample = { department, project, category, personId: "DEMO-01" };

test("组织单框只提供在册记录中的部门项目组合，并可选整部门或跨部门项目", () => {
  const options = organizationChoices({ department: [department, other], project: [project, second] }, [
    sample,
    sample,
    { department: other, project },
    { department: other, project: second },
  ]);
  assert.deepEqual(
    options.map(({ department, project }) => [department, project]),
    [
      [department, ""],
      [department, project],
      [other, ""],
      [other, project],
      [other, second],
      ["", project],
      ["", second],
    ],
  );
  assert.equal(new Set(options.map((option) => option.key)).size, options.length);
});

test("明细显示生效范围，人员条件只提示已限定", () => {
  const query = new URLSearchParams({
    department,
    project,
    category,
    personId: sample.personId,
    status: "due",
    reviewFrom: "2026-11-01",
    reviewTo: "2026-11-30",
  });
  assert.equal(
    certificateScope(query),
    "部门「虚构部门甲」 / 项目部「虚构项目一」 · 证件类别「虚构甲证」 · 已限定人员编号 · 复审状态「即将到期」 · 复审日期 2026-11-01 至 2026-11-30",
  );
});

test("同名项目分别合计，虚构持证人多证时人数去重、证件按份统计", () => {
  const items = [sample, { ...sample, category: "虚构乙证" }, { ...sample, department: other, personId: "DEMO-02" }];
  const rows = certificateMatrix(items);
  assert.deepEqual(
    rows.map(({ people, total }) => [people, total]),
    [
      [1, 2],
      [1, 1],
    ],
  );
  const counts = (total: number, people: number) => ({ total, people, valid: total, due: 0, expired: 0, urgent: 0 });
  const html = renderToStaticMarkup(
    createElement(CertificateMatrix, {
      items,
      categories: [category, "虚构乙证"],
      ledger: {
        summary: counts(3, 2),
        byCategory: [
          { category, ...counts(2, 2) },
          { category: "虚构乙证", ...counts(1, 1) },
        ],
      },
      open: () => undefined,
    }),
  );
  assert.match(html, /1 人 · <button[^>]*「虚构部门甲」 \/ 「虚构项目一」 · 合计 2 证，查看明细/);
  assert.match(html, /当前筛选 · 「虚构甲证」 2 证，查看明细/);
  assert.match(html, /2 人 · <button[^>]*当前筛选 · 合计 3 证，查看明细/);
});
