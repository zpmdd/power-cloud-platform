import { createElement, Fragment } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { useTableRows } from "../src/app/dashboard/organization/list-tools";
import {
  archiveQuery,
  initialFilters,
  matchesArchive,
  type Ticket,
  ticketCsvName,
} from "../src/app/dashboard/tickets/archive-filters";
import { Archive, ArchiveFields } from "../src/app/dashboard/tickets/archive-list";
import { AttachmentReader, AttachmentTile } from "../src/app/dashboard/tickets/attachment-preview";
import { TooltipProvider } from "../src/components/ui/tooltip";
import assert from "node:assert/strict";
import test from "node:test";

const ticket: Ticket = {
  stationId: "S1",
  id: "demo-work",
  title: "虚构档案",
  type: "work",
  status: "archived",
  archivedOn: "2026-12-04",
  completedAt: "2026-11-30T23:59:59+08:00",
  project: "虚构项目部",
};
const stationName = "虚构电站";

test("两票管理按完成日与票种跨月查阅，导出文件名对应查询条件", () => {
  const month = "2026-12";
  const filters = { ...initialFilters, mode: "completed" };
  const all = new URLSearchParams(archiveQuery(filters, month, true).query);
  assert(matchesArchive(ticket, ticket.stationId, all, false));
  assert.match(ticketCsvName(ticket.stationId, all), /不限日期/);
  const query = archiveQuery(
    { ...filters, type: "work", project: "虚构项目部", completedFrom: "2026-11-01", completedTo: "2026-11-30" },
    month,
    true,
  );
  const params = new URLSearchParams(query.query);
  assert.deepEqual(Object.fromEntries(params), {
    type: "work",
    project: "虚构项目部",
    completedFrom: "2026-11-01",
    completedTo: "2026-11-30",
  });
  assert(matchesArchive(ticket, ticket.stationId, params, false));
  assert.match(ticketCsvName(ticket.stationId, params), /完成时间2026-11-01至2026-11-30-工作票/);
  assert.equal(archiveQuery(initialFilters, month).query, "month=2026-12");
});

function List() {
  const rows = Array.from({ length: 12 }, (_, i) => ({ ...ticket, id: `demo-work-${i + 1}` }));
  const { visible, pager } = useTableRows(rows, {});
  return createElement(
    Fragment,
    null,
    createElement(Archive, { items: visible, stationName, open: () => undefined }),
    pager,
  );
}

test("两票管理首屏按十条分页，列表展示到分，详情保留原秒值", () => {
  const html = renderToStaticMarkup(createElement(TooltipProvider, null, createElement(List)));
  assert.match(html, /共 12 条/);
  assert.match(html, /第 2 页/);
  assert.match(html, /前往页码/);
  assert.equal(html.match(/详情与 PDF 预览/g)?.length, 10);
  assert.match(html, /虚构项目部/);
  assert.match(html, /虚构电站/);
  assert.match(html, /2026-11-30 23:59</);
  const detail = renderToStaticMarkup(createElement(ArchiveFields, { ticket: { ...ticket, stationName } }));
  assert.match(detail, /2026-11-30 23:59:59/);
  assert.match(detail, /已归档/);
});

test("两票管理图块标明只读附件名，连续阅读保留按页按钮和页序", () => {
  const props = {
    ticketPath: "/stations/S1/tickets/demo-work",
    attachment: { id: "demo-work-PDF", filename: "虚构附件.pdf", pageCount: 2 },
  };
  const tile = renderToStaticMarkup(createElement(AttachmentTile, props));
  assert.match(tile, /预览附件.*<button[^>]*type="button"/);
  assert.match(tile, /aria-label="预览 PDF 附件 虚构附件\.pdf，共 2 页"/);
  assert.match(tile, />虚构附件\.pdf</);
  const sourceId = tile.match(/aria-describedby="([^"]+)"/)?.[1];
  assert.ok(sourceId);
  assert.ok(tile.includes(`<span id="${sourceId}">程序生成的虚构档案 · 只读</span> · 共 2 页`));
  assert.match(tile, /aria-haspopup="dialog"/);
  const pages = renderToStaticMarkup(createElement(AttachmentReader, { ...props, continuous: true, role: "manager" }));
  assert.match(pages, /连续阅读 PDF/);
  assert.match(pages, /上一页.*第 1 \/ 2 页.*下一页/);
  assert.match(pages, /第 1 页 · 虚构档案.*第 2 页 · 虚构档案/);
});
