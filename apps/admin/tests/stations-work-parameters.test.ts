import {
  capacityCell,
  defaultFilters,
  matches,
  moduleCountCell,
  parameterDraft,
  parseParameters,
  type SiteProfile,
} from "../src/app/dashboard/stations/profile";
import { savedProfile } from "../src/app/dashboard/stations/trial-station";
import assert from "node:assert/strict";
import test from "node:test";

const site = { id: "demo", name: "参数示例站（虚构）", capacityMW: 20 };
const profile: SiteProfile = {
  stationId: site.id,
  name: site.name,
  capacityMW: site.capacityMW,
  approvedMW: 21,
  connectedMW: 17,
  deviceCount: 3,
  energyType: "光伏",
  owner: "示例业主（虚构）",
  ownerAlias: "示例甲（虚构）",
  description: "虚构档案",
  project: "示例项目（虚构）",
  constructionDate: "未提供",
  gridDate: "未提供",
  operationDate: "未提供",
  status: "active",
  role: "seed",
  at: "2026-01-01T00:00:00+08:00",
  version: 1,
};

test("虚构档案只修改站级参数，按原站版本核对回执并按地址和实际容量查询", () => {
  const before = { ...profile, address: null, actualMW: null, pvModuleCount: null };
  const fields = parseParameters({ address: " 示例描述（虚构） ", actualMW: "18.125", pvModuleCount: "22" });
  assert.deepEqual(fields, { address: "示例描述（虚构）", actualMW: 18.125, pvModuleCount: 22 });
  const body = {
    version: 1,
    ownerAlias: profile.ownerAlias,
    description: profile.description,
    status: profile.status,
    ...fields,
  };
  const after = { ...before, ...fields, version: 2, role: "operator" as const };
  assert.ok(savedProfile(before, body, after));
  for (const keyword of ["示例描述", "18.125"])
    assert.ok(matches(site, after, { ...defaultFilters, keyword }, "table"));
  assert.equal(moduleCountCell(after.pvModuleCount), "22");
});

test("旧档案留空，已登记的零值可以原样回读", () => {
  assert.equal(parameterDraft(profile), null);
  const draft = parameterDraft({ ...profile, address: null, actualMW: 0, pvModuleCount: 0 });
  assert.deepEqual(draft, { address: "", actualMW: "0", pvModuleCount: "0" });
  assert.deepEqual(parseParameters(draft), { address: null, actualMW: 0, pvModuleCount: 0 });
  assert.equal(capacityCell(0), "0.000");
  assert.equal(moduleCountCell(0), "0");
});
