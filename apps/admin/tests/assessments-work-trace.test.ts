import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import type { Assessment, Detail } from "../src/app/dashboard/assessments/assessments";
import { assessmentGroups } from "../src/app/dashboard/assessments/group-rows";
import {
  matchesTrace,
  type RecordTrace,
  withdrawalBlock,
  withdrawalRecorded,
  withdrawalRequest,
} from "../src/app/dashboard/assessments/record-trace";
import { TraceDetails } from "../src/app/dashboard/assessments/trace-dialog";
import assert from "node:assert/strict";
import test from "node:test";

const site = { id: "sample", name: "虚构电站", capacityMW: 1 };
const row: Assessment = {
  stationId: site.id,
  id: "sample-b",
  month: "2032-04",
  version: 1,
  registeredAt: "2032-04-03T10:00:00+08:00",
  status: "pending",
  kind: "reward",
  itemId: "example",
  itemName: "虚构考核项",
  amountFen: 245,
  value: 2,
  unit: "次",
};
const registration: Detail["history"][number] = {
  action: "register",
  version: 1,
  role: "operator",
  note: "虚构初登说明",
  at: row.registeredAt,
};
const trace: RecordTrace = {
  stationId: site.id,
  recordId: row.id,
  month: row.month,
  record: { ...row, history: [registration], notice: "虚构台账" },
  source: "manual",
  initial: { ...row, hasSupplement: false },
  registration,
  active: true,
  withdrawal: null,
  supportsWithdrawal: true,
  withdrawalCandidate: true,
  withdrawalBlockReason: null,
};
const reason = "虚构单笔误录说明";

test("虚构同名考核项按选中笔核对原月和版次，仅携带本笔确认依据", () => {
  const [group] = assessmentGroups(site, [{ ...row, id: "sample-a" }, row]);
  const selected = group.items.find((item) => item.id === row.id);
  assert.ok(selected);
  assert.equal(withdrawalBlock(trace, selected, "operator", true), undefined);
  assert.deepEqual(withdrawalRequest(trace, reason, true), {
    stationId: site.id,
    month: row.month,
    recordId: selected.id,
    version: 1,
    reason,
    confirmed: true,
  });
  const html = renderToStaticMarkup(createElement(TraceDetails, { trace, allowItemName: true, lookup: true }));
  for (const text of ["人工初登", row.month, selected.id, row.itemName, "2.45 元", registration.note])
    assert.ok(html.includes(text));
  assert.equal(html.split("2.45 元").length - 1, 1);
  assert.doesNotMatch(html, /撤回后/);
});

test("虚构原号查询合并同版台账读数，保留月份、附图入口和登记说明", () => {
  const attachment = {
    name: "虚构附图.png",
    dataUrl:
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGOQLNkLAAH0AUtDk1unAAAAAElFTkSuQmCC",
  };
  const withImage: RecordTrace = {
    ...trace,
    initial: { ...row, hasSupplement: true },
    record: { ...trace.record, supplement: { attachment, remark: "虚构补充备注" } },
    withdrawalCandidate: false,
    withdrawalBlockReason: "已有补充材料",
  };
  const html = renderToStaticMarkup(
    createElement(TraceDetails, { trace: withImage, allowItemName: true, lookup: true }),
  );
  const text = html.replace(/<[^>]+>/g, " ");
  assert.ok(html.includes(`>${row.month}</span>`));
  for (const label of [
    row.id,
    "人工初登原值 V1",
    "有效记录",
    row.itemName,
    "2 次",
    "2.45 元",
    registration.note,
    "虚构补充备注",
  ])
    assert.equal(text.split(label).length - 1, 1, label);
  assert.ok(html.includes(`aria-label="预览 ${row.itemName} · ${attachment.name}"`));
  assert.doesNotMatch(html, /撤回后/);
});

test("虚构单笔核对只列一组初登读数，奖励合计的减少额和单位另列", () => {
  const eligible = withdrawalBlock(trace, row, "operator", true) === undefined;
  const html = renderToStaticMarkup(createElement(TraceDetails, { trace, allowItemName: true, eligible }));
  assert.ok(html.includes(`记录号　${row.id}</span>`));
  assert.match(html, />人工初登原值 V1<\/span>.*>有效记录<\/span>/);
  for (const text of [row.itemName, "2 次", registration.note]) assert.equal(html.split(text).length - 1, 1);
  assert.match(html, /奖励金额<\/dt><dd[^>]*>2\.45 元<\/dd>/);
  assert.match(html, /奖励合计减少 <strong class="[^"]*whitespace-nowrap[^"]*">2\.45 元<\/strong>/);
  assert.ok(html.includes("明细、年度汇总和导出均不再计入。保留原号，不自动重录。"));
});

test("虚构原号保留初登及退出事件，撤回前阶段与有效范围分开呈现", () => {
  const at = "2032-04-04T09:00:00+08:00";
  const saved: RecordTrace = {
    ...trace,
    active: false,
    withdrawalCandidate: false,
    withdrawalBlockReason: "该笔已撤回，仅可按原号查阅",
    withdrawal: { role: "operator", reason, at, version: 2 },
    record: {
      ...trace.record,
      version: 2,
      history: [registration, { action: "withdraw", version: 2, at, role: "operator", note: reason }],
    },
  };
  assert.ok(withdrawalRecorded(trace, saved, withdrawalRequest(trace, reason, true)));
  const html = renderToStaticMarkup(createElement(TraceDetails, { trace: saved, allowItemName: true, lookup: true }));
  assert.equal(html.split("2.45 元").length - 1, 2);
  for (const text of [
    "已撤回",
    "不计入有效汇总",
    "撤回前阶段",
    "初登原值 V1",
    "退出版本 V2",
    registration.note,
    reason,
  ])
    assert.ok(html.includes(text));
});

test("虚构旧笔按原号查阅，来源未知时保留初登事实和服务说明", () => {
  const old: RecordTrace = {
    ...trace,
    source: "unknown",
    initial: null,
    withdrawalCandidate: false,
    withdrawalBlockReason: "缺少可核的人工初登依据",
  };
  assert.ok(matchesTrace(old, site.id, row.id));
  assert.equal(withdrawalBlock(old, row, "operator", true), old.withdrawalBlockReason);
  const html = renderToStaticMarkup(createElement(TraceDetails, { trace: old, allowItemName: true, lookup: true }));
  assert.ok(html.includes("来源未核明") && html.includes(registration.note));
});
