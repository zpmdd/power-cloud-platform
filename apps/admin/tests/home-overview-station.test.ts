import { businessHref } from "../src/app/dashboard/_components/workspace/business";
import {
  overviewOperationsHref,
  requestOverviewStation,
  takeOverviewStation,
} from "../src/app/dashboard/assets/overview-station";
import assert from "node:assert/strict";
import test from "node:test";

test("虚构电站从首页浮卡进入运维中心，本站选择只使用一次", () => {
  const station = { id: "example", name: "虚构示例电站", capacityMW: 3 };
  const stations = [station];
  assert.equal(overviewOperationsHref, `${businessHref("operations")}?from=station-card`);
  requestOverviewStation(stations, station.id);
  assert.equal(takeOverviewStation(stations, station.id, overviewOperationsHref), true);
  assert.equal(takeOverviewStation(stations, station.id, overviewOperationsHref), false);
});
