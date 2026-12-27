import { dailyListRange } from "../src/app/dashboard/daily/daily-work";
import { matches, queryFor, rangeError } from "../src/app/dashboard/metering/daily-range";
import { availableDays, type Reading } from "../src/app/dashboard/metering/metering";
import assert from "node:assert/strict";
import test from "node:test";

test("虚构站两端留空时按所选月末回看，查询和填报共用区间", () => {
  const input = { startDate: "", endDate: "", limit: "all" } as const;
  const { automatic, filters } = dailyListRange("2028-02", input);
  assert.equal(automatic, true);
  assert.equal(rangeError(filters), null);
  assert.equal(queryFor(filters), "startDate=2027-03-01&endDate=2028-02-29");
  const day: Reading = {
    date: "2028-02-29",
    generationKwh: null,
    generationVersion: null,
    version: 1,
    exportKwh: 0,
    importKwh: null,
    auxiliaryKwh: null,
    curtailedKwh: null,
    faultLossKwh: null,
    limited: false,
  };
  const report = { stationId: "sample", startDate: filters.startDate, endDate: filters.endDate, days: [day] };
  assert.ok(matches(report, "sample", filters));
  const dates = availableDays(filters, report.days);
  assert.equal(dates.length, 365);
  assert.equal(dates.at(-1), "2028-02-28");
  assert.equal(input.startDate, "");
  assert.equal(input.endDate, "");
});

test("虚构站切到所选整月或明确一天时保留限电条件", () => {
  const input = { startDate: "", endDate: "", limit: "false" } as const;
  const { filters, monthDates } = dailyListRange("2031-04", input);
  assert.equal(queryFor(filters), "startDate=2030-04-30&endDate=2031-04-30&curtailed=false");
  const month = dailyListRange("2031-04", { ...input, ...monthDates });
  assert.equal(month.automatic, false);
  assert.equal(queryFor(month.filters), "startDate=2031-04-01&endDate=2031-04-30&curtailed=false");
  const day = dailyListRange("2031-04", { ...month.filters, endDate: month.filters.startDate });
  assert.equal(rangeError(day.filters), null);
  assert.equal(queryFor(day.filters), "startDate=2031-04-01&endDate=2031-04-01&curtailed=false");
});
