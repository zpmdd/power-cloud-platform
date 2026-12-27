import type { Defect } from "../src/app/dashboard/defects/defects";
import type { KnowledgeCase } from "../src/app/dashboard/knowledge/case-info";
import {
  childrenOf,
  deviceTypes,
  emptyQuery,
  faultHours,
  matchesQuery,
  workRows,
  workStatus,
} from "../src/app/dashboard/knowledge/work-data";
import assert from "node:assert/strict";
import test from "node:test";

const device = {
  stationId: "fictional",
  deviceId: "sample-device",
  deviceType: "二次设备",
  deviceName: "虚构保护装置",
  categoryId: "relay",
  categoryName: "保护装置故障",
  description: "虚构样例告警",
  location: "示意间隔",
  discoveredAt: "2026-03-01T16:00:00Z",
  reportedAt: "2026-03-01T16:05:00Z",
};
const pending: Defect = {
  ...device,
  id: "sample-open",
  status: "reported",
  version: 1,
  level: "general",
  result: "",
  shutdown: false,
  lostKwh: null,
};
const published: KnowledgeCase = {
  ...device,
  id: "sample-shared",
  source: "defect",
  sourceVersion: 3,
  version: 1,
  shared: true,
  changedAt: null,
  currentCategoryName: device.categoryName,
  categoryEnabled: true,
  categoryVersion: 1,
  result: "虚构样例已处理",
  recoveredAt: "2026-03-01T17:30:00Z",
  recoverySeconds: 5400,
  archivedAt: "2026-03-01T18:05:00Z",
  elapsedSeconds: 7200,
  limitHours: null,
  limitStatus: null,
};

test("知识中心按设备类型、本站类别编号和位置检索已共享案例", () => {
  const rows = workRows(device.stationId, false, [published], []);
  const catalog = [
    {
      id: device.categoryId,
      deviceType: device.deviceType,
      name: device.categoryName,
      enabled: true,
      limitHours: null,
    },
  ];
  const type = deviceTypes(catalog, rows).find((option) => option.name === device.deviceType);
  assert.ok(type);
  const children = childrenOf(type.id, catalog, rows);
  const category = children.find((child) => child.name === device.categoryName);
  assert.ok(category);
  assert.deepEqual(
    rows.filter((row) =>
      matchesQuery(row, { ...emptyQuery, deviceType: type.id, category: category.id, keyword: "示意间隔" }),
    ),
    [published],
  );
});

test("共享清单按发现日和工单状态找到待消缺记录，归档案例只列一次", () => {
  const rows = workRows(
    device.stationId,
    true,
    [published],
    [pending, { ...pending, id: published.id, status: "archived", version: 3 }],
  );
  assert.deepEqual(rows.map(workStatus).sort(), ["archived", "reported"]);
  const query = { ...emptyQuery, discoveredFrom: "2026-03-02", discoveredTo: "2026-03-02", status: "reported" };
  assert.deepEqual(
    rows.filter((row) => matchesQuery(row, query)),
    [pending],
  );
  assert.deepEqual(
    rows.filter((row) => matchesQuery(row, { ...emptyQuery, shared: "true" })),
    [published],
  );
});

test("故障小时按发现至恢复计，未恢复工单单独标出估算", () => {
  const now = Date.parse("2026-03-01T18:00:00Z");
  assert.equal(faultHours(published, now), "1.5");
  assert.equal(faultHours(pending, now), "约 2.0");
});
