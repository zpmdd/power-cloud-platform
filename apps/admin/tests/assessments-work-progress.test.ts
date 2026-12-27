import type { Assessment } from "../src/app/dashboard/assessments/assessments";
import {
  assessmentCells,
  assessmentGroups,
  groupStatuses,
  matchesGroup,
} from "../src/app/dashboard/assessments/group-rows";
import assert from "node:assert/strict";
import test from "node:test";

test("虚构原单独立筛选整组进度与逐笔混合状态，旧单保留未登记", () => {
  const site = { id: "example", name: "虚构电站", capacityMW: 1 };
  const original = { unit: "分", reference: "虚构原单", value: "2.0010", totalYuan: "-3.0000" };
  const row: Assessment = {
    id: "example-1",
    stationId: site.id,
    month: "2033-09",
    itemId: "sample",
    itemName: "虚构考核项",
    unit: "次",
    value: 2,
    kind: "reward",
    amountFen: 208,
    status: "pending",
    version: 1,
    registeredAt: "2033-09-01",
    original,
    groupProgress: { id: "a".repeat(64), status: "processing", version: 3, at: "2033-09-02" },
  };
  const groups = assessmentGroups(site, [
    row,
    { ...row, id: "example-2", kind: "penalty", status: "confirmed", version: 2 },
    { ...row, id: "example-3", original: { ...original, reference: "虚构旧单" }, groupProgress: undefined },
    { ...row, id: "example-4", original: undefined, groupProgress: undefined },
  ]);
  const result = groups.filter((g) => matchesGroup(g, { status: "mixed", groupStatus: "processing" }));
  assert.equal(result.length, 1);
  assert.deepEqual(
    result[0].items.map((item) => item.version),
    [1, 2],
  );
  assert.deepEqual(assessmentCells(result[0], site.name).slice(7), ["-3.0000", "待处理 / 已确认"]);
  assert.deepEqual(
    groups.map((g) => groupStatuses[g.groupStatus]),
    ["处理中", "未登记", "不适用"],
  );
});
