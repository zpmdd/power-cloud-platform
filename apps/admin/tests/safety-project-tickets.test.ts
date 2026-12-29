import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { reportSearchMonth } from "../src/app/dashboard/safety/_components/project-report";
import {
  type ProjectData,
  ProjectHazards,
  type ProjectRow,
  ProjectTable,
  ReportBasis,
  validProjectRows,
} from "../src/app/dashboard/safety/_components/project-table";
import { weeksInYear } from "../src/app/dashboard/safety/_components/safety";
import assert from "node:assert/strict";
import test from "node:test";

const ticketColumns = ["电气第一种工作票", "电气第二种工作票", "风机工作票", "操作票"] as const;
const project: ProjectRow = {
  project: "虚构甲项目",
  inspectors: [],
  missingInspector: false,
  linkedCount: 0,
  linkedClosed: 0,
  inspectionCount: 0,
  hazardCount: 0,
  submissionCount: 0,
  returnCount: 0,
  closedCount: 0,
  openAtStart: 0,
  openAtEnd: 0,
  eventCounts: null,
  accidentCounts: {},
  ticketCounts: {
    电气第一种工作票: { count: 1, judged: 1, qualified: 1, rate: "100.00" },
    电气第二种工作票: { count: 2, judged: 2, qualified: 0, rate: "0.00" },
    风机工作票: { count: 4, judged: 4, qualified: 3, rate: "75.00" },
  },
  snapshot: "a".repeat(64),
};
const week: ProjectData = {
  stationId: "demo",
  periodType: "week",
  period: "2026-W49",
  startDate: "2026-11-30",
  endDate: "2026-12-06",
  organization: null,
  rows: [project],
  snapshot: "b".repeat(64),
};

function table(data: ProjectData) {
  assert.ok(validProjectRows(data));
  return renderToStaticMarkup(createElement(ProjectTable, { data, rows: data.rows }));
}

test("项目隐患图按当前分项区分结转、发现、销号与期末实录零", () => {
  const rows = [
    { ...project, openAtStart: 2, hazardCount: 1, closedCount: 3 },
    { ...project, project: "", ticketCounts: {}, snapshot: "c".repeat(64), hazardCount: 4, openAtEnd: 4 },
  ];
  assert.ok(validProjectRows({ ...week, rows }));
  const chart = (items: ProjectRow[]) => renderToStaticMarkup(createElement(ProjectHazards, { rows: items }));
  const first = "「虚构甲项目」，期初未销号 2 项，发现隐患 1 项，复查销号 3 项，期末未销号 0 项";
  const all = chart(rows);
  assert.ok(all.includes(first));
  assert.match(all, /未填项目部，期初未销号 0 项，发现隐患 4 项，复查销号 0 项，期末未销号 4 项/);
  const filtered = chart(rows.slice(0, 1));
  assert.ok(filtered.includes(first));
  assert.doesNotMatch(filtered, /未填项目部/);
  assert.equal(chart([]), "");
});

test("安全报表搜索按所选月同步工作台，跨月周保留相交月，后续整周同步到周一所在月", () => {
  const weeks = weeksInYear("2026");
  const shared = weeks.find((item) => item.value === week.period);
  const next = weeks.find((item) => item.value === "2026-W50");
  assert.equal(reportSearchMonth("2026-11", "2026-12"), "2026-12");
  assert.equal(reportSearchMonth("2026-11", shared), "2026-11");
  assert.equal(reportSearchMonth("2026-12", shared), "2026-12");
  assert.equal(reportSearchMonth("2026-11", next), "2026-12");
});

test("旧周报保留三组工作票，月报沿用原清单与统计口径", () => {
  const html = table(week);
  assert.match(html, /colspan="6" scope="colgroup">两票执行情况/i);
  assert.equal(html.match(/<td\b/g)?.length, 15);
  assert.doesNotMatch(html, /操作票/);
  const month = table({
    ...week,
    periodType: "month",
    period: "2026-12",
    startDate: "2026-12-01",
    endDate: "2026-12-31",
    rows: [],
  });
  assert.match(month, /安全管理月报清单/);
  assert.doesNotMatch(renderToStaticMarkup(createElement(ReportBasis, {})), /操作票/);
});

test("新周报空表按返回列序列出四组数量和合格率", () => {
  const html = table({ ...week, ticketColumns, rows: [] });
  assert.match(html, /colspan="8" scope="colgroup">两票执行情况/i);
  assert.deepEqual(
    Array.from(html.matchAll(/<th colspan="2">([^<]+)<\/th>/gi), (match) => match[1]),
    ticketColumns,
  );
  assert.deepEqual(
    Array.from(html.matchAll(/<th>([^<]+)<\/th>/g), (match) => match[1]),
    ticketColumns.flatMap(() => ["数量（份）", "合格率（%）"]),
  );
  const basis = renderToStaticMarkup(createElement(ReportBasis, { ticketColumns }));
  assert.match(basis, /操作票按主类.*同一票号计一次.*含作废留档/);
  assert.match(basis, /合格份数除以已判定份数/);
});

test("项目行在三组工作票后列出操作票，分别显示部分判定、未提供与未采集", () => {
  const html = table({
    ...week,
    ticketColumns,
    rows: [
      { ...project, operationTickets: { count: 3, judged: 2, qualified: 1, rate: "50.00" } },
      {
        ...project,
        project: "虚构乙项目",
        snapshot: "c".repeat(64),
        operationTickets: { count: 1, judged: 0, qualified: null, rate: null },
      },
      { ...project, project: "虚构丙项目", snapshot: "d".repeat(64), operationTickets: null },
    ],
  });
  const [mixed, pending, missing] = Array.from(html.split("<tbody>")[1].matchAll(/<tr>(.*?)<\/tr>/g), (row) =>
    Array.from(row[1].matchAll(/<td\b[^>]*>(.*?)<\/td>/g), (cell) =>
      cell[1]
        .replace(/<[^>]+>/g, " ")
        .trim()
        .replace(/\s+/g, " "),
    ),
  );
  assert.equal(mixed.length, 17);
  assert.deepEqual(mixed.slice(-8), [
    "1",
    "100.00% 合格 1 / 已判定 1",
    "2",
    "0.00% 合格 0 / 已判定 2",
    "4",
    "75.00% 合格 3 / 已判定 4",
    "3",
    "50.00% 合格 1 / 已判定 2 未提供 1 份",
  ]);
  assert.deepEqual(pending.slice(-2), ["1", "未提供 已判定 0 份，未提供 1 份"]);
  assert.deepEqual(missing.slice(-2), ["未采集", "未采集"]);
});
