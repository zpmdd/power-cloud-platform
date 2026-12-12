import { reportSites, selectReportOwner } from "../src/app/dashboard/_components/report-selection";
import assert from "node:assert/strict";
import test from "node:test";

const sites = [
  { id: "S1", name: "示例一站（虚构）", owner: "示例业主（虚构）", capacityMW: 12 },
  { id: "S2", name: "示例二站（虚构）", owner: "示例业主（虚构）二部", capacityMW: 18 },
  { id: "S3", name: "示例三站（虚构）", owner: "示例业主（虚构）", capacityMW: 24 },
];

test("按业主全名限制统计站点，同前缀的另一业主不入选", () => {
  const initial = { owner: null, stationId: "S3" };
  assert.deepEqual(reportSites(sites, sites[0].owner), [sites[0], sites[2]]);
  assert.equal(selectReportOwner(sites, initial, sites[0].owner).stationId, "S3");
  const other = selectReportOwner(sites, initial, sites[1].owner);
  assert.equal(other.stationId, "S2");
  assert.equal(selectReportOwner(sites, other, null).stationId, "S2");
  assert.equal(initial.stationId, "S3");
});

test("未匹配业主、站点撤权及空范围都不提供可用的旧站号", () => {
  const initial = { owner: sites[1].owner, stationId: "S2" };
  assert.deepEqual(reportSites([sites[0]], initial.owner), []);
  assert.equal(selectReportOwner([sites[0]], initial, initial.owner).stationId, "");
  assert.equal(selectReportOwner([], initial, null).stationId, "");
});
