import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { RecordDetails } from "../src/app/dashboard/assessments/assessment-dialog";
import type { Assessment, Original } from "../src/app/dashboard/assessments/assessments";
import { GroupItem } from "../src/app/dashboard/assessments/group-detail";
import { assessmentGroups } from "../src/app/dashboard/assessments/group-rows";
import { AssessmentAmount } from "../src/app/dashboard/assessments/original-fields";
import assert from "node:assert/strict";
import test from "node:test";

function renderAmount(amount: string | null | undefined, conflicting = false) {
  return renderToStaticMarkup(createElement(AssessmentAmount, { amount, conflicting }));
}

function sample(original: Original) {
  const site = { id: "sample", name: "虚构站", capacityMW: 1 };
  const row: Assessment = {
    stationId: site.id,
    id: "sample-row",
    month: "2032-04",
    registeredAt: "2032-04-01",
    itemId: "sample-item",
    itemName: "虚构考核项",
    kind: "reward",
    status: "pending",
    version: 1,
    value: 2,
    unit: "次",
    amountFen: 123,
    hasSupplement: true,
    original,
  };
  const [group] = assessmentGroups(site, [row]);
  const item = renderToStaticMarkup(
    createElement(GroupItem, { row, original: group.original, allowItemName: true, view: () => undefined }),
  );
  const cells = Array.from(item.matchAll(/<td\b([^>]*)>([\s\S]*?)<\/td>/g), ([, attributes, content], index) => {
    if ([2, 4, 5, 6].includes(index)) {
      const classes = attributes.match(/\sclass="([^"]*)"/)?.[1].split(/\s+/);
      assert.ok(classes?.includes("text-right"), `第 ${index + 1} 列应右对齐`);
    }
    return content;
  });
  const record = { ...row, notice: "虚构", history: [], supplement: { original } };
  const detail = renderToStaticMarkup(
    createElement(RecordDetails, { record, originalView: true, allowItemName: true }),
  );
  return { group, cells, detail };
}

test("虚构原单分项和总额在汇总及两级详情均保留负号和尾零，考核值和台账独立", () => {
  const { group, cells, detail } = sample({
    unit: "分",
    value: "-4.0000",
    amountYuan: "-1.2000",
    totalYuan: "-0.0310",
  });
  const amounts = [renderAmount(group.reward?.amount), renderAmount(group.total, group.conflicting)];
  assert.match(amounts[0], />-1\.2000<\/strong>/);
  assert.match(amounts[1], />-0\.0310<\/strong>/);
  for (const amount of amounts) {
    assert.match(amount, /\btext-red-700\b/);
    assert.match(amount, /\bdark:text-red-300\b/);
  }
  assert.deepEqual(cells.slice(2, 7), ["-4.0000", "分", "未提供", ...amounts]);
  assert.ok(detail.includes(`原单金额（元）　${amounts[0]}`));
  assert.ok(detail.includes(`原单总额（元）　${amounts[1]}`));
  assert.match(detail, /原单考核值　-4\.0000/);
  assert.match(detail, /1\.23 元/);
});

test("虚构原单的正额和零值按原文显示", () => {
  for (const amount of ["+7.4000", "-0.0000", "0"]) assert.equal(renderAmount(amount), amount);
});

test("虚构原单仅有考核值时两项金额留空可读，核对提示仍单独显示", () => {
  const { group, cells, detail } = sample({ unit: "分", value: "3.1000" });
  const empty = '<span class="sr-only">未提供金额</span>';
  assert.equal(renderAmount(group.reward?.amount), empty);
  assert.equal(renderAmount(group.total), empty);
  assert.deepEqual(cells.slice(2, 7), ["3.1000", "分", "未提供", empty, empty]);
  assert.ok(detail.includes(`原单金额（元）　${empty}`) && detail.includes(`原单总额（元）　${empty}`));
  assert.equal(renderAmount(null, true), "原单总额不一致，请逐笔核对");
});
