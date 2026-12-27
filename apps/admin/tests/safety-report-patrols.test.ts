import { inspectionScope } from "../src/app/dashboard/inspections/inspection";
import {
  matchesPatrol,
  type Overview,
  stationRows,
  statusText,
  validPatrols,
} from "../src/app/dashboard/safety/_components/report-metrics";
import assert from "node:assert/strict";
import test from "node:test";

const overview: Overview = {
  stationId: "fictional-station",
  from: "2027-03-01",
  to: "2027-03-07",
  events: [],
  tickets: [],
  inspections: [{ id: "fictional-active", title: "虚构巡检甲", date: "2027-03-02", status: "archived" }],
};
const retained = {
  id: "fictional-retained",
  title: "虚构巡检乙",
  date: "2027-03-01",
  status: "assigned",
  version: 3,
  withdrawn: true,
  readOnly: true,
} as const;

test("虚构周报同期间分列有效单与已核撤派原号", () => {
  const data = {
    ...overview,
    patrolCounts: { issuedCount: 2, effectiveCount: 1, withdrawnCount: 1 },
    withdrawnInspections: [retained],
  };
  assert.ok(validPatrols(data));
  const { patrols, withdrawnPatrols } = stationRows(data);
  assert.deepEqual(patrols.map(statusText), ["已归档"]);
  assert.deepEqual(withdrawnPatrols.map(statusText), ["已撤派 · 只读"]);
  assert.equal(
    inspectionScope({ ...data.patrolCounts, total: patrols.length }),
    "累计派发 2 单 · 有效 1 单 · 已核撤派 1 单",
  );
});

test("虚构月报仅有留存，按东八区首派日和原号版本核对历次计划", () => {
  const data = {
    ...overview,
    to: "2027-03-31",
    inspections: [],
    patrolCounts: { issuedCount: 1, effectiveCount: 0, withdrawnCount: 1 },
    withdrawnInspections: [retained],
  };
  assert.ok(validPatrols(data));
  const { patrols, withdrawnPatrols } = stationRows(data);
  assert.equal(patrols.length, 0);
  assert.equal(withdrawnPatrols.length, 1);
  const [row] = withdrawnPatrols;
  assert.ok(row.kind === "patrols" && row.withdrawn);
  assert.equal(row.id, retained.id);
  assert.equal(row.version, 3);
  const original = { plannedDate: "2027-03-12", plannedEndDate: "2027-03-12" };
  const adjusted = { plannedDate: "2027-04-03", plannedEndDate: "2027-04-04" };
  const assignedAt = "2027-02-28T18:00:00Z";
  const updatedAt = "2027-04-01T09:00:00+08:00";
  assert.ok(
    matchesPatrol(row, {
      stationId: data.stationId,
      id: retained.id,
      title: retained.title,
      status: "assigned",
      readOnly: true,
      withdrawn: true,
      version: 3,
      planId: "fictional-plan",
      planVersion: 2,
      workPlan: "虚构图卡计划",
      cycle: "每月",
      originalSchedule: original,
      ...adjusted,
      assignedAt,
      updatedAt,
      submitCount: 0,
      returnCount: 0,
      result: "",
      answers: [],
      inspectionItems: [
        {
          id: "fictional-item",
          standardId: "fictional-standard",
          standardVersion: 1,
          standardName: "虚构图卡标准",
          target: "虚构图卡",
          name: "颜色",
          standard: "参照图例",
          method: "目视",
          inputType: "text",
          options: [],
          example: "",
        },
      ],
      history: [
        { action: "assign", role: "operator", at: assignedAt, note: retained.title },
        {
          action: "reschedule",
          role: "operator",
          at: "2027-03-04T09:00:00+08:00",
          note: "虚构计划调整",
          before: original,
          after: adjusted,
        },
        { action: "withdraw", role: "operator", at: updatedAt, note: "虚构重复安排", before: adjusted },
      ],
    }),
  );
});

test("虚构旧概览保留原清单，累计与撤派标为未分列", () => {
  assert.ok(validPatrols(overview));
  const { patrols } = stationRows(overview);
  assert.equal(inspectionScope({ ...overview.patrolCounts, total: patrols.length }), "有效 1 单 · 累计与撤派未分列");
});
