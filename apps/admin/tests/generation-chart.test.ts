import { selectedDay } from "../src/app/dashboard/energy/_components/generation-chart";
import assert from "node:assert/strict";
import test from "node:test";

const first = { date: "2028-02-01", kwh: 21, version: 1 };
const last = { date: "2028-02-29", kwh: 29, version: 1 };
const zero = { date: "2028-02-03", kwh: 0, version: 1 };

test("虚构月报刷新按日期选取新记录，已选日缺报回到最后一条，空月没有操作对象", () => {
  const revised = { ...first, kwh: 0, version: 2 };
  const selection = { date: first.date };
  assert.equal(selectedDay([first, last], {}), last);
  assert.equal(selectedDay([revised, last], selection), revised);
  assert.equal(selectedDay([zero, last], selection), last);
  assert.equal(selectedDay([], selection), undefined);
});

test("补录中间日期的零值后选中该日，计划变化或同时新增多日不猜测操作日", () => {
  const selection = { date: last.date, missingDates: [first.date, zero.date], planVersion: 1 };
  assert.equal(selectedDay([zero, last], selection, 1), zero);
  assert.equal(selectedDay([first, zero, last], selection, 1), last);
  assert.equal(selectedDay([zero, last], selection, 2), last);
  assert.equal(selectedDay([zero, last], { date: last.date }), last);
});
