import {
  foldedSiblingAfterOpen,
  sidebarRows,
  sidebarSections,
} from "../src/app/dashboard/_components/sidebar/sidebar-sections";
import { businessHref, homeHref } from "../src/app/dashboard/_components/workspace/business";
import { visibleWorkspace } from "../src/app/dashboard/_components/workspace/menu-apply";
import {
  initialWorkspace,
  visit,
  workspaceDefaults,
  workspacePages,
} from "../src/app/dashboard/_components/workspace/navigation";
import assert from "node:assert/strict";
import test from "node:test";

test("持证情况统计展开再收起安全管理，原报表组保持收起直至手动重开", () => {
  const path = businessHref("certificate-statistics");
  const state = { ...visit(initialWorkspace, path), path };
  const { current } = visibleWorkspace(state, workspacePages, {});
  const { groups } = sidebarSections(workspaceDefaults, current);
  const reports = "work-production-reports";
  const safety = "work-production-safety";
  const expanded = ["work-production-power", reports];
  const before = sidebarRows(groups, current, state.folded, expanded);
  assert.ok(before.some((row) => row.id === reports && row.active && row.open));

  const sibling = foldedSiblingAfterOpen(before, safety);
  const withSafety = [...expanded, safety];
  const opened = sidebarRows(groups, current, state.folded, withSafety, sibling);
  assert.ok(opened.some((row) => row.id === safety && row.open && !row.active));
  assert.ok(opened.some((row) => row.id === reports && !row.open && row.active));
  assert.ok(opened.some((row) => row.id === "work-production-power" && row.open));

  const folded = [safety];
  const closed = sidebarRows(groups, current, folded, withSafety, sibling);
  assert.ok(closed.some((row) => row.id === safety && !row.open));
  assert.ok(closed.some((row) => row.id === reports && !row.open && row.active));
  const view = visibleWorkspace({ ...state, folded }, workspacePages, {});
  assert.equal(view.current?.url, path);
  assert.deepEqual(view.tabs, [homeHref, path]);
  const reopened = sidebarRows(groups, current, folded, withSafety, foldedSiblingAfterOpen(closed, reports, sibling));
  assert.ok(reopened.some((row) => row.id === reports && row.active && row.open));
});
