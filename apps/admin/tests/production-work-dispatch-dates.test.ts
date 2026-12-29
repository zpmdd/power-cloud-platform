import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { ScheduleFields, workDispatchDates } from "../src/app/dashboard/production/schedule-fields";
import assert from "node:assert/strict";
import test from "node:test";

test("本站下达未选计划时起止日留空，选计划后默认整月，换计划保留手填日期", () => {
  const month = "2032-02";
  const blank = workDispatchDates(month, "");
  const html = renderToStaticMarkup(
    createElement(ScheduleFields, {
      work: true,
      awaitingPlan: true,
      value: blank,
      change: () => undefined,
      disabled: false,
    }),
  );
  assert.equal(html.match(/<input[^>]*type="date"[^>]*required[^>]*value=""/g)?.length, 2);
  assert.match(html, /计划开始时间（必填）.*计划结束时间（必填）/);
  assert.doesNotMatch(html, /请选择计划|按日选择|role="alert"|aria-describedby/);

  assert.deepEqual(workDispatchDates(month, "虚构计划甲"), { startDate: "2032-02-01", endDate: "2032-02-29" });
  const edited = { startDate: "2032-02-21", endDate: "2032-03-02" };
  assert.deepEqual(workDispatchDates(month, "虚构计划乙", edited), edited);
  assert.deepEqual(workDispatchDates(month, "", edited), blank);
});
