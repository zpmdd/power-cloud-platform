"""仅在内存中保存虚构本站的空目录定义和创建原件。"""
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
