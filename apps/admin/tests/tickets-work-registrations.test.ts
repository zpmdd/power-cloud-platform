import { createElement, Fragment, useState } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { useWorkSelection } from "../src/app/dashboard/tasks/_components/work-selection";
import { archiveQuery, initialFilters, type Ticket } from "../src/app/dashboard/tickets/archive-filters";
import { Archive, ArchiveToolbar, useArchiveTable } from "../src/app/dashboard/tickets/archive-list";
import { RegistrationVersions } from "../src/app/dashboard/tickets/registration-dialog";
import {
  type ArchiveRow,
  filterRegistrations,
  matchesReadback,
  matchesReceipt,
  type Registration,
} from "../src/app/dashboard/tickets/registrations";
import { TooltipProvider } from "../src/components/ui/tooltip";
import assert from "node:assert/strict";
import test from "node:test";

const stationId = "demo";
const source: Ticket = {
  stationId,
  id: "demo-work",
  type: "work",
  title: "来源工作票（虚构）",
  status: "archived",
  archivedOn: "2026-11-03",
};
const original: Registration = {
  stationId,
  registrationId: `R-${"a".repeat(32)}`,
  type: "work",
  source: "local",
  role: "operator",
  title: "虚构资料甲",
  project: null,
  sourceTicketId: source.id,
  fileRef: "虚构乙卷第 03 件",
  note: "",
  reason: null,
  version: 1,
  registeredAt: "2026-12-10T09:00:00+08:00",
  at: "2026-12-10T09:00:00+08:00",
};
const idle = () => undefined;
const local = { writable: true, show: idle };
const filters = { ...initialFilters, mode: "completed" };

function List({ rows }: { rows: Ticket[] }) {
  const table = useArchiveTable(filters, rows, [original]);
  assert.equal(table.localCount, 1);
  return createElement(
    Fragment,
    null,
    createElement(Archive, {
      items: table.visible,
      stationName: "虚构电站",
      open: idle,
      local,
    }),
    table.pager,
  );
}

test("两票空完成区间合列本地登记和来源档案，统一分页并按登记号回查", () => {
  const params = new URLSearchParams(archiveQuery(filters, "2026-12", true).query);
  assert.equal(params.get("startDate"), "0001-01-01");
  const registrations = [original];
  const tickets = Array.from({ length: 10 }, (_, i) => ({ ...source, id: `demo-${i}` }));
  const html = renderToStaticMarkup(createElement(TooltipProvider, null, createElement(List, { rows: tickets })));
  assert.match(html, /共 11 条/);
  assert.match(html, /本地登记 · V1.*虚构乙卷第 03 件.*来源档案 · 只读 · demo-0/);
  assert.equal(html.match(/详情与 PDF 预览/g)?.length, 9);
  assert.deepEqual(
    filterRegistrations(registrations, { ...filters, mode: "number", number: original.registrationId }),
    [original],
  );
  assert.deepEqual(filterRegistrations(registrations, { ...filters, completedFrom: "2026-11-01" }), []);
});

const page: ArchiveRow[] = [original, source];
function Selection({ picked }: { picked: ArchiveRow[] }) {
  const { selected, checkbox } = useWorkSelection(page, page);
  const [index, setIndex] = useState(0);
  if (index < picked.length) {
    checkbox(picked[index], "勾选虚构资料").props.onChange({ target: { checked: true } });
    setIndex(index + 1);
  }
  return createElement(ArchiveToolbar, { selected, local, open: idle, clear: idle });
}

test("两票本页单选本地登记启用修改，来源和混选保留只读查看", () => {
  const render = (picked: ArchiveRow[]) => renderToStaticMarkup(createElement(Selection, { picked }));
  const single = render([original]);
  assert.match(single, /本页已选 1 条 · 本地登记 .* · V1.*查看所选登记/);
  assert.doesNotMatch(single, /<button[^>]* disabled=""/);
  for (const selected of [[], [source], page]) {
    const edit = render(selected)
      .split("</button>")
      .find((button) => button.includes("修改"));
    assert.ok(edit?.includes('disabled=""'));
  }
});

test("两票单版登记仅在履历展示一次版号、登记时间和岗位，保留来源与索引", () => {
  const history = { current: original, versions: [original] };
  const html = renderToStaticMarkup(createElement(RegistrationVersions, { history, openSource: idle }));
  assert.ok(html.includes(`登记号 ${original.registrationId}`));
  assert.match(
    html,
    /原票号 demo-work.*查看来源档案（只读）.*V1 · 登记 · 2026-12-10 09:00:00 · 运行员.*虚构乙卷第 03 件/,
  );
  assert.equal(html.match(/V1/g)?.length, 1);
  assert.equal(html.match(/2026-12-10 09:00:00/g)?.length, 1);
});

test("两票同号修订按保存版核回执，重读清单和历版展示最新修订与初版", () => {
  const second = {
    ...original,
    version: 2,
    at: "2026-12-10T10:00:00+08:00",
    title: "虚构资料甲修订",
    fileRef: "虚构乙卷第 04 件",
    note: "虚构说明",
    reason: "虚构编目更正",
  };
  const current = {
    ...second,
    version: 3,
    at: "2026-12-10T11:00:00+08:00",
    note: "虚构补充说明",
    reason: "虚构说明补充",
  };
  const history = { current, versions: [current, second, original] };
  const requestId = "b".repeat(32);
  const receipt = { requestId, savedVersion: 2, ...history };
  assert.ok(matchesReceipt(receipt, requestId, stationId, second, { current: original, versions: [original] }));
  assert.ok(matchesReadback(receipt, history, { stationId, items: [current] }));
  const html = renderToStaticMarkup(createElement(RegistrationVersions, { history, openSource: idle }));
  assert.match(html, /首次登记 2026-12-10 09:00:00.*V3 · 修订 · 2026-12-10 11:00:00/);
  assert.match(
    html,
    /当前 V3.*查看来源档案（只读）.*虚构补充说明.*V2.*虚构乙卷第 04 件.*虚构编目更正.*V1.*虚构乙卷第 03 件/,
  );
});
