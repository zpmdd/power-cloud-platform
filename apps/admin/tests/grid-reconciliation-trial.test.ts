import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import {
  assumeCurtailment,
  assumeDailyOverlap,
  assumeOverlap,
  planProgress,
  type TrialSource,
  trialForMonth,
} from "../src/app/dashboard/reports/grid-reconciliation-trial";
import { ReconciliationTrial } from "../src/app/dashboard/reports/grid-reconciliation-trial-panel";
import assert from "node:assert/strict";
import test from "node:test";

const snapshot = "a".repeat(64);

// 虚构闰月。前两日的限电量与故障损失交错，其余各日实报零。
function sample() {
  type Row = TrialSource["days"][number] & { ticketLoss: number | null };
  const days = Array.from(
    { length: 29 },
    (_, index): Row => ({
      date: `2032-02-${String(index + 1).padStart(2, "0")}`,
      generation: 0,
      supplied: 0,
      limited: false,
      curtailed: 0,
      fault: 0,
      unverified: false,
      ticketLoss: null,
    }),
  );
  Object.assign(days[0], { generation: 17, supplied: 12, limited: true, curtailed: 5, fault: 1, ticketLoss: 200 });
  Object.assign(days[1], { limited: true, curtailed: 1, fault: 7 });
  return { days, issues: [] as string[] };
}

function calculate(data: TrialSource) {
  const result = trialForMonth(data, snapshot);
  if ("error" in result) assert.fail(result.error);
  return result;
}

test("完成率显示舍入到 100% 仍按整数电量判断，缺报只展示进度", () => {
  assert.deepEqual(planProgress(99_999, 100_000, true), { rate: "99.999", delta: -1, reached: false });
  assert.deepEqual(planProgress(999_999_999, 1_000_000_000, true), { rate: "100.000", delta: -1, reached: false });
  assert.deepEqual(planProgress(2, 2, true), { rate: "100.000", delta: 0, reached: true });
  assert.deepEqual(planProgress(9, 8, false), { rate: "112.500", delta: 1, reached: null });
  assert.deepEqual(planProgress(0, 8, true), { rate: "0.000", delta: -8, reached: false });
  assert.equal(planProgress(2, 0, true), null);
  assert.equal(planProgress(2, null, true), null);
  assert.equal(planProgress(null, 8, false), null);
});

test("限电调整仅改分子或分母，保留原值及五位小数，不改动日报或计划", () => {
  const data = sample();
  Object.assign(data.days[0], { supplied: 4_597_225, curtailed: 7_927 });
  const trial = calculate(data);
  const before = structuredClone(trial);
  const plan = 5_250_000;
  assert.deepEqual(assumeCurtailment(trial, plan, "7928"), {
    value: 7928,
    unchanged: "87.56619",
    added: "87.71720",
    deducted: "87.69862",
  });
  assert.deepEqual(assumeCurtailment(trial, plan, "0"), {
    value: 0,
    unchanged: "87.56619",
    added: "87.56619",
    deducted: "87.56619",
  });
  assert.equal(assumeCurtailment(trial, plan, ""), null);
  assert.equal(assumeCurtailment(trial, 0, "0"), null);
  assert.equal(assumeCurtailment(trial, null, "0"), null);
  for (const v of ["-1", "7929", "2.5", "1e3", "NaN", " 1", "7,928", "9007199254740993"])
    assert.ok(assumeCurtailment(trial, plan, v)?.error);
  for (const v of ["500", "501"]) assert.equal(assumeCurtailment(trial, 500, v)?.deducted, null);
  assert.deepEqual(trial, before);
});

test("上网或限电任一项缺一天不调整，不因发电缺报屏蔽齐全的上网量", () => {
  for (const field of ["supplied", "curtailed", "generation"] as const) {
    const data = sample();
    data.days[3][field] = null;
    const result = assumeCurtailment(calculate(data), 20, "2");
    if (field === "generation") assert.equal(result?.added, "70.00000");
    else assert.equal(result, null);
  }
});

test("限电量分别除以上网加限电和发电加限电，百分点差由原始分数求得", () => {
  const data = sample();
  const result = calculate(data);
  assert.deepEqual(result.supplied, { count: 29, value: 12, denominator: 18, rate: "33.33333" });
  assert.deepEqual(result.generation, { count: 29, value: 17, denominator: 23, rate: "26.08696" });
  assert.equal(result.difference, "7.24638");
  Object.assign(data.days[0], { generation: 12, supplied: 17 });
  assert.equal(calculate(data).difference, "-7.24638");
});

test("同日逐一取小，工单及异日损失不叠加，假设值不改原记录", () => {
  const data = sample();
  const before = structuredClone(data);
  const { range } = calculate(data);
  assert.deepEqual(range, { sharedDays: 2, upper: 2, separate: 14, minimum: 12 });
  assert.equal(assumeOverlap(range, ""), null);
  for (const overlap of [0, 1, 2]) {
    assert.deepEqual(assumeOverlap(range, String(overlap)), { overlap, total: 14 - overlap });
  }
  for (const text of ["3", "-1", "2.5", "1e0", " ", "0x1", "1,000", "9007199254740993"]) {
    assert.ok(assumeOverlap(range, text)?.error);
    assert.equal(assumeOverlap(range, text)?.total, undefined);
  }
  assert.deepEqual(data, before);
  data.days[0].ticketLoss = null;
  data.days[1].ticketLoss = 9;
  assert.deepEqual(calculate(data).range, range);
  data.days[0].fault = 0;
  data.days[1].curtailed = 0;
  const disjoint = calculate(data).range;
  assert.deepEqual(disjoint, { sharedDays: 0, upper: 0, separate: 12, minimum: 12 });
  assert.ok(assumeOverlap(disjoint, "1")?.error);
});

test("虚构闰月按日试算，两项较小值逐日累加，明确填写零后按合计计算", () => {
  const data = sample();
  const trial = calculate(data);
  const entries = { "2032-02-01": "1" };
  const partial = assumeDailyOverlap(trial, entries);
  assert.ok(partial);
  assert.deepEqual(
    partial.rows.slice(0, 2).map((day) => [day.date, day.curtailed, day.fault, day.upper]),
    [
      ["2032-02-01", 5, 1, 1],
      ["2032-02-02", 1, 7, 1],
    ],
  );
  assert.equal(partial.rows.length, 29);
  assert.equal(partial.rows[28].upper, 0);
  assert.equal(partial.filled, 1);
  assert.equal(partial.total, null);
  const complete = assumeDailyOverlap(trial, { ...entries, "2032-02-02": "0" });
  assert.ok(complete && trial.range);
  assert.equal(complete.filled, 2);
  assert.equal(complete.sum, 1);
  assert.equal(complete.total, 13);
  assert.equal(complete.total, assumeOverlap(trial.range, "1")?.total);
});

test("不同批次按各自的日值计算上界，同月合计相同也不能沿用上一批假设", () => {
  const first = sample();
  const revised = sample();
  revised.days[0].fault = 0;
  revised.days[1].fault = 8;
  const a = trialForMonth(first, snapshot).range;
  const b = trialForMonth(revised, "b".repeat(64)).range;
  assert.ok(a && b);
  assert.equal(a.separate, b.separate);
  assert.equal(assumeOverlap(a, "2")?.total, 12);
  assert.ok(assumeOverlap(b, "2")?.error);
  assert.equal(assumeOverlap(b, "1")?.total, 13);
  assert.equal(calculate(first).range?.upper, 2);
});

test("逐列判断报齐情况，不把单日缺报补零，不用限电标记反推限电量", () => {
  const data = sample();
  data.days[28].supplied = null;
  const supplyMissing = calculate(data);
  assert.deepEqual(supplyMissing.supplied, { value: null, count: 28, denominator: null, rate: null });
  assert.equal(supplyMissing.generation.rate, "26.08696");
  assert.equal(supplyMissing.difference, null);
  assert.ok(supplyMissing.range);
  data.days[28].fault = null;
  assert.equal(calculate(data).range, null);
  data.days[28].curtailed = null;
  assert.equal(calculate(data).generation.rate, null);
  const html = renderToStaticMarkup(createElement(ReconciliationTrial, { data, unit: "kWh", snapshot }));
  assert.match(html, /28\/29 天/);
  assert.doesNotMatch(html, /<input|%|最大可能重合/);
});

test("零分母不算，实报零有效，半位进一和超大月合计仍以整数 kWh 计算", () => {
  const data = sample();
  data.days[0].supplied = 0;
  data.days[0].curtailed = 0;
  data.days[1].curtailed = 0;
  const zero = calculate(data);
  assert.equal(zero.supplied.rate, null);
  assert.equal(zero.generation.rate, "0.00000");
  assert.equal(zero.difference, null);
  data.days[0].curtailed = 1;
  assert.equal(calculate(data).supplied.rate, "100.00000");
  data.days[0].supplied = 19_999_999;
  assert.equal(calculate(data).supplied.rate, "0.00001");
  for (const day of data.days)
    Object.assign(day, {
      limited: true,
      curtailed: 1_000_000_000,
      fault: 1_000_000_000,
      supplied: 1_000_000_000,
      generation: 500_000_000,
    });
  const large = calculate(data);
  assert.equal(large.difference, "-16.66667");
  assert.ok(large.range);
  assert.equal(assumeOverlap(large.range, "28999999999")?.total, 29_000_000_001);
});

test("非同批、异常日期、限电标记冲突和无效读数都不可试算", () => {
  const data = sample();
  for (const version of [undefined, "x", "A".repeat(64)]) assert.ok(trialForMonth(data, version).error);
  for (const patch of [
    { supplied: -1 },
    { generation: Number.NaN },
    { fault: 0.1 },
    { curtailed: 1_000_000_001 },
    { limited: false },
    { date: "2032-02-02" },
    { date: "2032-03-01" },
    { unverified: true },
  ]) {
    const other = sample();
    Object.assign(other.days[0], patch);
    assert.ok(trialForMonth(other, snapshot).error);
  }
  assert.ok(trialForMonth({ ...data, issues: ["来源待核"] }, snapshot).error);
  assert.ok(trialForMonth({ ...data, days: data.days.slice(1) }, snapshot).error);
  const html = renderToStaticMarkup(createElement(ReconciliationTrial, { data, unit: "kWh" }));
  assert.match(html, /分次核对/);
  assert.doesNotMatch(html, /<input|%|假设月合计/);
});

test("面板默认收起，重合量初始为空，切换万千瓦时后仍要求按整数 kWh 输入", () => {
  const data = sample();
  for (const unit of ["kWh", "万 kWh"] as const) {
    const html = renderToStaticMarkup(createElement(ReconciliationTrial, { data, unit, snapshot }));
    assert.match(html, /<details[^>]*><summary[^>]*>口径试算/);
    assert.doesNotMatch(html, /<details[^>]* open|假设月合计/);
    assert.match(html, /<input[^>]*value=""/);
    for (const word of [
      "同日不等于同一事件",
      "工单损失不参与",
      "不作正式口径",
      "不计入实绩",
      "不保存、不导出",
      "按月输入 · 假设重合量（kWh）",
      "按日输入 · 查看逐日上限",
      "2032-02-01",
      "2032-02-02",
      "有效填写 0/2 天",
      unit === "kWh" ? "逐日上限合计 2 kWh" : "逐日上限合计 0.0002 万 kWh",
      "7.24638 个百分点",
    ])
      assert.ok(html.includes(word), word);
    assert.ok(html.includes(unit === "kWh" ? "月合计 12 kWh" : "月合计 0.0012 万 kWh"));
  }
});
