import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { CertificateVoidButton } from "../src/app/dashboard/training/certificates";
import { useVisibleSelection } from "../src/app/dashboard/training/shared";
import assert from "node:assert/strict";
import test from "node:test";

const sample = {
  id: "fixture-a",
  version: 2,
  updatedAt: "2026-01-01",
  person: "虚构样例",
  personId: "虚构代号",
  department: "虚构部门",
  project: "虚构项目",
  category: "虚构类别",
  number: "虚构甲证",
  reviewDate: "2026-06-01",
  daysToReview: 60,
  status: "valid" as const,
  urgent: false,
};
const review = () => undefined;

function UnselectedLedger() {
  const selection = useVisibleSelection([sample]);
  return createElement(
    "div",
    null,
    selection.header,
    createElement(CertificateVoidButton, { selected: selection.single, review }),
  );
}

test("虚构台账保留本页选择框，初始未选时作废选中项不可用", () => {
  const html = renderToStaticMarkup(createElement(UnselectedLedger));
  assert.match(html, /选择本页全部记录/);
  assert.match(html, /<button[^>]*disabled=""[^>]*>.*作废选中项/);
});

test("虚构台账工具栏对应唯一选中证件，另一行作废入口对应本行版本", () => {
  const other = { ...sample, id: "fixture-b", number: "虚构乙证", version: 3 };
  const toolbar = renderToStaticMarkup(createElement(CertificateVoidButton, { selected: sample, review }));
  const row = renderToStaticMarkup(createElement(CertificateVoidButton, { row: other, review }));
  assert.match(toolbar, /填写作废原因 · V2".*作废选中项/);
  assert.match(row, /填写作废原因 · V3".*>作废<\/button>/);
  for (const html of [toolbar, row]) {
    assert.match(html, /aria-haspopup="dialog"/);
    assert.doesNotMatch(html, /disabled=|虚构代号|虚构甲证|虚构乙证/);
  }
});

test("虚构证件作废核对保留行更多与表头各自的入口和证件", () => {
  const other = { ...sample, id: "fixture-b", number: "虚构乙证", version: 3 };
  const more = { name: "虚构乙证更多" } as HTMLButtonElement;
  const toolbar = { name: "虚构表头作废选中项" } as HTMLButtonElement;
  const targets: unknown[] = [];
  const remember = (target: unknown) => targets.push(target);
  CertificateVoidButton({ row: other, review: remember }).props.choose(more);
  CertificateVoidButton({ selected: sample, review: remember }).props.choose(toolbar);
  assert.deepEqual(targets, [
    { item: other, trigger: more },
    { item: sample, trigger: toolbar },
  ]);
});
