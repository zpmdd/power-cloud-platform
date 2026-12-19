import {
  firstRecovery,
  instant,
  localTimeText,
  runningPeriod,
  secondsSinceDiscovery,
} from "../src/app/dashboard/defects/elapsed";
import assert from "node:assert/strict";
import test from "node:test";

const item = {
  status: "reported",
  discoveredAt: "2024-02-29T23:59:55+08:00",
  reportedAt: "2024-02-29T15:59:58Z",
} as const;

test("缺陷时间按明确偏移比较，东八区月末、UTC 与负偏移表示同一时刻", () => {
  const start = Date.UTC(2024, 1, 29, 15, 59, 55);
  for (const value of [item.discoveredAt, "2024-02-29T15:59:55Z", "2024-02-29 10:59:55-05:00"]) {
    assert.equal(instant(value), start);
  }
  assert.equal(instant("2024-03-01T00:00+08:00"), start + 5000);
  assert.equal(instant("2024-03-01T00:00:00.123456+08:00"), start + 5123);
});

test("发现时刻进位到下个整秒，日期显示采用固定东八区", () => {
  const end = Date.UTC(2024, 1, 29, 16);
  assert.equal(firstRecovery("2024-02-29T15:59:59.000001Z"), end);
  assert.equal(firstRecovery("2024-03-01T08:00:00+16:00"), end);
  assert.equal(firstRecovery("2024-02-29T15:59:59.000000Z"), end - 1000);
  assert.equal(firstRecovery("2024-02-29T23:59:59"), null);
  assert.equal(localTimeText("1991-06-30T15:59:59.999999Z"), "1991-06-30 23:59:59");
  assert.equal(localTimeText("0001-01-01T00:00+09:00"), null);
  assert.equal(localTimeText("9999-12-31T16:00Z"), null);
});

test("本机时钟区分同毫秒内的旧记录，不提前跨秒计时", () => {
  const discoveredAt = "2024-02-29T15:59:58.000001Z";
  const reportedAt = "2024-02-29T15:59:58.000002Z";
  const period = runningPeriod({ ...item, discoveredAt, reportedAt });
  assert.ok(period);
  const now = Date.UTC(2024, 1, 29, 15, 59, 58);
  assert.equal(secondsSinceDiscovery(period, now), null);
  assert.equal(secondsSinceDiscovery(period, now + 1000), 0);
  assert.equal(secondsSinceDiscovery(period, now + 1001), 1);
  assert.equal(runningPeriod({ ...item, discoveredAt: reportedAt, reportedAt: discoveredAt }), null);
});

test("不推断缺失的时区和无效日期，发现晚于报缺时不显示当前估算", () => {
  for (const value of [
    null,
    undefined,
    "",
    "2024-02-29T12:00",
    "2023-02-29T12:00Z",
    "2024-02-30T23:59:55+08:00",
    "2024-01-01T24:00:00Z",
    "2024-02-29T23:50:12+12:60",
    "2024-02-29T23:00:00+24:00",
    "无效",
  ]) {
    assert.equal(instant(value), null);
    assert.equal(runningPeriod({ ...item, discoveredAt: value }), null);
  }
  assert.equal(runningPeriod({ ...item, reportedAt: "2024-02-29T23:59:50+08:00" }), null);
  assert.equal(runningPeriod({ ...item, reportedAt: "2024-02-29T23:59:58" }), null);
});

test("退回后以原始发现时刻为起点，跳时直接重算，本机早于报缺时不显示负数", () => {
  const now = Date.UTC(2024, 1, 29, 16);
  for (const status of ["reported", "returned"] as const) {
    const period = runningPeriod({ ...item, status });
    assert.ok(period);
    assert.equal(secondsSinceDiscovery(period, now - 3000), null);
    assert.equal(secondsSinceDiscovery(period, Number.NaN), null);
    assert.equal(secondsSinceDiscovery(period, now - 2000), 3);
    assert.equal(secondsSinceDiscovery(period, now + 999), 5);
    assert.equal(secondsSinceDiscovery(period, now + 86400000), 86405);
  }
  const same = runningPeriod({ ...item, reportedAt: item.discoveredAt });
  assert.ok(same);
  assert.equal(secondsSinceDiscovery(same, same.start), 0);
});

test("待审、归档或已有恢复记录均停表，留空不等于仍在故障", () => {
  for (const status of ["submitted", "archived"] as const) {
    assert.equal(runningPeriod({ ...item, status }), null);
    assert.equal(runningPeriod({ ...item, status, recoverySeconds: 0, recoveredAt: item.discoveredAt }), null);
  }
  assert.equal(runningPeriod({ ...item, archivedAt: item.reportedAt }), null);
  assert.equal(runningPeriod({ ...item, recoverySeconds: 0 }), null);
  assert.equal(runningPeriod({ ...item, recoveredAt: item.discoveredAt }), null);
});
