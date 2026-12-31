import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { certificateScope, organizationChoices } from "../src/app/dashboard/training/certificate-filters";
import { certificateDrillText } from "../src/app/dashboard/training/certificates";
import { CertificateMatrix, certificateMatrix, type Drill } from "../src/app/dashboard/training/statistics";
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

const station = "虚构示范站";
const ledger = {
  asOf: "2026-11-01",
  summary: { total: 2, people: 1, valid: 2, due: 0, urgent: 0, expired: 0 },
};
const person = { label: `虚构学员 · ${sample.personId} · 全部证件`, criteria: { personId: sample.personId } };

test("持证人员明细标题已标本人，单人多证只补充站名、证件数和计算日", () => {
  const query = new URLSearchParams({ ...person.criteria, asOf: ledger.asOf });
  assert.deepEqual(certificateDrillText(station, person, query, ledger), {
    description: station,
    summary: "2 份证件 · 状态计算日 2026-11-01",
  });
  assert.equal(query.get("personId"), sample.personId);
});

test("持证人员明细保留叠加的独立筛选", () => {
  const query = new URLSearchParams({
    ...person.criteria,
    department,
    project,
    category,
    person: "虚构",
    status: "valid",
    reviewFrom: ledger.asOf,
  });
  assert.equal(
    certificateDrillText(station, person, query, ledger).description,
    "虚构示范站 · 部门「虚构部门甲」 / 项目部「虚构项目一」 · 证件类别「虚构甲证」 · 已筛选人员关键词 · 复审状态「有效」 · 复审日期 2026-11-01 至 不限",
  );
});

test("持证部门、类别、合计及矩阵明细即使筛到一人仍显示去重人数", () => {
  const groups: Drill[] = [
    { label: `「${department}」 · 全部证件`, criteria: { department } },
    { label: `「${category}」 · 全部证件`, criteria: { category } },
    { label: "合计 · 全部证件", criteria: {} },
    { label: `「${department}」 / 「${project}」 · 「${category}」`, criteria: { department, project, category } },
  ];
  for (const drill of groups) {
    const query = new URLSearchParams({ ...person.criteria, ...drill.criteria });
    const text = certificateDrillText(station, drill, query, ledger);
    assert.match(text.description, /已限定人员编号/);
    assert.equal(text.summary, "2 份证件 · 去重 1 人 · 状态计算日 2026-11-01");
  }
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
