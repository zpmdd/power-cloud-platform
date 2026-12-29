import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import type { Ticket } from "../src/app/dashboard/tickets/archive-filters";
import { ArchiveToolbar } from "../src/app/dashboard/tickets/archive-list";
import assert from "node:assert/strict";
import test from "node:test";

test("两票工具栏按单选虚构档案展示来源状态及留存范围，多选保留逐条查看", () => {
  const archived: Ticket = {
    id: "DEMO-01",
    title: "虚构档案",
    stationId: "S1",
    type: "work",
    archivedOn: "2026-11-26",
    status: "archived",
    businessStatus: "已完成",
  };
  const voided: Ticket = { ...archived, id: "DEMO-02", status: "voided", businessStatus: null };
  const render = (selected: Ticket[]) =>
    renderToStaticMarkup(createElement(ArchiveToolbar, { selected, open: () => undefined, clear: () => undefined }));

  const single = render([voided]);
  assert.match(single, /本页已选 1 条 · DEMO-02 · 档案状态 已作废 · 业务状态 未提供/);
  assert.match(single, /查看所选来源档案/);
  assert.match(single, /原票作废状态随来源保留，原附件随原票留存。来源档案只读，不提供删除操作。/);
  assert.match(render([archived]), /DEMO-01 · 档案状态 已归档 · 业务状态 已完成/);
  assert.match(render([archived, voided]), /本页已选 2 条<\/span>.*逐条查看所选/);
});
