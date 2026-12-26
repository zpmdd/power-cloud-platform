import { selectedDay } from "../src/app/dashboard/energy/_components/generation-chart";
import assert from "node:assert/strict";
import test from "node:test";

const first = { date: "2028-02-01", kwh: 21, version: 1 };
const last = { date: "2028-02-29", kwh: 29, version: 1 };
const zero = { date: "2028-02-03", kwh: 0, version: 1 };

test("虚构月报刷新按日期选取新记录，已选日缺报回到最后一条，空月没有操作对象", () => {
  const revised = { ...first, kwh: 0, version: 2 };
  assert.equal(selectedDay([first, last]), last);
  assert.equal(selectedDay([revised, last], first.date), revised);
  assert.equal(selectedDay([zero, last], first.date), last);
  assert.equal(selectedDay([], first.date), undefined);
});

test("虚构月报同时新增多日，按本次成功补录日期选中零值，普通刷新仍保留原选日", () => {
  const days = [first, zero, last];
  assert.equal(selectedDay(days, zero.date), zero);
  assert.equal(selectedDay(days, first.date), first);
  assert.equal(selectedDay(days, last.date), last);
  assert.equal(selectedDay(days, "2028-02-30"), last);
});
