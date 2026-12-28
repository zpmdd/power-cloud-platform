import type { Detail } from "../src/app/dashboard/defects/defects";
import { type KnowledgeCase, recorded } from "../src/app/dashboard/knowledge/case-info";
import { caseOptions } from "../src/app/dashboard/knowledge/case-search";
import {
  duration,
  finalSubmission,
  hasOriginal,
  matchesCase,
  samePublication,
} from "../src/app/dashboard/knowledge/case-source";
import assert from "node:assert/strict";
import test from "node:test";

test("知识共享按东八区显示历史时刻，缺时区或无效日期不能顺延", () => {
  assert.equal(recorded("2026-11-30T16:00:00Z"), "2026-12-01 00:00:00");
  assert.equal(recorded("2026-12-01T00:58:00+09:00"), "2026-11-30 23:58:00");
  for (const value of ["2026-11-31T02:00:00+08:00", "2026-11-30T24:00:00Z", "2026-12-01T12:00:00"]) {
    assert.equal(recorded(value, "未知"), "未知");
  }
});

const source: KnowledgeCase = {
  id: "sample-case-01",
  stationId: "S1",
  source: "defect",
  sourceVersion: 5,
  deviceId: "S1-D1",
  deviceType: "逆变器",
  deviceName: "虚构设备",
  categoryName: "示例类别",
  currentCategoryName: "示例类别",
  categoryVersion: 1,
  categoryEnabled: true,
  description: "虚构样例",
  location: "示例区域",
  result: "复核完成",
  discoveredAt: "2026-11-30T23:55:00+08:00",
  recoveredAt: "2026-12-01T00:05:00+08:00",
  recoverySeconds: 600,
  reportedAt: "2026-12-01T00:00:00+08:00",
  archivedAt: "2026-12-01T00:40:00+08:00",
  elapsedSeconds: 2400,
  limitHours: 4,
  limitStatus: "within",
  shared: true,
  version: 1,
  changedAt: "2026-12-01T00:55:00+08:00",
};

test("知识与共享分别按原号合并现行目录和虚构历史案例，切换设备后可重选同名类别", () => {
  const current = {
    id: "fictional-current",
    deviceType: source.deviceType,
    name: "虚构现名",
    enabled: true,
    limitHours: 4,
  };
  const history = {
    ...source,
    id: "fictional-weather",
    deviceType: "气象站",
    categoryId: "fictional-first",
    categoryName: "虚构测量缺失",
    currentCategoryName: null,
    categoryVersion: null,
    categoryEnabled: null,
    limitHours: null,
    limitStatus: null,
  };
  const library = [
    { ...source, categoryId: current.id },
    history,
    { ...history, id: "fictional-second-case", categoryId: "fictional-second" },
    { ...history, id: "fictional-another-case" },
  ];
  const shares = [
    ...library,
    { ...history, id: "fictional-extra", shared: false, deviceType: "箱变", categoryId: "fictional-box" },
  ];
  const all = caseOptions([current], library, source.stationId, false, "");
  assert.deepEqual(all.types, [source.deviceType, history.deviceType]);
  assert.deepEqual(
    all.options.map((option) => option.value),
    [current.id, history.categoryId, "fictional-second"],
  );
  assert.equal(all.options[0].label, "逆变器 · 「虚构现名」");
  const selected = caseOptions([current], library, source.stationId, false, history.deviceType);
  assert.deepEqual(
    selected.options.map((option) => option.label),
    ["「虚构测量缺失」（历史案例） · fictional-first", "「虚构测量缺失」（历史案例） · fictional-second"],
  );
  const managed = caseOptions([current], shares, source.stationId, true, "");
  assert.deepEqual(managed.types, [...all.types, "箱变"]);
  assert.equal(managed.options.at(-1)?.value, "fictional-box");
  assert.deepEqual(caseOptions([current], library, source.stationId, false, ""), all);
});

const photo = { id: "first", name: "虚构样例.png", mime: "image/png", size: 100 } as const;
const operator = { role: "operator", at: source.reportedAt as string, note: "" } as const;
const reviewer = { ...operator, role: "reviewer" } as const;
const order: Detail = {
  ...source,
  categoryId: "EXAMPLE",
  level: "general",
  shutdown: false,
  lostKwh: null,
  version: 5,
  reportedAt: operator.at,
  status: "archived",
  history: [
    { ...operator, version: 1, action: "report", status: "reported" },
    { ...operator, version: 2, action: "submit", status: "submitted", note: "第一次", photos: [photo] },
    { ...reviewer, version: 3, action: "return", status: "returned", note: "补充" },
    {
      ...operator,
      version: 4,
      action: "submit",
      status: "submitted",
      note: source.result,
      recoveredAt: source.recoveredAt,
      photos: [{ ...photo, id: "last" }],
    },
    { ...reviewer, version: 5, action: "archive", status: "archived", at: source.archivedAt as string },
  ],
};

test("恢复和流程时长分开计算，零秒有值，未填和旧版不补算", () => {
  assert.equal(duration(source.recoverySeconds), "10 分");
  assert.equal(duration(source.elapsedSeconds), "40 分");
  assert.equal(duration(0), "0 秒");
  assert.equal(duration(93661), "26 小时 1 分 1 秒");
  for (const invalid of [null, undefined, -1, 0.5, Number.NaN]) assert.equal(duration(invalid), "未记录");
});

test("本站管理可查未共享案例，知识中心不读已撤回或重新发布的旧版本", () => {
  const privateRow = { ...source, shared: false, version: 2 };
  assert.ok(matchesCase(privateRow, "S1", source.id, true));
  assert.ok(!matchesCase(privateRow, "S1", source.id, false));
  assert.ok(!matchesCase(source, "S2", source.id, true));
  assert.ok(!matchesCase(source, "S1", source.id.slice(0, 8), true));
  assert.ok(samePublication(privateRow, privateRow, "S1", true));
  assert.ok(samePublication(source, source, "S1", false));
  for (const change of [
    privateRow,
    { version: 3 },
    { sourceVersion: 6 },
    { stationId: "S2" },
    { id: "sample-case-02" },
    { deviceId: "other" },
    { result: "已改" },
  ]) {
    assert.ok(!samePublication(source, { ...source, ...change }, "S1", false));
  }
});

test("独立示例、无归档版本或异常来源不进入原图查询", () => {
  assert.ok(!hasOriginal({ ...source, source: "example" }));
  for (const sourceVersion of [null, 0, 2, 5.1]) assert.ok(!hasOriginal({ ...source, sourceVersion }));
});

test("原单按站号、完整编号和归档版匹配，退回重报取最后一次提交", () => {
  assert.equal(finalSubmission(source, order)?.photos?.[0].id, "last");
  const changed: Partial<Detail>[] = [
    { id: "sample-case-02" },
    { stationId: "S2" },
    { deviceId: "other" },
    { status: "returned" },
    { version: 6 },
    { result: "其他结果" },
    { recoveredAt: null },
    { history: order.history.slice(0, -1) },
    { history: order.history.filter((x) => x.version !== 4) },
  ];
  for (const delta of changed) assert.equal(finalSubmission(source, { ...order, ...delta }), undefined);
});

test("最终提交没有附图，保留第一次提交的历史，不带入旧图", () => {
  const noPhoto = {
    ...order,
    history: order.history.map((event) => (event.version === 4 ? { ...event, photos: undefined } : event)),
  };
  const event = finalSubmission(source, noPhoto);
  assert.equal(event?.version, 4);
  assert.equal(event?.photos, undefined);
  assert.equal(noPhoto.history[1].photos?.[0].id, "first");
  assert.equal(finalSubmission({ ...source, recoveredAt: undefined }, order)?.version, 4);
});
