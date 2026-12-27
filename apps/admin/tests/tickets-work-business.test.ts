import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import {
  archiveExportParams,
  archiveQuery,
  initialFilters,
  matchesArchive,
  type Ticket,
  ticketCsvName,
} from "../src/app/dashboard/tickets/archive-filters";
import { Archive, ArchiveFields } from "../src/app/dashboard/tickets/archive-list";
import { TooltipProvider } from "../src/components/ui/tooltip";
import assert from "node:assert/strict";
import test from "node:test";

const ticket = {
  stationId: "S1",
  id: "demo-work",
  title: "目录样例（虚构）",
  type: "work",
  subtype: "电气第一种工作票",
  status: "archived",
  businessStatus: "已完成",
  qualified: false,
  remark: "目录备注（虚构）",
  archivedOn: "2026-12-04",
  completedAt: "2026-11-30T23:59:59+08:00",
} satisfies Ticket;

test("管理清单按细分票种及完成日查询，同条件导出附业务栏", () => {
  const filters = { ...initialFilters, mode: "completed", subtype: ticket.subtype, completedTo: "2026-11-30" };
  const params = new URLSearchParams(archiveQuery(filters, "2026-12", true).query);
  assert.deepEqual(Object.fromEntries(params), { subtype: ticket.subtype, completedTo: "2026-11-30" });
  assert(matchesArchive(ticket, ticket.stationId, params, false));
  const download = archiveExportParams(params, false, true);
  assert.deepEqual(Object.fromEntries(download), {
    ...Object.fromEntries(params),
    includeDetails: "1",
    includeBusiness: "1",
  });
  assert.match(
    ticketCsvName(ticket.stationId, download),
    /完成时间截至2026-11-30-细分票种[a-z0-9]+-.*含业务栏-虚构\.csv$/,
  );
});

test("清单和详情分列原业务状态与归档状态，合格栏保留登记值和缺值", () => {
  const stationName = "虚构电站";
  const list = renderToStaticMarkup(
    createElement(
      TooltipProvider,
      null,
      createElement(Archive, { items: [ticket], stationName, open: () => undefined }),
    ),
  );
  const detail = renderToStaticMarkup(createElement(ArchiveFields, { ticket: { ...ticket, stationName } }));
  for (const html of [list, detail]) {
    assert.match(html, /电气第一种工作票/);
    assert.match(html, /已完成/);
    assert.match(html, /已归档/);
    assert.match(html, />否</);
  }
  const blank = renderToStaticMarkup(
    createElement(ArchiveFields, { ticket: { ...ticket, stationName, qualified: null } }),
  );
  assert.match(blank, /合格<\/dt><dd[^>]*>未提供</);
});
