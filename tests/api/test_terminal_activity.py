"""在独立的虚构业务库核对终端档案、绑定历史和站内操作记录。"""
import sqlite3
import unittest
from contextlib import closing

if __package__:
    from . import test_activity_link
else:
    import test_activity_link


class TerminalActivityTest(unittest.TestCase):
    def setUp(self):
        self.api = test_activity_link.ActivityLinkTest()
        self.addCleanup(self.api.doCleanups)
        self.api.setUp()

    def save(self, action, body, previous=None, suffix=""):
        path = "terminals"
        if previous is None:
            saved = self.api.send(path, body)
            path += "/" + saved["id"]
            version = 1
        else:
            path += "/" + previous["id"]
            body = dict(body, version=previous["version"])
            saved = self.api.send(path + suffix, body, method="PUT")
            self.assertEqual(saved["id"], previous["id"])
            version = previous["version"] + 1
        self.assertEqual((saved["stationId"], saved["version"]), ("S1", version))
        self.assertNotEqual(saved["id"], saved["code"])
        # 逐行核对严格字段集合、公开操作者、动作、档案主键和版本，所有旧记录原样保留。
        self.api.changed("terminal", (action, saved["id"], version, "operator"))
        if previous is not None:
            self.api.send(path + suffix, body, 409, method="PUT")
        self.assertEqual(self.api.send(path, role=self.api.reader), saved)
        self.api.unchanged()
        return saved

    def test_terminal_versions_and_binding_history(self):
        api = self.api
        for demo in (True, False):
            with self.subTest(demo=demo), api.station(demo):
                fields = dict(code="DEMO-PAD-A", name="虚构备用终端", taskType="inspection",
                              note="虚构档案备注，留在业务详情")
                item = self.save("新增终端", fields)
                self.assertEqual(item["status"], "disabled")
                path = "terminals/" + item["id"]
                first, second = api.send("terminals/people")[:2]
                bind = dict(confirmed=True, personId=first["id"])
                replace = dict(confirmed=True, personId=second["id"])
                release = dict(confirmed=True, personId=None)
                enable = dict(confirmed=True, status="enabled")
                disable = dict(confirmed=True, status="disabled")
                api.send(path + "/binding", dict(bind, version=1), 409, method="PUT")
                api.send("terminals", dict(fields, code=" demo-pad-a "), 400)
                api.unchanged()

                revised = dict(fields, code="DEMO-PAD-B", name="虚构生产终端", taskType="production")
                item = self.save("修订终端档案", revised, item)
                self.assertEqual({key: item[key] for key in revised}, revised)
                item = self.save("启用终端", enable, item, "/status")
                self.assertEqual(item["status"], "enabled")
                item = self.save("调整终端绑定", bind, item, "/binding")
                self.assertEqual(item["boundPerson"], first)
                api.send(path + "/binding", dict(bind, version=4), 409, method="PUT")
                api.unchanged()

                # 在两次绑定之间插入其他类别，保证按终端分页只出现本类的记录。
                task = api.send("tasks", dict(planId="S1-P1"))
                api.changed("task", ("巡检派单", task["id"], 1, "operator"))
                item = self.save("调整终端绑定", replace, item, "/binding")
                self.assertEqual(item["boundPerson"], second)
                item = self.save("解除终端绑定", release, item, "/binding")
                self.assertIsNone(item["boundPerson"])
                api.send(path + "/binding", dict(release, version=6), 409, method="PUT")
                api.unchanged()
                item = self.save("调整终端绑定", bind, item, "/binding")
                self.assertEqual(item["boundPerson"], first)
                item = self.save("停用终端", disable, item, "/status")
                self.assertEqual((item["version"], item["status"], item["boundPerson"]), (8, "disabled", None))
                self.assertEqual([(row["personId"], row["boundVersion"], row["endVersion"], row["endReason"])
                                  for row in item["bindingHistory"]],
                                 [(first["id"], 7, 8, "disabled"), (second["id"], 5, 6, "unbound"),
                                  (first["id"], 4, 5, "replaced")])
                self.assertTrue(all(row["endedAt"] for row in item["bindingHistory"]))
                self.assertEqual([row["version"] for row in api.page(resource="terminal")["items"]],
                                 list(range(8, 0, -1)))
                api.check_pages(3, resource="terminal")
                api.check_pages(4)
                self.assertIn(item["code"], api.send("terminals/export", role=api.reader))
                self.assertEqual(api.send("terminals?code=DEMO-PAD-A"), [])

    def test_permissions_and_failed_changes_leave_no_records(self):
        api = self.api
        for demo in (True, False):
            with self.subTest(demo=demo), api.station(demo):
                self.assertEqual(api.page(resource="terminal"), test_activity_link.EMPTY)
                other = api.request("manager", "/stations/S2/terminals")[0]
                person = api.request("manager", "/stations/S2/terminals/people")[0]
                item = api.send("terminals?status=enabled")[0]
                path = "terminals/" + item["id"]
                before = api.send(path)
                fields = dict(code="DEMO-OTHER", name="虚构终端", taskType="production")
                version = before["version"]
                disable = dict(status="disabled", confirmed=True, version=version)
                bind = dict(personId=api.send("terminals/people")[0]["id"], confirmed=True, version=version)
                for role in ("reviewer", api.reader):
                    api.send("terminals", fields, 403, role=role)
                    api.send(path, dict(fields, version=version), 403, role=role, method="PUT")
                    api.send(path + "/status", disable, 403, role=role, method="PUT")
                    api.send(path + "/binding", bind, 403, role=role, method="PUT")
                for role in ("operator", "reviewer"):
                    api.send("activity?resource=terminal", role=role, status=403)
                api.request("operator", "/stations/S2/terminals", fields, 403)
                api.request("manager", "/stations/S2/" + path, status=404)
                api.send("terminals/" + other["id"] + "/status", disable, 404, method="PUT")
                api.send("terminals", dict(fields, code=other["code"]), 400)
                api.send(path + "/binding", dict(bind, personId=person["id"]), 404, method="PUT")
                api.send(path + "/binding", dict(bind, confirmed=False), 400, method="PUT")
                api.send(path + "/status", dict(disable, confirmed=False), 400, method="PUT")
                api.send(path + "/status", dict(disable, status="enabled"), 409, method="PUT")
                self.assertEqual(api.send(path), before)
                self.assertEqual(api.request("manager", "/stations/S2/activity?resource=terminal"),
                                 test_activity_link.EMPTY)
                api.unchanged()

    def test_record_failure_rolls_back_automatic_unbinding(self):
        api = self.api
        for demo in (True, False):
            with self.subTest(demo=demo), api.station(demo):
                item = api.send("terminals?status=enabled")[0]
                path = "terminals/" + item["id"]
                person = api.send("terminals/people")[0]
                bound = self.save("调整终端绑定", dict(personId=person["id"], confirmed=True), item, "/binding")
                disable = dict(status="disabled", confirmed=True)
                with closing(sqlite3.connect(api.demo if demo else api.business)) as db:
                    db.execute("""
                        CREATE TRIGGER fail_terminal_activity BEFORE INSERT ON activity_records
                        WHEN NEW.resource='terminal'
                        BEGIN SELECT RAISE(ABORT, '虚构操作记录写入失败'); END
                    """)
                    api.send(path + "/status", dict(disable, version=bound["version"]), 503, method="PUT")
                    self.assertEqual(api.send(path), bound)
                    api.unchanged()
                    db.execute("DROP TRIGGER fail_terminal_activity")
                saved = self.save("停用终端", disable, bound, "/status")
                self.assertIsNone(saved["boundPerson"])
                self.assertEqual(saved["bindingHistory"][0]["endReason"], "disabled")
