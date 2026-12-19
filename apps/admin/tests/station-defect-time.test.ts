import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import type { Defect, Detail } from "../src/app/dashboard/defects/defects";
import { runningPeriod } from "../src/app/dashboard/defects/elapsed";
import { DefectAttributes, DefectTimes } from "../src/app/dashboard/records/defect-summary";
import { RecordBody } from "../src/app/dashboard/records/record-detail";
import { annualRows, summarize } from "../src/app/dashboard/records/records";
import assert from "node:assert/strict";
import test from "node:test";

const item: Defect = {
  stationId: "S1",
  id: "DEMO-01",
  deviceId: "D1",
  deviceName: "虚构设备甲",
  deviceType: "虚构类型",
  categoryId: "C1",
  categoryName: "虚构测温异常",
  location: "虚构北区",
  description: "虚构温度偏高",
  level: "general",
  shutdown: false,
  lostKwh: null,
  discoveredAt: "2026-11-01T00:00:00Z",
  reportedAt: "2026-11-01T08:10:00+08:00",
  recoveredAt: "2026-11-01T09:30:00+08:00",
  recoverySeconds: 5400,
  archivedAt: "2026-11-01T12:10:00+08:00",
  elapsedSeconds: 14400,
  status: "archived",
  version: 3,
  result: "虚构消缺结果",
};

function rowOf(record: Defect) {
  const rows = annualRows([record], item.stationId, "defects", "2026");
  assert.ok(rows?.[0]?.defect);
  return rows[0].defect.record;
}

const times = (record: Defect) => renderToStaticMarkup(createElement(DefectTimes, { item: record }));
const attributes = (record: Defect) => renderToStaticMarkup(createElement(DefectAttributes, { item: record }));
const detail = (record: Detail) => renderToStaticMarkup(createElement(RecordBody, { record }));

test("站内列表和详情显示同一原单的类别、位置与发现至恢复历时，区分报缺和归档", () => {
  const row = rowOf(item);
  for (const text of [attributes(row) + times(row), detail({ ...item, history: [] })]) {
    assert.match(text, /虚构测温异常/);
    assert.match(text, /虚构北区/);
    assert.match(text, /发现时间.*2026-11-01 08:00:00/);
    assert.match(text, /报缺时间.*2026-11-01 08:10:00/);
    assert.match(text, /本次恢复时刻.*2026-11-01 09:30:00/);
    assert.match(text, /发现至记录恢复.*1 小时 30 分 0 秒/);
    assert.doesNotMatch(text, /4 小时|本机估算/);
  }
});

test("跨月跨年按东八区报缺日计一次，同文同设备的两笔分别按原编号核对", () => {
  const first = {
    ...item,
    discoveredAt: "2025-12-31T23:59:00+08:00",
    reportedAt: "2025-12-31T16:10:00Z",
    recoveredAt: "2026-01-01T01:29:00+08:00",
    archivedAt: "2026-01-01T04:10:00+08:00",
  };
  const second = {
    ...item,
    id: "DEMO-02",
    location: "虚构南区",
    discoveredAt: "2026-02-01T01:15:00+08:00",
    reportedAt: "2026-01-31T12:30:00-05:00",
    recoveredAt: "2026-02-01T02:45:00+08:00",
    archivedAt: "2026-02-01T05:30:00+08:00",
  };
  const data = [first, second];
  assert.deepEqual(annualRows(data, item.stationId, "defects", "2025"), []);
  const rows = annualRows(data, item.stationId, "defects", "2026");
  assert.ok(rows);
  const year = summarize(rows, 0, "all", item.deviceName);
  assert.equal(year.selected.length, 2);
  assert.deepEqual(year.counts.slice(0, 2), [1, 1]);
  assert.equal(summarize(rows, 1, "all", "#DEMO-01").selected[0].day, "2026-01-01");
  const feb = summarize(rows, 2, "archived", item.description).selected;
  assert.equal(feb[0].defect?.record.location, second.location);
  assert.equal(feb[0].day, "2026-02-01");
});

test("历史夏令时期间报缺按固定东八区分月，同一瞬间的不同偏移写法与详情一致", () => {
  const stamps = [
    "1991-06-30T15:59:59.999999Z",
    "1991-06-30T23:59:59.999999+08:00",
    "1991-07-01T00:59:59.999999+09:00",
    "1991-06-30T16:00:00Z",
  ];
  const data = stamps.map((reportedAt, i) => ({
    ...item,
    id: `DEMO-${i}`,
    reportedAt,
    discoveredAt: "1991-06-30T23:40:00+08:00",
    recoveredAt: "1991-07-01T01:10:00+08:00",
    archivedAt: "1991-07-01T04:00:00+08:00",
  }));
  const rows = annualRows(data, item.stationId, "defects", "1991");
  assert.ok(rows);
  const june = summarize(rows, 6, "archived", item.deviceName);
  assert.deepEqual(june.counts.slice(5, 7), [3, 1]);
  assert.equal(june.byStatus.archived, 3);
  assert.equal(june.selected.length, 3);
  for (const row of june.selected) {
    assert.equal(row.day, "1991-06-30");
    assert.ok(row.defect);
    assert.match(times(row.defect.record), /报缺时间.*1991-06-30 23:59:59/);
    assert.match(detail({ ...row.defect.record, history: [] }), /报缺时间.*1991-06-30 23:59:59/);
  }
  const july = summarize(rows, 7, "all", "#DEMO-3").selected;
  assert.deepEqual(
    july.map((row) => row.day),
    ["1991-07-01"],
  );
  assert.deepEqual(
    data.map((record) => record.reportedAt),
    stamps,
  );
});

test("缺时区的历史报缺只按原日期筛选，不推算时刻", () => {
  const reportedAt = "1991-06-30T23:59:59.999999";
  const rows = annualRows([{ ...item, reportedAt }], item.stationId, "defects", "1991");
  assert.ok(rows);
  const [row] = summarize(rows, 6, "all", "").selected;
  assert.equal(row.day, "1991-06-30");
  assert.ok(row.defect);
  assert.equal(row.defect.record.reportedAt, reportedAt);
  assert.match(times(row.defect.record), /报缺时间.*1991-06-30 · 时刻或时区不明/);
  assert.deepEqual(summarize(rows, 7, "all", "").selected, []);
});

test("历史空值不猜时区或时长，缺恢复或缺服务端秒数不从其他字段补算，保留零秒", () => {
  const old = rowOf({
    ...item,
    deviceType: null,
    location: "  ",
    categoryName: "",
    discoveredAt: undefined,
    reportedAt: "2026-11-01T08:10:00",
    recoveredAt: null,
    recoverySeconds: null,
  });
  assert.match(attributes(old), /未记录.*未填写/);
  assert.match(times(old), /发现时间.*未记录.*2026-11-01 · 时刻或时区不明.*本次恢复时刻.*未记录.*未知/);
  assert.match(times({ ...item, recoverySeconds: undefined }), /发现至记录恢复.*未知/);
  assert.match(times({ ...item, recoveredAt: item.discoveredAt, recoverySeconds: 0 }), /发现至记录恢复.*>0 秒</);
  for (const status of ["submitted", "archived"] as const) {
    assert.equal(
      runningPeriod(
        rowOf({ ...old, status, discoveredAt: item.discoveredAt, reportedAt: item.reportedAt, archivedAt: null }),
      ),
      null,
    );
  }
});

test("退回后原恢复只在当次提交中，重新提交留空也不沿用前次恢复", () => {
  const previous: Detail["history"][number] = {
    action: "submit",
    role: "operator",
    status: "submitted",
    note: "虚构初报",
    version: 2,
    at: "2026-11-01T09:45:00+08:00",
    recoveredAt: item.recoveredAt,
    recoverySeconds: item.recoverySeconds,
  };
  const returned: Detail = {
    ...item,
    status: "returned",
    recoveredAt: null,
    recoverySeconds: null,
    archivedAt: null,
    elapsedSeconds: null,
    history: [
      previous,
      {
        action: "return",
        role: "reviewer",
        status: "returned",
        note: "虚构退回",
        version: 3,
        at: item.archivedAt ?? "",
      },
    ],
  };
  assert.ok(runningPeriod(rowOf(returned)));
  assert.match(times(returned), /本次恢复时刻.*未记录.*未知/);
  assert.doesNotMatch(times(returned), /09:30:00|1 小时 30 分/);
  const revised: Detail = {
    ...returned,
    status: "submitted",
    version: 4,
    history: [
      ...returned.history,
      {
        ...previous,
        version: 4,
        note: "虚构重提",
        at: "2026-11-01T13:00:00+08:00",
        recoveredAt: null,
        recoverySeconds: null,
      },
    ],
  };
  assert.equal(runningPeriod(rowOf(revised)), null);
  const html = detail(revised);
  assert.match(html, /虚构初报.*09:30:00.*1 小时 30 分 0 秒.*虚构重提.*未记录.*未知/);
  assert.equal(html.match(/09:30:00/g)?.length, 1);
});
