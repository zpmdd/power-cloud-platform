import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { EventTracking, initialAnalysisNotice } from "../src/app/dashboard/equipment/record-dialog";
import { EventRetention, eventTarget } from "../src/app/dashboard/equipment/record-table";
import type { EventSnapshot, Incident, IncidentDetail } from "../src/app/dashboard/equipment/records";
import assert from "node:assert/strict";
import test from "node:test";

test("虚构已登记事件首次处理时标明初步分析和更正限制", () => {
  assert.deepEqual(initialAnalysisNotice({ status: "reported", actions: ["analyze"] }), {
    label: "记录初步分析",
    hint: "记录初步分析后，不能再更正基本资料。",
  });
  assert.equal(initialAnalysisNotice({ status: "analyzed", actions: ["investigate"] }), undefined);
});

test("虚构事件单选留存按原号展示首笔说明、跨月更正依据和当前状态", () => {
  const before: EventSnapshot = {
    stationId: "demo-station",
    id: "demo-event",
    project: "虚构项目部",
    type: "other",
    version: 1,
    status: "reported",
    completedAt: null,
    description: "虚构初始说明",
    occurredAt: "2026-10-31T23:50:00+08:00",
    registeredAt: "2026-11-01T08:00:00+08:00",
  };
  const after = { ...before, version: 2, description: "虚构现行说明", occurredAt: "2026-11-01T00:10:00+08:00" };
  const selected: Incident = { ...after, actions: ["analyze"] };
  const event: IncidentDetail = {
    ...selected,
    history: [
      {
        action: "report",
        status: "reported",
        role: "operator",
        version: 1,
        at: before.registeredAt,
        note: before.description,
      },
      {
        action: "correct",
        status: "reported",
        role: "operator",
        version: 2,
        at: "2026-11-01T09:00:00+08:00",
        note: "虚构日期核对",
        before,
        after,
      },
    ],
  };
  const target = eventTarget(selected);
  assert.equal(target, selected);
  const button = renderToStaticMarkup(createElement(EventRetention, { event: target, open: () => undefined }));
  assert.match(button, /aria-label="事件留存 · 核对原说明与更正依据 demo-event"/);
  const html = renderToStaticMarkup(createElement(EventTracking, { event, retention: true }));
  const text = html.replace(/<[^>]*>/g, "");
  assert.match(text, /已登记.*事件编号 demo-event.*原登记说明 · 虚构初始说明.*当前说明 · 虚构现行说明/);
  assert.match(text, /发生月 2026-11.*原导入回执不变.*更正原因 · 虚构日期核对/);
  assert.match(text, /更正前 · V1.*2026-10-31.*更正后 · V2.*2026-11-01/);
  assert.doesNotMatch(html, /处理环节|<textarea/);
});
