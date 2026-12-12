import { pages } from "../src/app/dashboard/_components/workspace/navigation";
import {
  matchesTrial,
  menuNames,
  roleStations,
  type TrialDraft,
  type TrialEntry,
  type TrialHistory,
  type TrialList,
  type TrialOrganization,
  trialChange,
  trialDraft,
  trialPath,
  validTrial,
  validTrialHistory,
} from "../src/app/dashboard/organization/account-trial-model";
import { saveTrial, verifyTrial } from "../src/app/dashboard/organization/account-trial-write";
import assert from "node:assert/strict";
import test from "node:test";

// 全为虚构编号。账号编号故意只在末位不同，档案故意同名。
const admin = "a".repeat(32);
const target = `${"a".repeat(31)}b`;
const peer = `${"a".repeat(31)}c`;
const root = "S1-ROOT",
  branch = "S1-B",
  group = "S1-G",
  other = "S1-O",
  disabled = "S1-X";
const department = (id: string, parentId: string | null) => ({
  id,
  parentId,
  name: "虚构部门",
  code: id,
  kind: "部门",
  enabled: id !== disabled,
});
const profile = {
  id: "S1-U1",
  name: "虚构人员",
  enabled: true,
  primaryDepartmentId: group,
  otherDepartmentIds: [other],
  roleIds: [],
};
const data: TrialOrganization = {
  stationId: "S1",
  version: 3,
  departments: [
    department(root, null),
    department(branch, root),
    department(group, branch),
    department(other, root),
    department(disabled, branch),
  ],
  users: [profile, { ...profile, id: "S1-U2", enabled: false }],
};
const row: TrialEntry = {
  actorId: target,
  version: 1,
  enabled: true,
  role: "manager",
  stations: ["S1", "S2"],
  binding: { version: 0, profileId: null, departmentIds: [] },
  profileEnabled: null,
  sourceIds: [],
  effectiveStations: ["S1", "S2"],
};
function roster(...accounts: TrialEntry[]): TrialList {
  return { available: true, actorId: admin, stationId: "S1", organizationVersion: data.version, accounts };
}
const link = (departmentIds: string[], profileId: string | null = profile.id): TrialDraft => ({
  kind: "bindings",
  profileId,
  departmentIds,
});
function plan(draft: TrialDraft, initial = row) {
  const result = trialChange(data, roster(initial), initial, draft);
  assert(result && typeof result !== "string");
  return result;
}

const menuPageIds = ["tasks", "daily", "reports"];
const menuList = (entry = row) => ({ ...roster(entry), menuPageIds });
function settings(entry: TrialEntry) {
  const draft = trialDraft(entry, "accounts");
  assert(draft.kind === "accounts");
  return draft;
}
function changeMenu(entry: TrialEntry, hiddenPages: string[]) {
  const change = trialChange(data, menuList(entry), entry, { ...settings(entry), hiddenPages });
  assert(change && typeof change !== "string");
  return change;
}

test("账号菜单只列可选业务页，按服务顺序去重，恢复原选择不升版", () => {
  const business = pages.filter((p) => p.id !== "energy" && p.id !== "organization");
  assert(validTrial({ ...roster(row), menuPageIds: business.map((p) => p.id) }, admin, data));
  assert.equal(menuNames(business.map((p) => p.id)), business.map((p) => p.title).join("、"));
  const change = changeMenu(row, ["daily", "tasks", "daily"]);
  const hiddenPages = ["tasks", "daily"];
  assert.deepEqual(change.body, { version: 1, enabled: true, role: row.role, stations: row.stations, hiddenPages });
  assert.equal(menuNames(change.expected.hiddenPages), "巡检任务、生产日报");
  assert.deepEqual(change.expected, { ...row, version: 2, hiddenPages });
  const saved = change.expected;
  const restored = { ...settings(saved), hiddenPages: ["daily", "tasks"] };
  assert.equal(trialChange(data, menuList(saved), saved, restored), null);
  const cleared = changeMenu(saved, []);
  assert.deepEqual(cleared.body.hiddenPages, []);
  assert(matchesTrial({ ...row, version: 3 }, cleared.expected));
  assert.equal(menuNames(), "无");
});

test("同号换岗原菜单不变时沿用四字段，改菜单可同时换岗，绑定不会清空原选择", () => {
  const saved = { ...row, hiddenPages: ["daily"] };
  const next: TrialDraft = { kind: "accounts", enabled: true, role: "reviewer", stations: ["S1"] };
  const four = { version: 1, enabled: true, role: "reviewer", stations: ["S1"] };
  const cases: [TrialEntry, TrialList][] = [
    [row, roster(row)],
    [row, { ...roster(row), menuPageIds: [] }],
    [saved, menuList(saved)],
  ];
  for (const [entry, list] of cases) {
    const change = trialChange(data, list, entry, { ...settings(entry), ...next });
    assert(change && typeof change !== "string");
    assert.deepEqual(change.body, four);
    assert.deepEqual(change.expected.hiddenPages, entry.hiddenPages);
  }
  const changed = trialChange(data, menuList(saved), saved, { ...next, hiddenPages: ["reports"] });
  assert(changed && typeof changed !== "string");
  assert.deepEqual(changed.body, { ...four, hiddenPages: ["reports"] });
  assert.equal(changed.expected.actorId, target);
  const bound = trialChange(data, menuList(saved), saved, link([]));
  assert(bound && typeof bound !== "string");
  assert(!("hiddenPages" in bound.body));
  assert.deepEqual(bound.expected.hiddenPages, saved.hiddenPages);
});

test("未知菜单、保留入口、重复项、错序与无能力服务不得误写", () => {
  for (const ids of [["energy"], ["organization"], ["unknown"], ["daily", "daily"], null, "tasks"]) {
    assert(!validTrial({ ...roster(row), menuPageIds: ids } as TrialList, admin, data));
    assert(!validTrial(menuList({ ...row, hiddenPages: ids } as TrialEntry), admin, data));
  }
  assert(!validTrial(menuList({ ...row, hiddenPages: ["daily", "tasks"] }), admin, data));
  for (const id of ["organization", "energy", "devices", "unknown"]) {
    assert.equal(typeof trialChange(data, menuList(), row, { ...settings(row), hiddenPages: [id] }), "string");
  }
  assert.equal(typeof trialChange(data, roster(row), row, { ...settings(row), hiddenPages: ["daily"] }), "string");
});

test("历史兼容初版无菜单字段，拒绝同版菜单矛盾和不支持的历史值", () => {
  const current = changeMenu(row, ["tasks"]).expected;
  const latest = { ...current, changedAt: "2026-11-18T02:03:04+08:00" };
  const initial = { ...row, changedAt: null };
  const log = { actorId: target, accounts: [latest, initial], bindings: [] };
  assert(validTrialHistory(log, current, data.version, menuPageIds));
  for (const accounts of [
    [{ ...latest, hiddenPages: undefined }, initial],
    [{ ...latest, hiddenPages: ["daily"] }, initial],
    [latest, { ...initial, hiddenPages: ["organization"] }],
  ]) {
    assert(!validTrialHistory({ ...log, accounts }, current, data.version, menuPageIds));
  }
});

test("写前能力或菜单变化阻止保存，写后回执和重读均须一致，核对不重复写", async (t) => {
  const change = changeMenu(row, ["reports", "tasks"]);
  const fresh = menuList(change.expected);
  const wrong = { ...change.expected, hiddenPages: ["tasks"] };
  const signal = new AbortController().signal;
  let replies: unknown[] = [];
  const writes: unknown[] = [];
  let pending = 0;
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    if (init.method === "PUT") writes.push(JSON.parse(String(init.body)));
    return Response.json(replies.shift());
  });
  const save = () => saveTrial(data, admin, row, change, signal, () => pending++);
  for (const previous of [
    roster(row),
    menuList({ ...row, hiddenPages: ["daily"] }),
    { ...menuList(), menuPageIds: ["tasks"] },
  ]) {
    replies = [previous];
    await assert.rejects(save(), { status: 409 });
  }
  assert.equal(writes.length, 0);
  replies = [menuList(), change.expected, fresh];
  assert.deepEqual(await save(), fresh);
  assert.deepEqual(writes, [change.body]);
  for (const bad of [[wrong], [change.expected, menuList(wrong)], [{ ...change.expected, hiddenPages: undefined }]]) {
    replies = [menuList(), ...bad, fresh];
    await assert.rejects(save(), /未确认/);
    assert.deepEqual(await verifyTrial(data, admin, change, signal), fresh);
  }
  assert.equal(pending, 3);
  assert.equal(writes.length, 4);
});

test("仅本机一站运行员按稳定编号查询，空列表可读，旧服务、错误身份、本人及越站结果不开放", () => {
  assert.equal(trialPath(true, "operator", "S1", admin), "/trial-access");
  for (const path of [
    trialPath(false, "operator", "S1", admin),
    trialPath(true, "operator", "S2", admin),
    trialPath(true, "operator", "S1"),
    trialPath(true, "operator", "S1", "非稳定编号"),
    trialPath(true, "manager", "S1", admin),
    trialPath(true, "reviewer", "S1", admin),
  ])
    assert.equal(path, null);
  assert(validTrial(roster(), admin, data));
  assert(!validTrial(undefined, admin, data));
  for (const patch of [
    { available: false },
    { available: 1 },
    { actorId: peer },
    { stationId: "S2" },
    { organizationVersion: 2 },
    { accounts: [row, row] },
    { accounts: [{ ...row, actorId: admin }] },
    { accounts: [null] },
    { accounts: null },
  ])
    assert(!validTrial({ ...roster(row), ...patch } as TrialList, admin, data));
  for (const patch of [
    { version: 0 },
    { stations: [] },
    { stations: ["S2", "S2"] },
    { role: "operator" },
    { role: "reviewer" },
    { effectiveStations: ["S2"] },
    { enabled: false },
    { binding: { version: 0, profileId: profile.id, departmentIds: [] } },
  ])
    assert(!validTrial(roster({ ...row, ...patch } as TrialEntry), admin, data));
});

test("换岗联动基本站点，停用与恢复只写目标账号全量字段，版本连续且不附带绑定", () => {
  assert.equal(trialChange(data, roster(row), row, trialDraft(row, "accounts")), null);
  const stations = roleStations("reviewer", row.stations);
  assert.deepEqual(stations, ["S1"]);
  assert.deepEqual(roleStations("operator", ["S2"]), ["S1"]);
  assert.deepEqual(roleStations("manager", stations), ["S1"]);
  const next = plan({ kind: "accounts", enabled: false, role: "reviewer", stations });
  assert.equal(next.path, `/trial-access/accounts/${target}`);
  assert.deepEqual(next.body, { version: 1, enabled: false, role: "reviewer", stations: ["S1"] });
  assert.deepEqual(next.expected.effectiveStations, []);
  const restored = plan({ kind: "accounts", enabled: true, stations, role: "reviewer" }, next.expected);
  assert.equal(restored.expected.version, 3);
  assert.deepEqual(restored.expected.effectiveStations, ["S1"]);
  assert.deepEqual(restored.expected.binding, row.binding);
  for (const invalid of [[], ["S2"], ["S1", "S2"]])
    assert.equal(
      typeof trialChange(data, roster(row), row, {
        kind: "accounts",
        enabled: true,
        role: "operator",
        stations: invalid,
      }),
      "string",
    );
});

test("主职、兼职和上级取并集，撤销一个来源保留另一个，空集与解绑分别记版本", () => {
  const first = plan(link([root, other, group, branch]));
  const sorted = [root, other, group, branch].sort();
  assert.deepEqual(first.body, {
    version: 0,
    accountVersion: 1,
    organizationVersion: 3,
    profileId: profile.id,
    departmentIds: sorted,
  });
  assert.equal(first.path, `/trial-access/bindings/${target}`);
  assert.deepEqual(first.expected.sourceIds, sorted);
  const single = plan(link([other]), first.expected).expected;
  assert.deepEqual(single.sourceIds, [other]);
  assert.deepEqual(single.effectiveStations, row.stations);
  const empty = plan(link([]), single).expected;
  assert.equal(empty.binding.profileId, profile.id);
  assert.deepEqual(empty.effectiveStations, ["S2"]);
  const unbound = plan(link([], null), empty);
  assert.deepEqual(unbound.body, {
    version: 3,
    accountVersion: 1,
    organizationVersion: 3,
    profileId: null,
    departmentIds: [],
  });
  assert.deepEqual(unbound.expected.binding, { version: 4, profileId: null, departmentIds: [] });
  assert.deepEqual(unbound.expected.effectiveStations, row.stations);
});

test("同名档案按编号处理，停用档案无有效站点，已占用、重复、停用和跨站选择均不可写", () => {
  const inactive = plan(link([other], "S1-U2")).expected;
  assert.equal(inactive.profileEnabled, false);
  assert.deepEqual(inactive.effectiveStations, []);
  const taken = { ...inactive, actorId: peer };
  const previous = roster(row, taken);
  assert(!validTrial(roster(inactive, taken), admin, data));
  for (const draft of [
    link([other], "S1-U2"),
    link([disabled]),
    link([group, group]),
    link(["S2-G"]),
    link([], "S2-U1"),
    link([other], null),
    link([], "虚构人员"),
  ])
    assert.equal(typeof trialChange(data, previous, row, draft), "string");
  assert.equal(typeof trialChange(data, previous, { ...row, version: 2 }, link([branch])), "string");
  const restricted = plan({ kind: "accounts", enabled: true, role: "manager", stations: ["S2"] }).expected;
  const changed = plan(link([root]), restricted).expected;
  assert.deepEqual(changed.sourceIds, [root]);
  assert.deepEqual(changed.effectiveStations, ["S2"]);
});

test("回执逐项核对，账号和绑定历史按版本校验，兼容旧库未知时间", () => {
  const linked = plan(link([root])).expected;
  const final = plan(link([], null), linked).expected;
  const at = "2026-11-18T02:03:04+08:00";
  const history: TrialHistory = {
    actorId: target,
    accounts: [{ ...row, changedAt: null }],
    bindings: [final.binding, linked.binding].map((binding) => ({ ...binding, changedAt: at, organizationVersion: 3 })),
  };
  assert(validTrialHistory(history, final, 3));
  assert(validTrialHistory({ ...history, bindings: [] }, row, 3));
  for (const bad of [
    { actorId: peer },
    { accounts: [] },
    { accounts: [{ ...row, actorId: peer, changedAt: null }] },
    { bindings: history.bindings.slice().reverse() },
    { bindings: [{ ...history.bindings[0], organizationVersion: 4 }, history.bindings[1]] },
  ])
    assert(!validTrialHistory({ ...history, ...bad }, final, 3));
  for (const bad of [
    { actorId: peer },
    { version: 2 },
    { role: "operator" as const },
    { binding: row.binding },
    { enabled: false },
    { sourceIds: [] },
    { effectiveStations: ["S1"] },
    { profileEnabled: false },
  ])
    assert(!matchesTrial({ ...linked, ...bad }, linked));
});

test("提交前重读核版，写后再读确认，同版矛盾和中断仅能只读核对", async (t) => {
  const change = plan(link([other]));
  const calls: string[] = [];
  const signal = new AbortController().signal;
  let pending = false;
  const send = () =>
    saveTrial(data, admin, row, change, signal, () => {
      pending = true;
    });
  const fresh = roster(change.expected);
  let replies: unknown[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    calls.push(String(init.method));
    if (init.method === "PUT") {
      assert.equal(url.endsWith(change.path), true);
      assert.deepEqual(JSON.parse(String(init.body)), change.body);
    }
    const next = replies.shift();
    if (next instanceof Error) throw next;
    return next instanceof Response ? next : Response.json(next);
  });
  replies = [roster(row), change.expected, fresh];
  assert.deepEqual(await send(), fresh);
  assert.deepEqual(calls, ["GET", "PUT", "GET"]);
  assert(!pending);
  for (const invalid of [
    [roster(row), { ...change.expected, actorId: peer }],
    [roster(row), new Error("中断")],
    [roster(row), change.expected, roster(row)],
    [roster(row), change.expected, { ...fresh, organizationVersion: 4 }],
  ]) {
    pending = false;
    replies = [...invalid, fresh];
    const start = calls.length;
    await assert.rejects(send(), /未确认/);
    assert(pending);
    assert.deepEqual(await verifyTrial(data, admin, change, signal), fresh);
    assert.equal(calls.slice(start).filter((method) => method === "PUT").length, 1);
  }
  pending = false;
  const start = calls.length;
  replies = [fresh];
  await assert.rejects(send(), { status: 409 });
  assert.deepEqual(calls.slice(start), ["GET"]);
  for (const status of [400, 403, 404, 409]) {
    replies = [roster(row), Response.json({ error: "虚构拒绝" }, { status })];
    await assert.rejects(send(), { status });
    assert(!pending);
  }
});
