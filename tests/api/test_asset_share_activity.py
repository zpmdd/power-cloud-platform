"""用独立临时 HTTP 服务核对虚构设备的版本和案例共享的逐条操作记录。"""
import sqlite3
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from threading import Barrier

if __package__:
    from . import test_activity_link, test_asset_register
else:
    import test_activity_link, test_asset_register


SHARES = "knowledge/shares"
DEVICE = "assets/S1-D7"
GROUPS = "assets/model-classes"


class AssetShareActivityTest(unittest.TestCase):
    def setUp(self):
        self.api = test_activity_link.ActivityLinkTest()
        self.addCleanup(self.api.doCleanups)
        self.api.setUp()

    def denied(self, path, body, method):
        api = self.api
        for role in ("reviewer", api.reader):
            api.send(path, body, 403, role=role, method=method)
        api.request("operator", "/stations/S2/" + path.replace("S1-", "S2-"), body, 403, method=method)
        api.unchanged()

    def save_asset(self, field, body, binding, position_version):
        api = self.api
        path = DEVICE + "/" + field
        saved = api.send(path, body, method="PUT")
        self.assertEqual((saved["stationId"], saved["id"]), ("S1", "S1-D7"))
        self.assertEqual((saved["binding"], saved["version"]), (binding, position_version))
        action = "调整设备模型分类" if field == "binding" else "保存设备位置与锁定状态"
        api.changed("asset", (action, saved["id"], body["version"] + 1, "operator"))
        api.send(path, body, 409, method="PUT")
        self.assertEqual(api.send(DEVICE, role=api.reader), saved)
        api.unchanged()
        return saved

    def test_group_versions_and_binding_are_scoped_and_logged_once(self):
        api = self.api
        for demo in (True, False):
            with self.subTest(demo=demo), api.station(demo):
                other = api.request("manager", "/stations/S2/" + GROUPS)
                old = api.send(DEVICE)
                create = dict(parentId="S1-MC-MET", catalogVersion=0, name="观测分组（虚构）", reason="虚构归类")
                self.denied(GROUPS, create, "POST")
                group = api.send(GROUPS, create)
                key = group["id"]
                endpoint = GROUPS + "/" + key
                api.changed("asset", ("新增设备模型分组", key, 1, "operator"))
                api.send(GROUPS, create, 409)
                bind = dict(modelClassId=key, version=old["binding"]["version"], catalogVersion=1, reason="虚构入组")
                self.denied(DEVICE + "/binding", bind, "PUT")
                assigned = self.save_asset("binding", bind, dict(modelClassId=key, version=2), old["version"])
                change = dict(name="观测设备（虚构）", catalogVersion=1, version=1, reason="虚构改名")
                self.denied(endpoint, change, "PUT")
                barrier = Barrier(2, timeout=5)

                def rename(name):
                    barrier.wait()
                    return test_asset_register.AssetRegisterTest.request(
                        api, "operator", "/stations/S1/" + endpoint, dict(change, name=name), (200, 409), method="PUT")

                with ThreadPoolExecutor(max_workers=2) as pool:
                    results = list(pool.map(rename, [change["name"], "气象分组（虚构）"]))
                self.assertEqual(sum("error" in r for r in results), 1)
                current = next(r for r in results if "error" not in r)
                self.assertEqual(current, dict(group, version=2, catalogVersion=2, name=current["name"]))
                api.changed("asset", ("重命名设备模型分组", key, 2, "operator"))
                for role in ("operator", "reviewer", api.reader):
                    self.assertIn(current, api.send(GROUPS, role=role))
                    history = api.send(endpoint + "/history", role=role)
                    self.assertEqual([h["name"] for h in history], [current["name"], group["name"]])
                    self.assertEqual(api.send(DEVICE, role=role), assigned)
                    self.assertEqual(api.send("assets/stats?modelClassId=" + key, role=role)["byModelClass"], {key: 1})
                api.send(DEVICE + "/binding", dict(old["binding"], catalogVersion=1, version=2,
                                                 reason="虚构旧目录"), 409, method="PUT")
                api.request("manager", "/stations/S2/" + endpoint + "/history", status=404)
                self.assertEqual(api.request("manager", "/stations/S2/" + GROUPS), other)
                api.check_pages(1, resource="asset")

    def test_group_log_failure_keeps_the_last_catalog_and_all_bindings(self):
        api = self.api
        for demo in (True, False):
            with self.subTest(demo=demo), api.station(demo):
                path = api.demo if demo else api.business
                before, rows = api.send(GROUPS), api.send("assets")
                with closing(sqlite3.connect(path)) as db, db:
                    db.execute("""CREATE TRIGGER fail_group_log BEFORE INSERT ON activity_records
                                  WHEN NEW.resource='asset' BEGIN SELECT RAISE(ABORT, '虚构分组故障'); END""")
                body = dict(parentId="S1-MC-INV", catalogVersion=0, name="虚构试验", reason="虚构建组")
                api.send(GROUPS, body, 503)
                self.assertEqual(api.send(GROUPS), before)
                self.assertEqual(api.send("assets"), rows)
                api.unchanged()
                with closing(sqlite3.connect(path)) as db, db:
                    self.assertEqual(db.execute("SELECT count(*) FROM assets_class_revisions").fetchone()[0], 0)
                    db.execute("DROP TRIGGER fail_group_log")
                group = api.send(GROUPS, body)
                self.assertEqual(group["catalogVersion"], 1)
                api.changed("asset", ("新增设备模型分组", group["id"], 1, "operator"))

    def test_binding_and_position_versions(self):
        api = self.api
        for demo in (True, False):
            with self.subTest(demo=demo), api.station(demo):
                device = api.send(DEVICE)
                old = device["binding"]
                classes = api.send("assets/model-classes")
                target = next(c["id"] for c in classes if c["type"] == device["type"]
                              and c["id"] != old["modelClassId"])
                wrong = next(c["id"] for c in classes if c["type"] != device["type"])
                bind = dict(modelClassId=target, version=1, reason="虚构分类调整")
                mark = dict(version=1, x=0.999999999, y=0.125, locked=True)
                for field, body in (("binding", bind), ("position", mark)):
                    self.denied(DEVICE + "/" + field, body, "PUT")
                    api.send("assets/S2-D7/" + field, body, 404, method="PUT")
                api.send(DEVICE + "/binding", dict(bind, modelClassId=wrong), 400, method="PUT")
                api.send(DEVICE + "/binding", dict(bind, modelClassId=target.replace("S1-", "S2-")),
                         404, method="PUT")
                api.send(DEVICE + "/position", dict(locked=True, version=1), 400, method="PUT")
                self.assertEqual(api.send(DEVICE), device)
                api.unchanged()

                # 两次分类变更先于位置保存，使两种版本不一致。随后只递增位置版本。
                self.save_asset("binding", bind, dict(modelClassId=target, version=2), 1)
                restored = dict(old, version=3)
                self.save_asset("binding", dict(old, version=2, reason="虚构分类还原"), restored, 1)
                history = api.send(DEVICE + "/binding/history")
                self.assertEqual([(r["deviceId"], r["version"], r["modelClassId"]) for r in history],
                                 [("S1-D7", 3, old["modelClassId"]), ("S1-D7", 2, target)])
                locked = self.save_asset("position", mark, restored, 2)
                self.assertTrue(locked["locked"])
                api.send(DEVICE + "/position", dict(version=2, x=0, y=1), 409, method="PUT")
                self.assertEqual(api.send(DEVICE), locked)
                api.unchanged()
                unlocked = self.save_asset("position", dict(version=2, locked=False), restored, 3)
                self.assertFalse(unlocked["locked"])
                self.assertEqual(unlocked["position"], dict(x=mark["x"], y=mark["y"]))
                moved = self.save_asset("position", dict(version=3, x=0, y=1), restored, 4)
                self.assertEqual(moved["position"], dict(x=0, y=1))
                cleared = self.save_asset("position", dict(version=4, x=None, y=None), restored, 5)
                self.assertIsNone(cleared["position"])
                self.assertEqual(api.send(DEVICE + "/binding/history"), history)
                self.assertEqual(api.send("assets/register/S1-D7")["version"], 1)
                for role in ("operator", "reviewer"):
                    api.send("activity?resource=asset", role=role, status=403)
                api.check_pages(2, resource="asset")
                self.assertEqual(api.page(resource="share"), test_activity_link.EMPTY)

    def share(self, body):
        api = self.api
        expected = [dict(id=r["id"], version=r["version"] + 1) for r in body["items"]]
        result = api.send(SHARES, body)
        self.assertEqual((result["stationId"], result["shared"], result["items"]),
                         ("S1", body["shared"], expected))
        action = "共享缺陷案例" if body["shared"] else "取消案例共享"
        api.changed("share", *((action, r["id"], r["version"], "operator") for r in expected))
        api.send(SHARES, body, 409)
        api.unchanged()
        return expected

    def test_share_preview_conflict_and_per_case_versions(self):
        api = self.api
        for demo in (True, False):
            with self.subTest(demo=demo), api.station(demo):
                original = api.send(SHARES)
                other = api.request("manager", "/stations/S2/" + SHARES)
                keys = ("id", "version", "categoryVersion", "sourceVersion")
                a, b = [{k: r[k] for k in keys} for r in reversed(original[:2])]
                withdraw = dict(items=[a, b], shared=False, note="虚构撤回说明")
                self.denied(SHARES, withdraw, "POST")
                api.send(SHARES, dict(withdraw, items=[]), 400)
                api.send(SHARES, dict(withdraw, items=[a, a]), 400)
                api.send(SHARES, dict(withdraw, items=[a, {k: other[0][k] for k in keys}]), 404)
                for key in ("categoryVersion", "sourceVersion"):
                    api.send(SHARES, dict(withdraw, items=[a, dict(b, **{key: 999})]), 409)
                preview = api.send(SHARES + "/preview", withdraw)
                self.assertEqual(preview["items"], original[:2][::-1])
                self.assertEqual(api.send(SHARES), original)
                api.unchanged()

                first, second = self.share(withdraw)
                stale = dict(items=[first, second], shared=True)
                api.send(SHARES + "/preview", stale)
                api.unchanged()
                # 预检后只调整第二条。第一条仍可变更，但整批冲突不能先写第一条。
                again, = self.share(dict(items=[second], shared=True))
                before = api.send(SHARES)
                for path in (SHARES + "/preview", SHARES):
                    api.send(path, stale, 409)
                self.assertEqual(api.send(SHARES), before)
                api.unchanged()
                later, = self.share(dict(items=[again], shared=False))
                saved = self.share(dict(items=[first, later], shared=True))
                self.assertEqual([r["version"] for r in saved], [3, 5])
                api.send(SHARES, dict(items=saved, shared=True), 409)
                for ref in saved:
                    history = api.send(SHARES + "/" + ref["id"] + "/history")
                    self.assertEqual([(r["version"], r["action"]) for r in history],
                                     [(v, "share" if v % 2 else "withdraw") for v in range(ref["version"], 1, -1)])
                self.assertEqual(api.request("manager", "/stations/S2/" + SHARES), other)
                for role in ("operator", "reviewer"):
                    api.send("activity?resource=share", role=role, status=403)
                api.check_pages(2, resource="share")
                self.assertEqual(api.page(resource="asset"), test_activity_link.EMPTY)


if __name__ == "__main__":
    unittest.main(verbosity=2)
