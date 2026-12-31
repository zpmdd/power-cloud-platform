import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { DailyValues } from "../src/app/dashboard/metering/daily-details";
import { TimeCells, TimeHeaders, timeLabels, timeValues } from "../src/app/dashboard/metering/daily-times";
import { csvText, type Reading } from "../src/app/dashboard/metering/metering";
import assert from "node:assert/strict";
import { test } from "node:test";

test("虚构日报的列表、小窗和筛选导出按来源显示所属日之外的实报与修订时间", () => {
  const day: Reading = {
    date: "2028-02-29",
    generationVersion: 1,
    generationKwh: 12,
    version: 2,
    exportKwh: 0,
    importKwh: null,
    auxiliaryKwh: null,
    limited: false,
    curtailedKwh: null,
    faultLossKwh: null,
  };
  const times = {
    generationFirstAt: "2028-03-01 00:30:00",
    generationRevisedAt: null,
    independentFirstAt: "2028-03-01 08:00:00",
    independentRevisedAt: "2028-03-01 10:00:00",
  };
  const stationName = "虚构示例站";
  const headers = renderToStaticMarkup(createElement(TimeHeaders));
  const cells = renderToStaticMarkup(createElement(TimeCells, { times }));
  const detail = renderToStaticMarkup(createElement(DailyValues, { day, stationName, times, unit: "kWh" })).replace(
    /<[^>]+>/g,
    "",
  );
  assert.ok(headers.includes("首次填报（东八区）") && headers.includes("最近修订（东八区）"));
  assert.ok(cells.includes(`发电　${times.generationFirstAt}`));
  assert.ok(cells.includes(`独立电量　${times.independentRevisedAt}`));
  assert.ok(detail.includes(`填报日期${day.date}`));
  assert.ok(detail.includes("记录时间（东八区）首次填报最近修订"));
  assert.ok(detail.includes(`发电日报${times.generationFirstAt}—`));
  assert.ok(detail.includes(`独立电量日报${times.independentFirstAt}${times.independentRevisedAt}`));
  const undated = renderToStaticMarkup(createElement(DailyValues, { day, stationName, unit: "kWh" }));
  assert.ok(undated.replace(/<[^>]+>/g, "").includes("发电日报——独立电量日报——"));
  const csv = csvText(stationName, ["所属日", ...Object.values(timeLabels)], [[day.date, ...timeValues(times)]]);
  assert.equal(
    csv.split("\r\n")[1],
    '"虚构示例站","2028-02-29","2028-03-01 00:30:00","","2028-03-01 08:00:00","2028-03-01 10:00:00"',
  );
});
