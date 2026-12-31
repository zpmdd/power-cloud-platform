import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import type { StationItem, TicketRow } from "../src/app/dashboard/safety/_components/report-metrics";
import { TicketTable } from "../src/app/dashboard/safety/_components/report-tickets";
import { sameSource, useReportSource } from "../src/app/dashboard/safety/_components/source-record";
import assert from "node:assert/strict";
import test from "node:test";

const item = { id: "fictional-02", title: "虚构记录", date: "2030-04-02" };
const ticket: TicketRow = { ...item, kind: "tickets", type: "work" };

test("安全报表按原号、来源、票种和巡检版本匹配重排后的返回行", () => {
  const event: StationItem = { ...item, kind: "events", label: "已登记" };
  const patrol: StationItem = { ...item, kind: "patrols", label: "已归档", status: "archived", version: 3 };
  const rows: StationItem[] = [
    { ...event, id: "fictional-01" },
    { ...ticket, type: "operation" },
    { ...patrol, version: 2 },
    { ...event },
    { ...ticket },
    { ...patrol },
  ];
  assert.deepEqual(
    [event, ticket, patrol].map((origin) => rows.findIndex((row) => sameSource(row, origin))),
    [3, 4, 5],
  );
});

function List({ byCompletion }: { byCompletion: boolean }) {
  const { rowAction } = useReportSource<HTMLButtonElement>();
  return createElement(TicketTable, { title: "虚构两票", rows: [ticket], rowAction, byCompletion });
}

test("虚构票据的归档和完成明细都保留按票种与编号命名的查看入口", () => {
  for (const byCompletion of [false, true]) {
    const html = renderToStaticMarkup(createElement(List, { byCompletion }));
    assert.match(html, /aria-label="查看工作票档案详情 fictional-02"[^>]*>查看档案/);
  }
});
