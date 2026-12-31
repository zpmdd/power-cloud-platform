import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { CertificateVersions } from "../src/app/dashboard/training/certificate-history";
import assert from "node:assert/strict";
import test from "node:test";

const entry = {
  stationId: "demo",
  certificateId: "demo-cert",
  version: 2,
  action: "update",
  role: "operator",
  at: "2026-05-12T10:15:00+08:00",
  reason: "",
  fields: {
    person: "虚构学员",
    personId: "DEMO-01",
    department: "虚构部门",
    project: "虚构项目部",
    category: "虚构识图证",
    number: "DEMO-CERTIFICATE-00000000001234",
    reviewDate: "2027-06-30",
  },
} as const;

test("虚构证件逐版保留人员、证号与复审日，首次留存不补录角色", () => {
  const original = {
    ...entry,
    version: 1,
    action: "baseline",
    role: null,
    at: "2026-03-01T08:00:00+08:00",
    fields: { ...entry.fields, reviewDate: "2026-06-30" },
  } as const;
  const html = renderToStaticMarkup(createElement(CertificateVersions, { rows: [entry, original] }));
  const text = html.replace(/<[^>]+>/g, " ");
  assert.match(text, /V2 修改.*2026-05-12 10:15:00.*运行员.*2027-06-30.*V1 原有记录（首次留存）.*2026-06-30/);
  for (const value of Object.values(entry.fields)) assert.ok(text.includes(value));
  assert.equal(text.match(/运行员/g)?.length, 1);
  assert.doesNotMatch(text, /·|查看历史/);
});

test("虚构作废记录保留原因和对应证件的历史入口", () => {
  const record = { ...entry, action: "void", reason: "虚构重复登记" } as const;
  const html = renderToStaticMarkup(
    createElement(CertificateVersions, { rows: [record], showRecord: () => undefined }),
  );
  assert.match(
    html,
    /本站作废记录.*已作废.*aria-label="查看历史 · 虚构学员（DEMO-01） · 虚构识图证 · DEMO-CERTIFICATE-00000000001234"/,
  );
  assert.match(html, /作废原因.*虚构重复登记/);
});
