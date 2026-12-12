"""验证菜单方案与组织目录的版本独立性及站内操作记录的一致性。"""
import sqlite3
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from threading import Barrier

if __package__:
    from . import test_activity_link, test_asset_register
else:
    import test_activity_link, test_asset_register


ORG = "organization"
LAYOUT = ORG + "/menu-layout"
HISTORY = LAYOUT + "/history"
NAV = LAYOUT + "/navigation?roleId=S1-R-OPS"


def proposal(version, nodes, disabled=None):
    return dict(version=version, nodes=[
        dict(id=row["id"], parentId=row["parentId"], sort=row["sort"],
             enabled=row["enabled"] and row["id"] != disabled)
        for row in nodes
    ])


def event(version):
    return "保存菜单方案", "S1-menu", version, "operator"


class MenuChangesTest(unittest.TestCase):
    def setUp(self):
        self.api = test_activity_link.ActivityLinkTest()
        self.addCleanup(self.api.doCleanups)
        self.api.setUp()

    def test_interleaved_versions_and_restore(self):
        api = self.api
        for demo in (True, False):
            with self.subTest(demo=demo), api.station(demo):
                initial = api.send(LAYOUT)
                directory = api.send(ORG)
                others = api.request("manager", "/stations/S2/" + LAYOUT)
                navigation = api.send(NAV)
                original = api.send(ORG + "/menus?roleId=S1-R-OPS")
                change = proposal(1, initial["nodes"], "energy")
                for role in ("reviewer", api.reader):
                    api.send(LAYOUT, change, 403, role=role, method="PUT")
                api.send(LAYOUT, proposal(1, initial["nodes"]), 400, method="PUT")
                api.unchanged()
                saved = api.send(LAYOUT, change, method="PUT")
                api.changed(ORG, event(2))
                self.assertEqual(api.send(ORG), directory)
                self.assertEqual(api.send(ORG + "/history?includeDepartments=true"), [])
                self.assertEqual(api.send(ORG + "/menus?roleId=S1-R-OPS"), original)
                visible = api.send(NAV, role=api.reader)["nodes"]
                self.assertEqual(visible, [n for n in original if "energy" not in (n["id"], n["parentId"])])
                # 两个资源可以同时处于 V2。操作记录里的对象及动作必须能区分它们。
                directory = api.send(ORG + "/draft", dict(directory["baseline"], version=1), method="PUT")
                api.changed(ORG, ("保存授权草案", "S1", 2, "operator"))
                self.assertEqual(api.send(LAYOUT), saved)
                history = api.send(HISTORY)
                self.assertEqual(len(history), 1)
                restore = proposal(2, history[0]["before"])
                recovered = api.send(LAYOUT, restore, method="PUT")
                api.changed(ORG, event(3))
                self.assertEqual(api.send(NAV), dict(navigation, version=3))
                self.assertEqual(recovered["nodes"], initial["nodes"])
                api.send(LAYOUT, restore, 409, method="PUT")
                revisions = api.send(HISTORY, role=api.reader)
                self.assertEqual(revisions[1:], history)
                self.assertEqual(revisions[0]["before"], saved["nodes"])
                self.assertEqual(revisions[0]["after"], initial["nodes"])
                self.assertEqual(revisions[0]["at"], recovered["savedAt"])
                self.assertEqual(api.send(ORG), directory)
                self.assertEqual(api.request("manager", "/stations/S2/" + LAYOUT), others)

    def test_activity_insert_failure_rolls_back_layout_and_navigation(self):
        api = self.api
        for demo in (True, False):
            with self.subTest(demo=demo), api.station(demo):
                path = api.demo if demo else api.business
                for version, disable in ((1, "daily"), (2, "monthly")):
                    initial, nav, history = api.send(LAYOUT), api.send(NAV), api.send(HISTORY)
                    proposal_body = proposal(version, initial["nodes"], disable)
                    with closing(sqlite3.connect(path)) as db, db:
                        db.execute("""CREATE TRIGGER fail_menu_log BEFORE INSERT ON activity_records
                                      WHEN NEW.subjectId='S1-menu'
                                      BEGIN SELECT RAISE(ABORT, '虚构记录写入失败'); END""")
                    api.send(LAYOUT, proposal_body, 503, method="PUT")
                    self.assertEqual(api.send(LAYOUT), initial)
                    self.assertEqual(api.send(NAV), nav)
                    self.assertEqual(api.send(HISTORY), history)
                    api.unchanged()
                    with closing(sqlite3.connect(path)) as db, db:
                        db.execute("DROP TRIGGER fail_menu_log")
                    saved = api.send(LAYOUT, proposal_body, method="PUT")
                    api.changed(ORG, event(version + 1))
                    self.assertEqual(saved, api.send(LAYOUT))
                    self.assertEqual(api.send(HISTORY)[1:], history)

    def test_simultaneous_edits_commit_one_revision(self):
        api = self.api
        for demo in (True, False):
            with self.subTest(demo=demo), api.station(demo):
                nodes = api.send(LAYOUT)["nodes"]
                start = Barrier(2, timeout=5)

                def update(entry):
                    change = proposal(1, nodes, entry)
                    start.wait()
                    return test_asset_register.AssetRegisterTest.request(
                        api, "operator", "/stations/S1/" + LAYOUT, change, (200, 409), method="PUT")

                with ThreadPoolExecutor(max_workers=2) as pool:
                    results = list(pool.map(update, ("daily", "monthly")))
                stored = api.send(LAYOUT)
                self.assertEqual([r for r in results if "error" not in r], [stored])
                api.changed(ORG, event(2))
                self.assertEqual(len(api.send(HISTORY)), 1)
                self.assertEqual(api.send(HISTORY)[0]["after"], stored["nodes"])
                disabled = [node["id"] for node in stored["nodes"] if not node["enabled"]]
                self.assertIn(disabled, [["daily"], ["monthly"]])


if __name__ == "__main__":
    unittest.main()
