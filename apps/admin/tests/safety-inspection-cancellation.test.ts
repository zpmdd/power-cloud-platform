import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { Timeline } from "../src/app/dashboard/safety/_components/detail-dialog";
import {
  cancellationTarget,
  matchesCancellation,
  verifiedLists,
} from "../src/app/dashboard/safety/_components/inspection-cancellation";
import { CancellationBasis } from "../src/app/dashboard/safety/_components/inspection-dialogs";
import { type Inspection, labelOf } from "../src/app/dashboard/safety/_components/safety";
import assert from "node:assert/strict";
import test from "node:test";

const first = { project: "虚构项目", unit: "虚构单位", plannedDate: "2032-05-07", content: "虚构检查内容" };
const plan = { ...first, plannedDate: "2032-05-09" };
const record: Inspection = {
  ...plan,
  stationId: "fictional-station",
  id: "fictional-check",
  status: "planned",
  version: 2,
  checkedDate: null,
  archivedAt: null,
  result: "",
  history: [
    { action: "plan", note: first.content, role: "operator", at: "2032-05-01T10:00:00+08:00" },
    {
      action: "revise",
      version: 2,
      note: "虚构日期调整",
      before: first,
      after: plan,
      role: "operator",
      at: "2032-05-02T10:00:00+08:00",
    },
  ],
};
const candidate: Inspection = {
  ...record,
  supportsCancellation: true,
  cancelled: false,
  cancellationCandidate: true,
  linkedHazardCount: 0,
};
const reason = "虚构计划误排";
const archive: Inspection = {
  ...record,
  version: 3,
  cancelled: true,
  readOnly: true,
  history: [
    ...record.history,
    {
      action: "cancel",
      version: 3,
      previousVersion: 2,
      confirmed: true,
      note: reason,
      role: "operator",
      at: "2032-05-03T10:00:00+08:00",
      before: plan,
      linkedHazardCount: 0,
    },
  ],
};

test("虚构单份待检计划按原号展示最近修订和本站关联数", () => {
  const row = cancellationTarget([candidate], candidate.stationId);
  assert.equal(row?.id, record.id);
  assert.ok(row);
  const html = renderToStaticMarkup(createElement(CancellationBasis, { row }));
  for (const text of [
    first.unit,
    first.content,
    first.plannedDate,
    plan.plannedDate,
    "最近修订 V2",
    "虚构日期调整",
    "本站关联隐患 0 项",
  ]) {
    assert.ok(html.includes(text));
  }
});

test("虚构原号档案按连续版本核对回执和两份清单并展示撤销原因", () => {
  assert.ok(matchesCancellation(candidate, reason, archive));
  assert.ok(verifiedLists(archive, structuredClone(archive), [], [structuredClone(archive)]));
  assert.equal(labelOf(archive), "已撤销");
  const html = renderToStaticMarkup(createElement(Timeline, { row: archive, expanded: true }));
  for (const text of ["V1", "V2", "V3", "撤销误排检查计划", "撤销前版本 V2", reason]) assert.ok(html.includes(text));
});
