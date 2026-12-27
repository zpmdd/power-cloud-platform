import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { Timeline } from "../src/app/dashboard/defects/defect-detail";
import { HistoricalResultFields } from "../src/app/dashboard/defects/historical-result";
import { periodCells, periodCounts, periodCsv } from "../src/app/dashboard/defects/statistics-period";
import { StatisticsTables } from "../src/app/dashboard/defects/statistics-work";
import assert from "node:assert/strict";
import test from "node:test";

const recordedAt = "2026-04-03T10:00:00+08:00";

test("虚构资料按进展版本回看，分别展示明确结果和未登记项", () => {
  const value = { qualified: true, completedLate: null, sourceNote: "虚构记录甲第七条" };
  const form = renderToStaticMarkup(
    createElement(HistoricalResultFields, { value, onChange: () => undefined, disabled: false }),
  );
  assert.match(form, /合格结果[\s\S]+是否逾期完成[\s\S]+虚构记录甲第七条/);
  const history = renderToStaticMarkup(
    createElement(Timeline, {
      defectId: "demo",
      history: [
        {
          version: 2,
          status: "reported",
          action: "progress",
          at: recordedAt,
          role: "operator",
          note: "虚构进展",
          historicalResult: value,
        },
      ],
    }),
  );
  assert.match(history, /V2[\s\S]+合格结果 合格 · 是否逾期完成 未登记[\s\S]+虚构记录甲第七条[\s\S]+无现场或审批效力/);
});

test("虚构站截止日已完成三单，两单已记合格结果，一单已记逾期结果，横表按实际分母导出", () => {
  const site = { id: "demo", name: "虚构示范站", capacityMW: 50, approvedMW: 48, owner: "虚构业主" };
  const dates = { startDate: "2026-04-01", endDate: "2026-04-05" };
  const completed = {
    reportedAt: "2026-04-02T09:00:00+08:00",
    status: "archived" as const,
    archivedAt: "2026-04-05T15:59:59Z",
    version: 4,
  };
  const historicalResult = { version: 2, recordedAt, qualified: true, completedLate: false };
  const counts = periodCounts(
    [
      { ...completed, historicalResult },
      { ...completed, historicalResult: { ...historicalResult, qualified: false, completedLate: null } },
      completed,
      {
        ...completed,
        archivedAt: "2026-04-05T16:00:00Z",
        historicalResult: { ...historicalResult, completedLate: true },
      },
    ],
    dates,
  );
  assert.deepEqual(periodCells(counts), [4, 0, 1, 1, "50.00", "75.00"]);
  const html = renderToStaticMarkup(
    createElement(StatisticsTables, {
      site,
      counts,
      stats: {
        stationId: site.id,
        total: 4,
        open: 0,
        byStatus: { reported: 0, submitted: 0, returned: 0, archived: 4 },
        byDeviceType: {},
        byCategory: {},
      },
    }),
  );
  assert.match(html, /逾期结果已登记 1 \/ 3 条 · 合格结果已登记 2 \/ 3 条 · 演示合格率分母 2 条/);
  const csv = decodeURIComponent(periodCsv(site, dates, counts));
  assert.ok(csv.includes('"虚构示范站",48,4,0,1,1,"50.00","75.00",3,0,1,2,'));
});
