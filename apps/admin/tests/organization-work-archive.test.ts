import {
  type ArchiveEvent,
  archivePath,
  archivePathLabel,
  archiveReasons,
  catalogRows,
  readArchiveHistory,
  readArchiveReceipt,
  validArchiveCatalog,
  verifiedArchive,
} from "../src/app/dashboard/organization/catalog-archive-model";
import type { Directory, ProfileRole } from "../src/app/dashboard/organization/organization";
import assert from "node:assert/strict";
import test from "node:test";

const stationId = "DEMO";
const root = { id: "DEMO-ROOT", parentId: null, name: "虚构中心", kind: "部门", code: "ROOT", enabled: true };
const leaf = { ...root, id: "DEMO-TEAM", parentId: root.id, name: "虚构一组", code: "TEAM", enabled: false };
const other = { ...leaf, id: "DEMO-OTHER", name: "虚构二组", code: "OTHER" };
const entry: ProfileRole = {
  id: "DEMO-R",
  name: "虚构自建目录项",
  code: "SAMPLE",
  createdAt: "2026-03-10T12:00:00+08:00",
  catalogOnly: true,
  displayOrder: null,
  scope: "CUSTOM",
  departmentIds: [],
  assignable: false,
  permissions: [],
};
const status = { archived: false, lastVersion: null, blockedBy: [] };
const data: Directory = {
  stationId,
  version: 6,
  fictional: true,
  ownerDepartmentId: root.id,
  departments: [root, leaf, other],
  roles: [entry],
  users: [],
  menus: [],
  baseline: { departmentIds: [], roleIds: [], userIds: [] },
  draft: null,
  savedAt: null,
  preview: { version: 6, users: [], counts: { added: 0, removed: 0, changed: 0, unchanged: 0 }, departmentSources: {} },
  catalogArchive: {
    supported: true,
    departments: [
      { ...status, id: root.id, blockedBy: ["根部门"] },
      { ...status, id: leaf.id, archived: true, lastVersion: 5 },
      { ...status, id: other.id, blockedBy: ["已有部门电站草案（含已存为空）"] },
    ],
    roles: [{ ...status, id: entry.id }],
  },
};

test("虚构目录按编号分列，停用项可在现行，留档项仍能解释上级路径", () => {
  assert.ok(validArchiveCatalog(data));
  assert.deepEqual(catalogRows(data, "departments"), [root, other]);
  assert.deepEqual(catalogRows(data, "departments", true), [leaf]);
  assert.equal(archivePathLabel(archivePath(data, { group: "departments", id: leaf.id })), "虚构中心（DEMO-ROOT）");
  assert.deepEqual(archiveReasons(data, { group: "departments", id: other.id }), ["已有部门电站草案（含已存为空）"]);
});

test("虚构部门的原号历史保留当时路径及原因，当前路径另读", () => {
  const target = { group: "departments", id: leaf.id } as const;
  const event: ArchiveEvent = {
    ...target,
    version: 5,
    action: "archive",
    reason: "虚构分组整理",
    at: "2026-03-11T10:00:00+08:00",
    item: leaf,
    parentPath: [{ id: root.id, name: "虚构旧中心" }],
  };
  const records = readArchiveHistory(
    { ...target, stationId, fictional: true, applied: false, version: 6, events: [event] },
    data,
    target,
  );
  assert.ok(records);
  assert.equal(archivePathLabel(records[0].parentPath), "虚构旧中心（DEMO-ROOT）");
  assert.equal(records[0].reason, "虚构分组整理");
});

test("虚构目录角色的既有回执、现版和同号记录按组织版次核对原值", () => {
  const target = { group: "roles", id: entry.id } as const;
  const event: ArchiveEvent = {
    ...target,
    version: 7,
    action: "archive",
    reason: "虚构目录整理",
    at: "2026-03-12T12:00:00+08:00",
    item: entry,
    parentPath: [],
  };
  const snapshot = {
    ...data,
    version: 7,
    applied: false,
    preview: { ...data.preview, stationId, applied: false, version: 7 },
    catalogArchive: {
      supported: true as const,
      departments: data.catalogArchive?.departments ?? [],
      roles: [{ ...status, id: entry.id, archived: true, lastVersion: 7 }],
    },
  };
  const receipt = readArchiveReceipt({ ...snapshot, archiveEvent: event }, data, target, event.action, event.reason);
  const events = readArchiveHistory(
    { ...target, stationId, fictional: true, applied: false, version: 7, events: [event] },
    snapshot,
    target,
  );
  assert.ok(receipt && events && verifiedArchive(data, receipt, snapshot, events, []));
  assert.deepEqual(catalogRows(snapshot, "roles", true), [entry]);
});
