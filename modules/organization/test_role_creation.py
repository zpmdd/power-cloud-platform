"""仅使用虚构本站的内存目录和记录。"""
import json
import unittest
from datetime import datetime, timedelta
from types import SimpleNamespace

from changes import _changes
from modules import organization


class DirectoryRows:
    def __init__(self):
        self.state = dict(version=3, profiles="[]", draft=None, saved_at=None)
        self.settings = []
        self.events = []

    def execute(self, sql, args):
        sql = " ".join(sql.split())
        if sql.startswith("SELECT * FROM organization_state "):
            return SimpleNamespace(fetchone=lambda: self.state)
        if sql.startswith("SELECT * FROM organization_role_settings "):
            return self.settings
        if sql.startswith(("SELECT kind,subject,version,at,detail FROM organization_catalog_events ",
                           "SELECT DISTINCT department_id FROM organization_station_drafts ")):
            return []
        if sql.startswith(("SELECT version,tree FROM organization_departments", "SELECT 1 FROM organization_history")):
            return SimpleNamespace(fetchone=lambda: None)
        if sql.startswith("SELECT version,subject,at,detail FROM organization_history"):
            return [(r["version"], r["subject"], r["at"], r["detail"]) for r in self.events
                    if r["station"] == args[0] and r["version"] in args[1:]]
        if sql.startswith("SELECT * FROM organization_history"):
            return [r for r in self.events if (r["station"], r["subject"]) == tuple(args)]
        if sql.startswith("UPDATE organization_departments "):
            return SimpleNamespace(rowcount=0)
        if sql.startswith("UPDATE organization_state SET version=version+1"):
            self.state["version"] += 1
        elif sql.startswith("INSERT INTO organization_role_settings"):
            self.settings.append(dict(zip(("station", "id", "name", "code", "assignable"), args)))
        elif sql.startswith("INSERT INTO organization_history"):
            self.events.append(dict(zip(("station", "version", "kind", "subject", "at", "detail"), args)))
        else:
            raise AssertionError(sql)
        return SimpleNamespace(rowcount=1)


class RoleCreationTest(unittest.TestCase):
    def test_empty_role_receipt_reread_and_creation_history(self):
        rows = DirectoryRows()

        def read(*path):
            return organization.handle(rows, "GET", "S1", list(path), {}, "operator", {})

        original = read()
        self.assertIs(original["roleCreation"], True)
        body = dict(version=original["version"], name=" 虚构资料岗 ", code="demo_index")
        saved = organization.handle(rows, "POST", "S1", ["roles"], {}, "operator", body)
        self.assertEqual(list(_changes("S1", "organization", ["roles"], saved)),
                         [("organization", "新增目录角色", "S1-RV4", 4)])
        key = saved.pop("createdRoleId")
        self.assertEqual(saved, read())
        self.assertEqual(saved["version"], 4)
        self.assertIs(saved["applied"], False)
        self.assertEqual(saved["roles"][:-1], original["roles"])
        role = read("roles", key)
        self.assertEqual(saved["roles"][-1], role)
        self.assertEqual(role, dict(id=key, name="虚构资料岗", code="DEMO_INDEX", createdAt=rows.events[0]["at"],
                                    displayOrder=None, catalogOnly=True, assignable=False, scope="CUSTOM",
                                    departmentIds=[], permissions=[]))
        self.assertEqual(datetime.fromisoformat(role["createdAt"]).utcoffset(), timedelta(hours=8))
        entry, = read("roles", key, "history")
        self.assertEqual((entry["kind"], entry["subjectId"], entry["version"]), ("role", key, 4))
        self.assertIs(entry["created"], True)
        self.assertEqual(entry["after"], role)
        self.assertEqual(entry["before"], dict(id=key, name="未创建", exists=False, code="", assignable=False))
        self.assertIsNone(json.loads(rows.events[0]["detail"])["before"])


class CatalogArchiveDisplayTest(unittest.TestCase):
    def test_current_and_retained_rows_keep_original_order_and_versions(self):
        root = dict(id="DEMO-HQ", name="虚构中心", code="HQ", parentId=None, enabled=True, kind="中心")
        leaf = dict(id="DEMO-A", name="虚构甲组", code="A", parentId=root["id"], enabled=False, kind="班组")
        other = dict(leaf, id="DEMO-B", name="虚构乙组", code="B")
        role = dict(organization.history.blank_role("DEMO", 2, "2026-01-03T09:00:00+08:00"),
                    name="虚构整理岗", code="DEMO_INDEX")
        data = dict(departments=[root, leaf, other], roles=[role], users=[], ownerDepartmentId=root["id"],
                    baseline=dict(departmentIds=[], roleIds=[]), draft=None)
        latest = {("departments", leaf["id"]): dict(version=6, action="restore", item=dict(leaf)),
                  ("roles", role["id"]): dict(version=7, action="archive", item=dict(role))}

        view = organization.catalog_archive.statuses(data, latest, {other["id"]})
        self.assertIs(view["supported"], True)
        self.assertEqual([s["id"] for s in view["departments"]], [root["id"], leaf["id"], other["id"]])
        self.assertEqual(view["departments"][1], dict(id=leaf["id"], archived=False, lastVersion=6, blockedBy=[]))
        self.assertEqual(view["departments"][2], dict(id=other["id"], archived=False, lastVersion=None,
                                                    blockedBy=["已有部门电站草案（含已存为空）"]))
        self.assertEqual(view["roles"], [dict(id=role["id"], archived=True, lastVersion=7, blockedBy=[])])
        self.assertIs(leaf["enabled"], False)
        self.assertIs(role["assignable"], False)
