import { createElement, Fragment, useState } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { useTableRows } from "../src/app/dashboard/organization/list-tools";
import { useWorkSelection } from "../src/app/dashboard/tasks/_components/work-selection";
import type { Ticket } from "../src/app/dashboard/tickets/archive-filters";
import { Archive, SelectionNav } from "../src/app/dashboard/tickets/archive-list";
import { TooltipProvider } from "../src/components/ui/tooltip";
import assert from "node:assert/strict";
import test from "node:test";

const tickets = Array.from(
  { length: 12 },
  (_, i): Ticket => ({
    stationId: "S1",
    id: `DEMO-${String(i + 1).padStart(2, "0")}`,
    title: "虚构档案",
    type: "work",
    archivedOn: "2026-11-20",
    status: "archived",
  }),
);

function ArchivePage() {
  const { visible, pager } = useTableRows(tickets, {});
  return createElement(
    Fragment,
    null,
    createElement(Archive, { items: visible, stationName: "虚构电站", open: () => undefined }),
    pager,
  );
}

test("虚构档案只在当前页显示逐行勾选，保留原查看入口和清单总数", () => {
  const html = renderToStaticMarkup(createElement(TooltipProvider, null, createElement(ArchivePage)));
  assert.match(html, /本页已选 0 条/);
  assert.match(html, /查看所选/);
  assert.match(html, /全选本页档案/);
  assert.equal(html.match(/type="checkbox"/g)?.length, 11);
  for (const row of tickets.slice(0, 10)) assert.ok(html.includes(`选择档案 ${row.id}（${row.title}）`));
  assert.equal(html.match(/详情与 PDF 预览/g)?.length, 10);
  assert.match(html, /共 12 条/);
});

function Review({ page }: { page: Ticket[] }) {
  const { selected, header, checkbox } = useWorkSelection(page, page);
  const [step, advance] = useState(0);
  const all = header("全选本页档案");
  if (step === 0) {
    all.props.onChange({ target: { checked: true } });
    advance(1);
  } else if (step === 1) {
    assert.deepEqual(selected, page);
    assert.equal(all.props.checked, true);
    checkbox(page[1], page[1].id).props.onChange({ target: { checked: false } });
    advance(2);
  } else {
    assert.deepEqual(selected, [page[0], page[2]]);
    assert.equal(all.props.checked, false);
  }
  return createElement(SelectionNav, { index: 0, total: selected.length, change: () => undefined });
}

test("全选虚构档案后取消中间一条，按本页原顺序查看剩余两条", () => {
  const html = renderToStaticMarkup(createElement(Review, { page: tickets.slice(0, 3) }));
  assert.match(html, /上一条.*已选档案 1 \/ 2.*下一条/);
});
