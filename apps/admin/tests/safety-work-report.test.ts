import { reportQuery, reportWeek, weeksInYear } from "../src/app/dashboard/safety/_components/safety";
import assert from "node:assert/strict";
import test from "node:test";

test("安全周报按周所属年份列出完整周序，跨月周不重复", () => {
  const weeks = weeksInYear("2026");
  assert.equal(weeks.length, 53);
  assert.deepEqual(weeks[0], { value: "2026-W01", start: "2025-12-29", end: "2026-01-04" });
  assert.deepEqual(weeks.at(-1), { value: "2026-W53", start: "2026-12-28", end: "2027-01-03" });
  assert.deepEqual(
    weeks.map((week) => week.value),
    Array.from({ length: 53 }, (_, index) => `2026-W${String(index + 1).padStart(2, "0")}`),
  );
  assert.deepEqual(weeks[48], { value: "2026-W49", start: "2026-11-30", end: "2026-12-06" });
});

test("同月切回周报保留已选周，月报按月查询，切月后按相交周定位", () => {
  const month = "2026-12";
  assert.equal(reportWeek(month), "2026-W50");
  const week = reportWeek(month, "2026-W53");
  assert.equal(reportQuery(month, "", "虚构项目"), new URLSearchParams({ month, project: "虚构项目" }).toString());
  assert.equal(reportQuery(month, reportWeek(month, week), ""), "week=2026-W53");
  assert.equal(reportWeek("2027-01", week), "2026-W53");
  assert.equal(reportWeek("2027-02", week), "2027-W05");
});
