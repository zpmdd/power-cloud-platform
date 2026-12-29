import {
  type DraftScope,
  readStationDraft,
  savedChoice,
  savedRange,
  stationDraftInput,
  stationReceipt,
  toggleMatches,
  verifiedReadback,
} from "../src/app/dashboard/organization/station-draft";
import assert from "node:assert/strict";
import test from "node:test";

const scope: DraftScope = {
  stationId: "虚构本站",
  departmentId: "虚构本站-甲",
  organizationVersion: 6,
  candidateStationIds: ["虚构本站", "虚构候选甲", "虚构候选乙"],
};
const initial = { ...scope, fictional: true, applied: false, version: 0, savedAt: null, draft: null, partial: false };
const savedAt = "2026-01-02T09:00:00+08:00";

test("虚构部门从无记录到空首版，回执与重读均对应独立版次", () => {
  const first = readStationDraft(initial, scope);
  assert.ok(first);
  assert.equal(savedRange(first), "无记录 · 尚未保存");
  const input = stationDraftInput(first, []);
  assert.deepEqual(input, {
    organizationVersion: 6,
    version: 0,
    coveredStationIds: scope.candidateStationIds,
    stationIds: [],
  });
  assert.ok(input);
  const draft = { coveredStationIds: scope.candidateStationIds, stationIds: [] };
  const stored = { ...initial, version: 1, savedAt, draft };
  const receipt = stationReceipt(stored, scope, input);
  const current = readStationDraft(
    { ...stored, draft: { ...draft, coveredStationIds: [...draft.coveredStationIds].reverse() } },
    scope,
  );
  assert.ok(receipt && current && verifiedReadback(receipt, current));
  assert.equal(savedRange(current), "已覆盖 3 站 · 已保存为空");
  assert.equal(savedChoice(current, scope.stationId), "已存未选");
});

test("虚构目录按命中行全选与取消，保留筛选外选择并按全部候选拟定下一版", () => {
  const current = readStationDraft(
    {
      ...initial,
      version: 3,
      savedAt,
      draft: { coveredStationIds: ["虚构本站", "虚构候选甲"], stationIds: ["虚构本站"] },
    },
    scope,
  );
  assert.ok(current?.draft);
  assert.equal(savedChoice(current, "虚构候选乙"), "上版未提供");
  const matched = ["虚构候选甲", "虚构候选乙"];
  const selected = toggleMatches(current.draft.stationIds, matched);
  assert.deepEqual(selected, scope.candidateStationIds);
  assert.deepEqual(toggleMatches(selected, matched), ["虚构本站"]);
  assert.deepEqual(stationDraftInput(current, selected.slice(0, 2)), {
    organizationVersion: 6,
    version: 3,
    coveredStationIds: scope.candidateStationIds,
    stationIds: ["虚构本站", "虚构候选甲"],
  });
});

test("同一虚构站的两个部门各读本部门存档，切回展示最新一版", () => {
  const other = { ...scope, departmentId: "虚构本站-乙" };
  const saved = {
    ...initial,
    version: 2,
    savedAt,
    draft: { coveredStationIds: scope.candidateStationIds, stationIds: [scope.stationId] },
  };
  const first = readStationDraft(saved, scope);
  const second = readStationDraft({ ...initial, ...other }, other);
  const back = readStationDraft(
    { ...saved, version: 3, savedAt: "2026-01-02T10:00:00+08:00", draft: { ...saved.draft, stationIds: [] } },
    scope,
  );
  assert.ok(first && second && back);
  assert.equal(savedChoice(first, scope.stationId), "已存选中");
  assert.equal(savedChoice(second, scope.stationId), "无记录");
  assert.equal(savedChoice(back, scope.stationId), "已存未选");
  assert.equal(back.version, 3);
});
