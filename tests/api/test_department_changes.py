"""仅在隔离虚构目录中验证部门调整、授权影响、操作记录和组织版本的事务边界。"""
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
DEPARTMENTS = ORG + "/departments"
LEGACY = ORG + "/history"
HISTORY = LEGACY + "?includeDepartments=true"
FIELD = DEPARTMENTS + "/S1-FIELD"


def proposed(version):
    return dict(version=version, name="虚构班组甲", code="demo-x", enabled=True,
                parentId="S1-PRD", kind="班组")


def edit(directory, subject, **fields):
    original = next(d for d in directory["departments"] if d["id"] == subject)
    return dict({k: v for k, v in original.items() if k != "id"}, version=directory["version"], **fields)


class DepartmentChangesTest(unittest.TestCase):
    def setUp(self):
        self.api = test_activity_link.ActivityLinkTest()
        self.addCleanup(self.api.doCleanups)
        self.api.setUp()

    def test_move_freezes_effect_without_publishing(self):
        api = self.api
        for demo in (True, False):
            with self.subTest(demo=demo), api.station(demo):
                directory = api.send(ORG)
                other = api.request("manager", "/stations/S2/" + ORG)
                self.assertIs(directory["departmentEditing"], True)
                stations = {r: api.request(r, "/stations") for r in ("operator", "reviewer", "manager")}
                # 移动前先保存草案，使历史兼容和当时的预计结果均可核对。
                plan = dict(directory["baseline"], version=directory["version"])
                source = api.send(ORG + "/draft", plan, method="PUT")
                api.changed(ORG, ("保存授权草案", "S1", source["version"], "operator"))
                previous = api.send(LEGACY)
                self.assertEqual(previous, api.send(HISTORY))
                self.assertEqual(len(api.send(ORG + "/users?departmentId=S1-PRD")), 7)
                move = edit(source, "S1-FIELD", parentId="S1-DATA")
                for role in ("reviewer", api.reader):
                    api.send(FIELD + "/preview", move, 403, role=role)
                    api.send(FIELD, move, 403, role=role, method="PUT")
                api.request("operator", "/stations/S2/" + DEPARTMENTS, proposed(1), 403)
                api.send(FIELD, dict(move, parentId="S2-DATA"), 404, method="PUT")
                forecast = api.send(FIELD + "/preview", move)
                self.assertEqual(forecast["version"], source["version"])
                self.assertIs(forecast["applied"], False)
                affected = {row["userId"]: row for row in forecast["users"]}
                self.assertEqual(set(affected), {"S1-U03", "S1-U08"})
                self.assertEqual(len(forecast["users"]), 2)
                for row in forecast["users"]:
                    self.assertEqual(row["before"]["sourceIds"], ["S1-PRD"])
                    self.assertEqual(row["after"]["sourceIds"], [])
                self.assertEqual(affected["S1-U03"]["change"], "removed")
                # 另一份档案的角色原本就不覆盖管理部门。仅来源与未获授权的原因改变。
                unchanged = affected["S1-U08"]
                self.assertEqual(unchanged["change"], "unchanged")
                self.assertEqual(unchanged["before"]["permissions"], [])
                self.assertNotEqual(unchanged["before"]["reason"], unchanged["after"]["reason"])
                self.assertEqual(api.send(ORG), source)
                self.assertEqual(api.send(HISTORY), previous)
                api.unchanged()
                saved = api.send(FIELD, move, method="PUT")
                version = source["version"] + 1
                api.changed(ORG, ("修订部门", "S1-FIELD", version, "operator"))
                self.assertEqual(api.send(ORG, role="reviewer"), saved)
                self.assertEqual(saved["version"], version)
                for key in ("roles", "users", "baseline", "draft", "savedAt", "loginActions", "menus"):
                    self.assertEqual(source[key], saved[key], key)
                self.assertEqual(len(api.send(ORG + "/users?departmentId=S1-PRD")), 5)
                members = api.send(ORG + "/users?departmentId=S1-DATA")
                self.assertCountEqual([row["id"] for row in members], ["S1-U03", "S1-U04", "S1-U05", "S1-U08"])
                first = api.send(HISTORY, role=api.reader)
                self.assertEqual(first[0]["impact"], forecast)
                self.assertEqual(first[1:], previous)
                self.assertEqual(api.send(LEGACY), previous)
                self.assertEqual(api.send(FIELD + "/history"), first[:1])
                api.send(FIELD, move, 409, method="PUT")
                # 上级以后改名，既有历史仍保留移动时的名称和权限来源。
                rename = edit(saved, "S1-DATA", name="虚构信息部")
                api.send(DEPARTMENTS + "/S1-DATA", rename, method="PUT")
                api.changed(ORG, ("修订部门", "S1-DATA", version + 1, "operator"))
                self.assertEqual(first, api.send(HISTORY)[1:])
                self.assertEqual(first[0]["labels"]["S1-DATA"], "数据管理部")
                self.assertEqual(previous, api.send(LEGACY))
                self.assertEqual(stations, {r: api.request(r, "/stations") for r in stations})
                self.assertEqual(other, api.request("manager", "/stations/S2/" + ORG))

    def test_activity_failure_rolls_back_creation_and_edit(self):
        api = self.api
        for demo in (True, False):
            with self.subTest(demo=demo), api.station(demo):
                db_path = api.demo if demo else api.business
                initial = api.send(ORG)
                body = proposed(initial["version"])
                expected = api.send(DEPARTMENTS + "/preview", body)
                subject = expected["departmentId"]
                for creating in (True, False):
                    path = DEPARTMENTS if creating else DEPARTMENTS + "/" + subject
                    method = "POST" if creating else "PUT"
                    before = api.send(ORG)
                    history = api.send(HISTORY)
                    if not creating:
                        body = edit(before, subject, code="DEMO-Y", name="虚构班组乙")
                    with closing(sqlite3.connect(db_path)) as db, db:
                        db.execute("""CREATE TRIGGER fail_activity BEFORE INSERT ON activity_records
                                      WHEN NEW.resource = 'organization'
                                      BEGIN SELECT RAISE(ABORT, '本次样例不写操作记录'); END""")
                    api.send(path, body, 503, method=method)
                    self.assertEqual(api.send(ORG), before)
                    self.assertEqual(api.send(HISTORY), history)
                    api.unchanged()
                    with closing(sqlite3.connect(db_path)) as db, db:
                        db.execute("DROP TRIGGER fail_activity")
                    saved = api.send(path, body, method=method)
                    api.changed(ORG, ("新增部门" if creating else "修订部门", subject,
                                      before["version"] + 1, "operator"))
                    if creating:
                        self.assertEqual(saved.pop("createdDepartmentId"), subject)
                        self.assertEqual(api.send(HISTORY)[0]["impact"], expected)
                    self.assertEqual(saved, api.send(ORG))
                    self.assertEqual(api.send(HISTORY)[1:], history)
                    self.assertEqual(api.send(LEGACY), [])

    def test_conflicting_directory_updates_only_commit_once(self):
        api = self.api

        def race(*requests):
            start = Barrier(len(requests), timeout=5)

            def submit(change):
                path, method, body = change
                start.wait()
                return test_asset_register.AssetRegisterTest.request(
                    api, "operator", "/stations/S1/" + path, body, (200, 409), method=method)

            with ThreadPoolExecutor(max_workers=len(requests)) as pool:
                results = list(pool.map(submit, requests))
            self.assertEqual(sum("error" not in row for row in results), 1)
            return next(row for row in results if "error" not in row)

        for demo in (True, False):
            with self.subTest(demo=demo), api.station(demo):
                body = proposed(1)
                result = race((DEPARTMENTS, "POST", body), (DEPARTMENTS, "POST", dict(body, name="虚构乙")))
                subject = result.pop("createdDepartmentId")
                self.assertEqual(api.send(ORG), result)
                api.changed(ORG, ("新增部门", subject, 2, "operator"))
                self.assertEqual(len(api.send(DEPARTMENTS + "?code=DEMO-X")), 1)
                move = edit(result, subject, parentId="S1-DATA")
                api.send(DEPARTMENTS + "/" + subject + "/preview", move)
                user = result["users"][0]
                profile = dict(version=2, enabled=False, roleIds=user["roleIds"])
                winner = race((DEPARTMENTS + "/" + subject, "PUT", move),
                              (ORG + "/users/" + user["id"], "PUT", profile))
                changed = api.send(HISTORY)[0]
                if changed["kind"] == "department":
                    api.changed(ORG, ("修订部门", subject, 3, "operator"))
                    self.assertEqual(winner["users"], result["users"])
                else:
                    api.changed(ORG, ("修订人员档案", user["id"], 3, "operator"))
                    self.assertEqual(winner["departments"], result["departments"])
                self.assertEqual([r["version"] for r in api.send(HISTORY)], [3, 2])
                self.assertEqual(api.send(ORG, role=api.reader), winner)
                api.send(DEPARTMENTS + "/" + subject, move, 409, method="PUT")
                api.unchanged()


if __name__ == "__main__":
    unittest.main()
