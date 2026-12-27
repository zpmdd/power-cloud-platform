import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import {
  type BranchName,
  branchNames,
  branchNamesPath,
  matchesBranchChange,
  matchesBranchHistory,
} from "../src/app/dashboard/assets/plant-branch-names";
import { PlantBranch } from "../src/app/dashboard/assets/plant-directory";
import { type PlantNode, targetKey } from "../src/app/dashboard/assets/plant-nodes";
import assert from "node:assert/strict";
import test from "node:test";

function example(lineName: string): BranchName {
  return {
    stationId: "demo",
    id: `虚构分支-${lineName}`,
    path: { kind: "collector", lineName, arrayName: "虚构方阵" },
    originalName: "虚构方阵",
    displayName: "虚构方阵",
    previousDisplayName: null,
    version: 0,
    reason: null,
    role: null,
    at: null,
  };
}

const first = example("虚构甲线");
const next: BranchName = {
  ...first,
  version: 1,
  displayName: "虚构示范区",
  previousDisplayName: first.displayName,
  role: "operator",
  reason: "补充虚构目录说明",
  at: "2026-01-02T10:00:00+08:00",
};

test("虚构同名方阵按原线路分别显示，编辑入口保留本行原路径和原名", () => {
  const rows = [next, example("虚构乙线")];
  const nodes: PlantNode[] = rows.map((row) => ({
    key: targetKey(row.path),
    preset: row.path,
    areaId: row.stationId,
    name: row.originalName,
    members: [`虚构成员-${row.id}`],
    children: [],
  }));
  const byKey = branchNames("demo", nodes, rows);
  assert.ok(byKey);
  assert.equal(byKey.get(nodes[1].key)?.displayName, "虚构方阵");
  const html = renderToStaticMarkup(
    createElement(PlantBranch, {
      node: nodes[0],
      selected: nodes[1].key,
      choose: () => undefined,
      viewMembers: () => undefined,
      names: { byKey, editable: true, open: () => undefined },
    }),
  );
  assert.match(html, /虚构示范区/);
  assert.match(html, /原名 · 虚构方阵/);
  assert.match(html, /编辑显示名与查看历史 · 厂区 \/ 集电线路「虚构甲线」 \/ 方阵「虚构方阵」/);
  const query = new URLSearchParams(branchNamesPath("demo", next.path).split("?")[1]);
  assert.deepEqual(Object.fromEntries(query), { view: "history", ...first.path });
});

test("虚构分支按同号原路径核对两次显示名与倒序历史", () => {
  const latest: BranchName = {
    ...next,
    version: 2,
    previousDisplayName: next.displayName,
    displayName: "虚构示范方阵",
    reason: "明确方阵类别",
    at: "2026-01-03T10:00:00+08:00",
  };
  assert.ok(matchesBranchHistory([], first));
  assert.ok(matchesBranchChange(latest, next, "虚构示范方阵", "明确方阵类别"));
  assert.ok(matchesBranchHistory([latest, next], latest));
});
