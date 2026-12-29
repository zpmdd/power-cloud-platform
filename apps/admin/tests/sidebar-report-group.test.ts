import { expandPath, sidebarSections } from "../src/app/dashboard/_components/sidebar/sidebar-sections";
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

test("持证情况统计定位到报表组，手动浏览安全管理不再联动关闭其他目录", () => {
  const path = businessHref("certificate-statistics");
  const state = { ...visit(initialWorkspace, path), path };
  const view = visibleWorkspace(state, workspacePages, {});
  const { parents } = sidebarSections(workspaceDefaults, view.current);
  const reports = "work-production-reports";
  const safety = "work-production-safety";
  const active = expandPath([], parents);
  assert.deepEqual(active, ["root-production", reports]);
  const opened = [...active, safety];
  const closed = opened.filter((id) => id !== reports);
  assert.deepEqual(expandPath(opened, parents), opened);
  assert.deepEqual(expandPath(closed, parents), ["root-production", safety, reports]);
  assert.deepEqual(closed, ["root-production", safety]);
  assert.deepEqual(view.tabs, [homeHref, path]);
  assert.equal(view.current?.url, path);
});
