import { eventCsv } from "../src/app/dashboard/equipment/event-export";
import { type IncidentDetail, mutation } from "../src/app/dashboard/equipment/records";
import assert from "node:assert/strict";
import test from "node:test";

test("虚构事件保留原类型，清单末列独立导出自述，更正可恢复未登记", () => {
  const station = { id: "demo", name: "虚构站", capacityMW: 1 };
  const item: IncidentDetail = {
    stationId: station.id,
    id: "item",
    version: 1,
    project: "虚构项目",
    type: "other",
    accidentType: "traffic",
    description: "虚构事件记录",
    occurredAt: "2026-12-12T09:00:00+08:00",
    completedAt: null,
    status: "reported",
    actions: ["analyze"],
    history: [
      {
        version: 1,
        action: "report",
        at: "2026-12-12T10:00:00+08:00",
        role: "operator",
        status: "reported",
        note: "虚构事件记录",
      },
    ],
  };
  const [header, row, old] = eventCsv(station, [item, { ...item, id: "old", accidentType: undefined }])
    .trim()
    .split("\r\n");
  assert.match(header, /"事故类别（虚构自述）"$/);
  assert.match(row, /"其他".*"交通事故"$/);
  assert.match(old, /"其他".*""$/);
  const form = new FormData();
  form.set("accidentType", "unrecorded");
  form.set("reason", "核对虚构登记");
  assert.deepEqual(mutation("events", form, item, true).change.body, {
    version: 1,
    reason: "核对虚构登记",
    accidentType: null,
  });
});
