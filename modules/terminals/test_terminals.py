"""虚构终端台账的独立契约测试。"""

import csv
import io
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs

import testkit
from database import IntegrityError
from domain import Problem
from modules import terminals


class TerminalTests(unittest.TestCase):
    def setUp(self):
        self.db = testkit.module_db(self)
        self.db.begin_write()
        terminals.initialize(self.db)
        self.fields = dict(code="pad-30", name="虚构备用终端", taskType="inspection", note="虚构样例")

    def call(self, method="GET", path="", body=None, *, query="", sid="S1", role="operator"):
        return terminals.handle(self.db, method, sid, path.split("/") if path else [],
                                parse_qs(query, keep_blank_values=True), role, body or {})

    def reject(self, status, *args, **kwargs):
        with self.assertRaises(Problem) as exc:
            self.call(*args, **kwargs)
        self.assertEqual(exc.exception.status, status)

    def report(self, query, **scope):
        result = self.call(query="includeSnapshot=1&" + query, **scope)
        self.assertEqual(set(result), {"stationId", "items", "snapshot"})
        self.assertEqual(result["stationId"], scope.get("sid", "S1"))
        self.assertEqual(result["items"], self.call(query=query, **scope))
        self.assertRegex(result["snapshot"], r"^[0-9a-f]{64}$")
        return result

    def test_snapshot_binds_station_and_filters_including_empty_results(self):
        testkit.read_only(self.db)
        for query in ("", "code=pad-01", "name=未找到"):
            report = self.report(query)
            self.assertEqual(self.call(query="includeSnapshot=0&" + query), report["items"])
            checked = "snapshot=" + report["snapshot"] + "&" + query
            for role in ("manager", "reviewer", "operator"):
                self.assertEqual(self.call(path="export", query=checked, role=role),
                                 self.call(path="export", query=query))
            self.reject(409, path="export", query=checked, sid="S2", role="manager")
            self.reject(403, path="export", query=checked, sid="S2")
        original = self.report("code=pad-01")
        for query in ("code=01", "code=pad-01&name=巡检", "code=pad-01&taskType=inspection",
                      "code=pad-01&status=enabled"):
            self.assertEqual(self.call(query=query), original["items"])
            self.reject(409, path="export", query=query + "&snapshot=" + original["snapshot"])
        empty = self.report("name=未找到")
        self.reject(409, path="export", query="name=也没有&snapshot=" + empty["snapshot"])
        self.assertEqual(self.report("code=+pad-01+&status=enabled"),
                         self.report("status=enabled&code=pad-01"))

    def test_snapshot_options_are_strict_and_only_apply_to_their_endpoints(self):
        snapshot = self.report("")["snapshot"]
        for value in ("", "2", "true", "01", "+1", "1&includeSnapshot=1"):
            self.reject(400, query="includeSnapshot=" + value)
        for value in ("", "A" * 64, "g" * 64, "a" * 63, "a" * 65, snapshot + "&snapshot=" + snapshot):
            self.reject(400, path="export", query="snapshot=" + value)
        self.reject(400, query="snapshot=" + snapshot)
        self.reject(400, path="export", query="includeSnapshot=1")
        for path in ("people", "S1-T1"):
            self.reject(400, path=path, query="includeSnapshot=1")
        self.reject(400, "POST", body=self.fields, query="includeSnapshot=1")

    def test_same_name_new_code_and_reused_code_new_record(self):
        query = "code=pad-30"
        with patch.object(terminals, "now", return_value="2026-12-01T10:00:00+08:00"):
            created = self.call("POST", body=self.fields)
            by_name = self.report("name=虚构备用终端")
            by_code = self.report(query)
            original_csv = self.call(path="export", query=query)
            self.call("PUT", created["id"], dict(self.fields, version=1, code="PAD-31"))
            self.reject(409, path="export", query="name=虚构备用终端&snapshot=" + by_name["snapshot"])
            replacement = self.call("POST", body=self.fields)
        # 原编号重新登记。名称、编号、版本和 CSV 字节都相同，档案 ID 不同。
        self.assertNotEqual(replacement["id"], created["id"])
        self.assertEqual(self.call(path="export", query=query), original_csv)
        self.reject(409, path="export", query=query + "&snapshot=" + by_code["snapshot"])

    def test_initialize_is_repeatable_and_caller_owns_transaction(self):
        original = self.call()
        self.assertTrue(original)
        terminals.initialize(self.db)
        self.assertEqual(self.call(), original)
        self.db.rollback()
        self.assertEqual(testkit.contents(self.db), {"terminals_records": [], "terminals_bindings": []})
        terminals.initialize(self.db)
        self.assertEqual(self.call(), original)

    def test_create_edit_restart_and_reuse_old_code(self):
        row = self.call("POST", body=self.fields)
        self.assertEqual((row["stationId"], row["code"], row["status"], row["version"]),
                         ("S1", "PAD-30", "disabled", 1))
        self.assertEqual(self.call(path=row["id"]), row)
        changed = self.call("PUT", row["id"], dict(version=1, code="pad-31",
                                                   name="虚构生产终端", taskType="production"))
        self.assertEqual(changed["version"], 2)
        self.assertEqual(changed["createdAt"], row["createdAt"])
        self.assertEqual(changed["note"], row["note"])
        self.assertEqual(changed["code"], "PAD-31")
        self.assertEqual(changed["taskType"], "production")
        seed = self.call(path="S1-T1")
        self.call("PUT", seed["id"], dict(self.fields, version=1))
        self.call("POST", body=dict(self.fields, code=seed["code"]))
        before = self.call()
        terminals.initialize(self.db)
        self.assertEqual(self.call(), before)
        self.assertEqual(self.call(path=row["id"]), changed)

    def test_confirm_status_and_prevent_stale_overwrites(self):
        row = self.call("POST", body=self.fields)
        path = row["id"] + "/status"
        activate = dict(version=1, status="enabled", confirmed=True)
        for bad in (dict(version=1, status="enabled"), dict(activate, confirmed=False),
                    dict(activate, confirmed=1), dict(activate, status="online"),
                    dict(activate, version=True), dict(activate, code="NEW")):
            self.reject(400, "PUT", path, bad)
        self.reject(409, "PUT", path, dict(activate, status="disabled"))
        self.assertEqual(self.call(path=row["id"]), row)
        enabled = self.call("PUT", path, activate)
        self.assertEqual((enabled["status"], enabled["version"]), ("enabled", 2))
        self.reject(409, "PUT", path, dict(activate, status="disabled"))
        self.reject(409, "PUT", row["id"], dict(self.fields, version=1))
        self.assertEqual(self.call(path=row["id"]), enabled)
        updated = self.call("PUT", row["id"], dict(self.fields, name="维护后（虚构）", version=2))
        self.assertEqual(updated["status"], "enabled")
        disabled = self.call("PUT", path, dict(activate, version=3, status="disabled"))
        self.assertEqual((disabled["status"], disabled["version"]), ("disabled", 4))

    def test_no_site_or_status_override_via_form(self):
        for key, value in (("stationId", "S2"), ("status", "enabled"), ("id", "S2-T1")):
            bad = dict(self.fields, **{key: value})
            self.reject(400, "POST", body=bad)
            self.reject(400, "PUT", "S1-T1", dict(bad, version=1))
        self.reject(404, "POST", "S1-T1/status", self.fields)
        self.reject(404, "GET", "S1-T1/extra")
        self.reject(400, "PUT", "S1-T1", self.fields)
        self.reject(400, "POST", body=self.fields, query="code=xx")

    def test_scope_and_readonly_roles(self):
        for role in ("reviewer", "manager"):
            self.assertTrue(self.call(role=role))
            self.assertEqual(self.call(path="S1-T1", role=role)["stationId"], "S1")
            self.assertEqual(self.call(path="export", role=role)[1], "text/csv")
            self.reject(403, "POST", body=self.fields, role=role)
            self.reject(403, "PUT", "S1-T1", dict(self.fields, version=1), role=role)
            self.reject(403, "PUT", "S1-T1/status", role=role)
        for role in ("operator", "reviewer", "unknown"):
            for path in ("", "export", "S2-T1"):
                self.reject(403, path=path, role=role, sid="S2")
        self.reject(403, "POST", body=self.fields, sid="S2")
        self.reject(404, path="S2-T1", role="manager")
        self.reject(404, "PUT", "S2-T1", dict(self.fields, version=1))
        self.reject(404, "PUT", "S2-T1/status", dict(status="disabled", version=1, confirmed=True))
        second = self.call(sid="S2", role="manager")
        self.assertTrue(second and all(row["stationId"] == "S2" for row in second))
        self.assertNotIn("S1", self.call(path="export", sid="S2", role="manager")[2])

    def test_global_code_uniqueness_and_invalid_fields(self):
        messages = []
        for code in ("  s1-pad-01  ", "s2-pad-01"):
            with self.assertRaises(Problem) as exc:
                self.call("POST", body=dict(self.fields, code=code))
            self.assertEqual(exc.exception.status, 400)
            messages.append(str(exc.exception))
        self.assertEqual(messages[0], messages[1])
        self.assertNotIn("S2", messages[1])
        self.reject(400, "PUT", "S1-T2", dict(self.fields, code="s1-pad-01", version=1))
        self.reject(400, "PUT", "S1-T2", dict(self.fields, code=" s2-PAD-03 ", version=1))
        self.assertEqual(self.call(path="S1-T2")["version"], 1)
        for key, bad_values in {
                "code": ["", "  ", "x" * 41, "=1", "#", "A/B", None, 123],
                "name": [" ", "x" * 61, "a\nb", "a\tb", "\u200b=1", []],
                "taskType": [[], "unknown", True],
                "note": ["x" * 201, None, {}, "a\rb"]}.items():
            for bad in bad_values:
                self.reject(400, "POST", body=dict(self.fields, **{key: bad}))
        self.reject(400, "POST", body={"code": "P1"})

    def test_legacy_duplicates_can_be_resolved_without_losing_either_record(self):
        self.check_legacy_duplicates(" shared ")

    def test_legacy_duplicates_with_special_whitespace(self):
        self.check_legacy_duplicates("\tshared\t")

    def check_legacy_duplicates(self, second_code):
        # 从仅按站内编号约束的独立旧表开始，不能复用已建全局唯一索引的新库。
        self.db = testkit.module_db(self)
        self.db.execute("""
            CREATE TABLE terminals_records(
                id TEXT PRIMARY KEY, stationId TEXT, code TEXT, name TEXT,
                taskType TEXT, status TEXT DEFAULT 'disabled', note TEXT DEFAULT '',
                version INTEGER DEFAULT 1, createdAt TEXT, updatedAt TEXT, UNIQUE(stationId, code))
        """)
        for sid, code in (("S1", "SHARED"), ("S2", second_code)):
            self.db.execute("""
                INSERT INTO terminals_records VALUES(?,?,?,?, 'production','enabled',?,7,?,?)
            """, (sid + "-T1", sid, code, sid + "原档案（虚构）", "历史备注",
                  "2026-10-01T09:00:00+08:00", "2026-10-02T09:00:00+08:00"))

        def original_rows():
            return [tuple(r) for r in self.db.execute("SELECT * FROM terminals_records ORDER BY id")]

        self.db.commit()
        before = original_rows()
        terminals.initialize(self.db)
        terminals.initialize(self.db)
        self.assertEqual(original_rows(), before)
        self.reject(400, "POST", body=dict(self.fields, code="shared"))
        self.assertEqual(self.call(query="name=备用"), [])
        listed = self.call(query="code=shared")
        self.assertEqual(len(listed), 1)
        self.assertIs(listed[0]["codeConflict"], True)
        other = self.report("code=shared", sid="S2", role="manager")
        self.assertNotIn("S2", str(self.call(path="S1-T1")))
        self.reject(400, "PUT", "S1-T1", dict(self.fields, code="shared", version=7))
        self.reject(409, "PUT", "S1-T1/binding", dict(personId="S1-W1", version=7, confirmed=True))
        self.call("PUT", "S1-T1/status", dict(status="disabled", version=7, confirmed=True))
        self.reject(409, "PUT", "S1-T1/status", dict(status="enabled", version=8, confirmed=True))
        revised = self.call("PUT", "S1-T1", dict(code="demo-new", name=before[0][3],
                                                 taskType="production", version=8))
        self.assertIs(revised["codeConflict"], False)
        self.assertEqual((revised["id"], revised["version"], revised["note"], revised["createdAt"]),
                         ("S1-T1", 9, "历史备注", before[0][-2]))
        self.call("PUT", "S1-T1/status", dict(status="enabled", version=9, confirmed=True))
        terminals.initialize(self.db)
        with self.assertRaises(IntegrityError):
            self.db.execute("UPDATE terminals_records SET code=' demo-new ' WHERE id='S2-T1'")
        self.assertEqual(original_rows()[1], before[1])
        self.assertFalse(self.call(path="S2-T1", sid="S2", role="manager")["codeConflict"])
        # 另一站的档案行与版本都没改，列表中的历史重号提示已经消失。
        self.reject(409, path="export", query="code=shared&snapshot=" + other["snapshot"],
                    sid="S2", role="manager")
        self.reject(400, "POST", body=dict(self.fields, code="SHARED"))

    def test_binding_lifecycle_and_history_survive_restart(self):
        first, second, _ = self.call(path="people")

        def bind(person, version):
            return self.call("PUT", "S1-T1/binding", dict(
                personId=person["id"] if person else None, version=version, confirmed=True))

        self.assertEqual(self.call(path="S1-T1")["bindingHistory"], [])
        bound = bind(first, 1)
        self.assertEqual(bound["boundPerson"], first)
        report = self.report("code=S1-PAD-01")
        self.assertEqual(report["items"][0]["boundPerson"], first)
        self.assertNotIn(first["name"], self.call(path="export")[2])
        changed = bind(second, 2)
        self.assertEqual(changed["boundPerson"], second)
        self.reject(409, path="export", query="code=S1-PAD-01&snapshot=" + report["snapshot"])
        latest = self.report("code=S1-PAD-01")
        self.assertEqual(latest["items"][0]["boundPerson"], second)
        downloaded = self.call(path="export", query="code=S1-PAD-01&snapshot=" + latest["snapshot"])
        self.assertNotIn(second["name"], downloaded[2])
        new, old = changed["bindingHistory"]
        self.assertEqual((old["endReason"], old["endVersion"], old["endedAt"]),
                         ("replaced", new["boundVersion"], new["boundAt"]))
        self.assertIsNone(new["endedAt"])
        self.assertIsNone(bind(None, 3)["boundPerson"])
        bind(first, 4)
        stopped = self.call("PUT", "S1-T1/status", dict(status="disabled", confirmed=True, version=5))
        self.assertIsNone(stopped["boundPerson"])
        self.assertEqual(stopped["version"], 6)
        self.assertEqual([h["endReason"] for h in stopped["bindingHistory"]],
                         ["disabled", "unbound", "replaced"])
        self.assertEqual(stopped["bindingHistory"][0]["endedAt"], stopped["updatedAt"])
        self.reject(409, "PUT", "S1-T1/binding", dict(personId=first["id"], version=6, confirmed=True))
        restarted = self.call("PUT", "S1-T1/status", dict(status="enabled", confirmed=True, version=6))
        self.assertIsNone(restarted["boundPerson"])
        self.assertEqual(restarted["bindingHistory"], stopped["bindingHistory"])
        rebound = bind(second, 7)
        terminals.initialize(self.db)
        self.assertEqual(self.call(path="S1-T1", role="reviewer"), rebound)
        self.assertEqual([h["boundVersion"] for h in rebound["bindingHistory"]], [8, 5, 3, 2])

    def test_binding_checks_station_role_confirmation_and_version(self):
        person = self.call(path="people")[0]
        foreign = self.call(path="people", role="manager", sid="S2")[0]
        request = dict(personId=person["id"], version=1, confirmed=True)
        for role in ("manager", "reviewer"):
            self.reject(403, "PUT", "S1-T1/binding", request, role=role)
        self.reject(403, path="people", sid="S2")
        self.reject(404, "PUT", "S2-T1/binding", request)
        self.reject(404, "PUT", "S1-T1/binding", dict(request, personId=foreign["id"]))
        self.reject(409, "PUT", "S1-T3/binding", request)
        self.reject(409, "PUT", "S1-T1/binding", dict(request, personId=None))
        self.reject(400, "PUT", "S1-T1", dict(self.fields, version=1, personId=person["id"]))
        for bad in (dict(request, confirmed=False), dict(request, confirmed=1), dict(request, personId=[]),
                    dict(request, version=True), dict(request, stationId="S2"), dict(version=1, confirmed=True)):
            self.reject(400, "PUT", "S1-T1/binding", bad)
        saved = self.call("PUT", "S1-T1/binding", request)
        self.reject(409, "PUT", "S1-T1/binding", dict(request, version=2))
        self.reject(409, "PUT", "S1-T1/binding", dict(request, personId=None))
        self.reject(409, "PUT", "S1-T1/status", dict(status="disabled", version=1, confirmed=True))
        self.reject(400, "PUT", "S1-T1/status", dict(status="disabled", version=2, confirmed=False))
        self.reject(400, "PUT", "S1-T1/binding", dict(request, version=2, confirmed=False, personId="S1-W2"))
        self.assertEqual(self.call(path="S1-T1"), saved)

    def test_filters_apply_to_csv_including_empty_results(self):
        query = "code=s1-pad&name=巡检&taskType=inspection&status=disabled"
        found = self.call(query=query)
        self.assertEqual([r["id"] for r in found], ["S1-T3"])
        name, mime, content = self.call(path="export", query=query)
        self.assertEqual((name, mime), ("S1-terminals.csv", "text/csv"))
        self.assertTrue(content.startswith("\ufeff"))
        rows = list(csv.reader(io.StringIO(content)))
        self.assertEqual(len(rows), 2)
        self.assertEqual(rows[1][2:6], [found[0]["code"], found[0]["name"], "巡检任务", "停用"])
        for empty in ("name=生产&taskType=inspection", "code=S2", "code=_", "name=%25"):
            self.assertEqual(self.call(query=empty), [])
            self.assertEqual(len(self.call(path="export", query=empty)[2].splitlines()), 1)
        for invalid in ("sid=S2", "code=", "name=+", "status=online", "taskType=other",
                        "status=disabled&status=enabled", "code=1&code=2"):
            for path in ("", "export"):
                self.reject(400, path=path, query=invalid)

    def test_csv_text_prefix_and_escaping_never_modify_the_record(self):
        for i, prefix in enumerate(("=", "+", "-", "@", "＝", "＋", "－", "＠", " \t=", "\r@")):
            code = f"000000000000000000{i}"
            name = prefix + '1,"虚构"'
            row = self.call("POST", body=dict(self.fields, name=name, code=code))
            content = self.call(path="export", query="code=" + code)[2]
            header, values = list(csv.reader(io.StringIO(content)))
            self.assertEqual(len(header), len(values))
            self.assertEqual(values[2:4], ["'" + code, "'" + name.strip()])
            self.assertEqual(self.call(path=row["id"])["name"], name.strip())


if __name__ == "__main__":
    unittest.main()
