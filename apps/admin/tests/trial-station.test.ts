import { capacity, type SiteProfile } from "../src/app/dashboard/stations/profile";
import {
  authorizedProfile,
  confirmedTrial,
  createdTrial,
  profileAccess,
  savedProfile,
  type TrialProfile,
  trialAccess,
  trialCatalog,
  trialFields,
  trialRequest,
} from "../src/app/dashboard/stations/trial-station";
import assert from "node:assert/strict";
import test from "node:test";

const primary = { id: "S1", name: "一站（虚构）", capacityMW: 48 };
const original: SiteProfile = {
  stationId: primary.id,
  name: primary.name,
  capacityMW: primary.capacityMW,
  deviceCount: 8,
  energyType: "光伏",
  project: "示例一部（虚构）",
  owner: "业主（虚构）",
  ownerAlias: "业主甲（虚构）",
  description: "演练示例",
  constructionDate: "未提供",
  gridDate: "未提供",
  operationDate: "未提供",
  version: 1,
  status: "active",
  role: "seed",
  at: "2028-01-01T00:00:00+08:00",
};
const trial: TrialProfile = {
  ...original,
  stationId: "T0123456789ab",
  name: "测试站·星河（虚构）",
  capacityMW: 0.001,
  projectId: "PROJECT-S1",
  role: "operator",
  trial: true,
};
const active = { id: trial.stationId, name: trial.name, capacityMW: trial.capacityMW, trial: true };
const disabled: TrialProfile = { ...trial, version: 2, status: "inactive" };
const fields = { name: "星河", capacityMW: 0.001, projectMode: "shared" as const };
const draft = { name: " 星河 ", capacity: "0.001", projectMode: "shared" };

test("一站演示运行员管理测试站，预置站和账号的原档案权限保持不变", () => {
  for (const role of ["operator", "reviewer", "manager"] as const) {
    const operator = role === "operator";
    assert.equal(trialAccess(false, "S1", role), operator ? "edit" : "read");
    assert.equal(trialAccess(true, "S1", role), "hidden");
    for (const id of ["S2", trial.stationId]) assert.equal(trialAccess(false, id, role), "hidden");
    for (const local of [true, false]) {
      assert.equal(profileAccess(local, "S1", role, original, false), operator ? "full" : "read");
      assert.equal(profileAccess(local, "S1", role, disabled, true), !local && operator ? "full" : "read");
      assert.equal(profileAccess(local, "S1", role, original, true), "read");
    }
    assert.equal(profileAccess(false, trial.stationId, role, trial, false), operator ? "details" : "read");
    assert.equal(profileAccess(false, "S1", role, trial, false), operator ? "details" : "read");
    assert.equal(profileAccess(false, trial.stationId, role, disabled, true), "read");
    assert.equal(profileAccess(false, "S1", role, disabled, false), "read");
  }
});

test("显式选择项目部，名称去空白，容量边界与页面显示一致", () => {
  assert.deepEqual(trialFields(draft, []), fields);
  assert.equal(capacity(0.001), "0.001");
  const name = "光".repeat(36);
  assert.deepEqual(trialFields({ name, capacity: "10000", projectMode: "own" }, []), {
    name,
    capacityMW: 10000,
    projectMode: "own",
  });
  for (const invalid of [" ", "甲\n乙", "已有虚构", `${name}光`])
    assert.equal(typeof trialFields({ ...draft, name: invalid }, []), "string");
  for (const amount of ["", "0", "-1", "1e2", "NaN", "0.0001", "10000.001"])
    assert.equal(typeof trialFields({ ...draft, capacity: amount }, []), "string");
  for (const projectMode of ["", "other"]) assert.equal(typeof trialFields({ ...draft, projectMode }, []), "string");
  for (const existing of [trial, disabled]) assert.equal(typeof trialFields(draft, [existing]), "string");
});

test("重试复用原请求号和全部内容，能核对期间已停用的当前版本", () => {
  const first = trialRequest(fields);
  assert.match(first.requestId, /^[a-zA-Z0-9_-]{16,80}$/);
  assert.notEqual(trialRequest(fields).requestId, first.requestId);
  assert.deepEqual(trialRequest({ name: "其他", capacityMW: 50, projectMode: "own" }, first), first);
  assert.equal(createdTrial(trial, first, [], false), true);
  assert.equal(createdTrial(disabled, first, [], false), false);
  assert.equal(createdTrial(disabled, first, [], true), true);
  assert.equal(createdTrial(trial, first, [trial], true), false);
});

test("拒绝预置站、错站、错项目、错容量、错版本及不完整的建站回执", () => {
  const shared = trialRequest(fields);
  const own = trialRequest({ ...fields, projectMode: "own" });
  const separate = { ...trial, projectId: `PROJECT-${trial.stationId}`, project: "独立项目部（虚构）" };
  assert.equal(createdTrial(separate, own, [], false), true);
  assert.equal(createdTrial(trial, own, [], true), false);
  for (const response of [
    null,
    original,
    separate,
    { ...trial, stationId: "S2" },
    { ...trial, name: "测试站·别处（虚构）" },
    { ...trial, projectId: "PROJECT-S2" },
    { ...trial, capacityMW: 1 },
    { ...trial, status: "inactive" },
    { ...trial, version: 0 },
    { ...trial, ownerAlias: undefined },
    { ...trial, trial: false },
  ])
    assert.equal(createdTrial(response, shared, [], true), false);
});

test("建站后重读试验台，拒绝格式正确但站号不符、旧版或同版矛盾的回执", () => {
  const other = { ...trial, stationId: "Tabcdef123456" };
  assert.equal(confirmedTrial(trial, [trial]), trial);
  assert.equal(confirmedTrial(trial, [disabled]), disabled);
  assert.equal(confirmedTrial(other, [trial]), undefined);
  assert.equal(confirmedTrial(disabled, [trial]), undefined);
  assert.equal(confirmedTrial(trial, [trial, other]), undefined);
  assert.equal(confirmedTrial(trial, [{ ...trial, description: "不同说明" }]), undefined);
  assert.equal(confirmedTrial(trial, [{ ...trial, projectId: `PROJECT-${trial.stationId}` }]), undefined);
  assert.equal(createdTrial({ ...trial, requestId: "other" }, trialRequest(fields), [], false), false);
});

test("试验台包含停用站，普通卡片仅接受同一启用站或旧预置站", () => {
  assert.deepEqual(trialCatalog([], [primary]), []);
  assert.deepEqual(trialCatalog([disabled], [primary]), [disabled]);
  assert.deepEqual(trialCatalog([trial], [primary, active]), [trial]);
  assert.equal(authorizedProfile(primary, original), true);
  assert.equal(authorizedProfile(primary, trial), false);
  assert.equal(authorizedProfile(active, disabled), false);
  assert.equal(authorizedProfile(active, { ...trial, trial: undefined }), false);
  assert.equal(authorizedProfile({ id: active.id, name: active.name, capacityMW: active.capacityMW }, trial), false);
});

test("拒绝格式错误、重复、缺站、停用残留和授权未同步的清单", () => {
  for (const broken of [null, {}, [original], [null], [trial, trial], [disabled], []])
    assert.equal(trialCatalog(broken, [primary, active]), undefined);
  assert.equal(trialCatalog([trial], [primary]), undefined);
  assert.equal(trialCatalog([trial], [primary, active, active]), undefined);
  assert.equal(trialCatalog([trial], [primary, { ...active, capacityMW: 1 }]), undefined);
  assert.equal(trialCatalog([disabled, { ...disabled, stationId: "Tabcdef123456" }], [primary]), undefined);
});

test("修改、停用和恢复只接受本站项目、下一版本和本次内容，保留旧档案保存", () => {
  const body = {
    version: 1,
    status: "inactive" as const,
    ownerAlias: trial.ownerAlias,
    description: trial.description,
  };
  assert.equal(savedProfile(trial, body, disabled), true);
  assert.equal(savedProfile(original, body, { ...original, status: "inactive", version: 2, role: "operator" }), true);
  assert.equal(savedProfile(disabled, { ...body, status: "active", version: 2 }, { ...trial, version: 3 }), true);
  for (const change of [
    { version: 1 },
    { version: 3 },
    { stationId: "Tabcdef123456" },
    { name: "测试站·其他（虚构）" },
    { projectId: `PROJECT-${trial.stationId}` },
    { project: "另一部（虚构）" },
    { capacityMW: 2 },
    { ownerAlias: "另一别名" },
    { description: "旧说明" },
    { status: "active" as const },
  ])
    assert.equal(savedProfile(trial, body, { ...disabled, ...change }), false);
});
