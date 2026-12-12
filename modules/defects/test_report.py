"""用虚构工单复核统计同版读取、交错更新和下载前校验。"""

import csv
import io
import tempfile
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch
from urllib.parse import parse_qs

import test_accounts_http
from modules import defects

if __package__:
    from .test_defects import DefectCase, DISABLE, REPORT, connect
else:
    from test_defects import DefectCase, DISABLE, REPORT, connect


VIEW = "stats/report"
EXPORT = "stats/export"


class SnapshotTest(DefectCase):
    def export(self, query, sid="S1"):
        return defects.handle(self.db, "GET", sid, ["stats", "export"],
                              parse_qs(query, keep_blank_values=True), "manager", {})

    def test_same_status_progress_and_category_revision_invalidate_export(self):
        record = self.call(body=REPORT)
        query = "deviceId=S1-D1&shutdown=false"
        view = VIEW + "?" + query
        initial = self.call(view)
        other = self.call(VIEW, role="manager", sid="S2")
        self.assertEqual(set(initial), {"stationId", "items", "stats", "categories", "snapshot"})
        self.assertRegex(initial["snapshot"], r"^[0-9a-f]{64}$")
        self.assertEqual(initial["categories"], self.call("categories/manage"))
        self.assertEqual(initial["items"], self.call("?" + query))
        self.assertEqual(initial["stats"], self.call("stats?" + query))
        self.assertEqual(initial, self.call(VIEW + "?shutdown=false&deviceId=S1-D1", role="manager"))
        selected = query + "&snapshot=" + initial["snapshot"]
        self.call(body=dict(REPORT, deviceId="S1-D2"))
        self.assertEqual(self.call(view), initial)
        self.assertEqual(self.export(selected), self.export(query))
        self.reject(409, EXPORT + "?" + selected + "&status=reported")  # 增加条件，结果仍相同。

        self.call(record["id"] + "/actions", dict(action="progress", version=1, note="虚构进展"))
        changed = self.call(view)
        self.assertEqual(initial["stats"], changed["stats"])
        self.assertEqual(changed["items"], [dict(initial["items"][0], version=2)])
        self.assertNotEqual(initial["snapshot"], changed["snapshot"])
        self.reject(409, EXPORT + "?" + selected)

        self.call("categories/INV-COMM", DISABLE, method="PUT")
        current = self.call(view)
        self.assertEqual(current["items"], changed["items"])
        self.assertEqual(current["stats"], changed["stats"])
        self.assertEqual(current["categories"], self.call("categories/manage"))
        self.assertTrue(any(c["id"] == "INV-COMM" and not c["enabled"] for c in current["categories"]))
        self.reject(409, EXPORT + "?" + query + "&snapshot=" + changed["snapshot"])
        self.assertEqual(self.export(query + "&snapshot=" + current["snapshot"]), self.export(query))
        self.assertEqual(self.call(VIEW, role="manager", sid="S2"), other)
        self.assertEqual(self.export("snapshot=" + other["snapshot"], "S2"), self.export("", "S2"))

    def test_empty_results_bind_station_and_conditions_without_writes(self):
        before = self.db.total_changes
        self.db.execute("PRAGMA query_only=ON")
        query = "startDate=2024-12-01&endDate=2024-12-01&discoveredTo=2024-11-30"
        for sid in ("S1", "S2"):
            view = self.call(VIEW + "?" + query, role="manager", sid=sid)
            self.assertEqual((view["stationId"], view["stats"]["stationId"]), (sid, sid))
            self.assertEqual(view["items"], [])
            self.assertEqual(view["stats"]["total"], 0)
            self.assertTrue(view["categories"])
            selected = query + "&snapshot=" + view["snapshot"]
            self.assertEqual(self.export(selected, sid), self.export(query, sid))
            self.assertEqual(len(self.export(selected, sid)[2].splitlines()), 1)
            self.reject(409, EXPORT + "?" + selected.replace("11-30", "11-29"), role="manager", sid=sid)
            self.reject(409, EXPORT + "?" + selected, role="manager", sid="S1" if sid == "S2" else "S2")
        self.assertEqual(self.db.total_changes, before)

    def test_snapshot_only_allowed_once_on_export(self):
        for value in ("", "0" * 63, "0" * 65, "A" * 64, "z" * 64, "0" * 64 + "%20",
                      "0" * 64 + "&snapshot=" + "0" * 64):
            self.reject(400, EXPORT + "?snapshot=" + value)
        for endpoint in ("", "stats", VIEW):
            self.reject(400, endpoint + "?snapshot=" + "a" * 64)
        for query in ("month=2024-03&startDate=2024-03-01", "discoveredFrom=2023-02-29",
                      "discoveredFrom=2024-03-01&discoveredTo=2024-02-29", "stationId=S2"):
            self.reject(400, VIEW + "?" + query)
        self.reject(404, VIEW, {})

    def test_interleaved_write_cannot_mix_older_rows_and_newer_categories(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "data.sqlite"
            with closing(connect(path)) as writer, closing(connect(path)) as reader:
                writer.execute("PRAGMA journal_mode=WAL")
                with writer:
                    defects.initialize(writer)
                    item = defects.handle(writer, "POST", "S1", [], {}, "operator", REPORT)
                reader.execute("PRAGMA query_only=ON")

                def read():
                    return defects.handle(reader, "GET", "S1", ["stats", "report"], {}, "operator", {})

                previous = read()
                catalog = defects.categories.current

                def commit_between_reads(db, sid):
                    if db is not reader:
                        return catalog(db, sid)
                    # 第一条查询已完成，另一连接在分类读取之前提交工单进展和分类变更。
                    with writer:
                        defects.handle(writer, "POST", sid, [item["id"], "actions"], {}, "operator",
                                       dict(action="progress", version=1, note="虚构进展"))
                        defects.handle(writer, "PUT", sid, ["categories", "INV-COMM"], {}, "operator", DISABLE)
                    return catalog(db, sid)

                with patch.object(defects.categories, "current", side_effect=commit_between_reads):
                    self.assertEqual(read(), previous)
                self.assertFalse(reader.in_transaction)
                reader.execute("BEGIN")
                current = read()
                self.assertTrue(reader.in_transaction)
                self.assertNotEqual(current["items"], previous["items"])
                self.assertNotEqual(current["categories"], previous["categories"])
                self.assertNotEqual(current["snapshot"], previous["snapshot"])
                self.assertEqual(reader.total_changes, 0)


class ReportHttpTest(unittest.TestCase):
    fixture = test_accounts_http.AccountServerTest
    setUp = fixture.setUp
    start = fixture.start
    login = fixture.login
    request = fixture.request

    def exercise(self, local):
        self.start(local=local)
        roles = {"operator": "S1", "reviewer": "S1", "manager": "S2"}
        if local:
            auth = {role: dict(token=self.login(role, sid)) for role, sid in roles.items()}
        else:
            auth = {role: dict(headers={"X-Demo-Role": role}) for role in roles}

        def call(path, role="operator", *, body=None, sid="S1", status=200):
            return self.request(f"stations/{sid}/defects" + path, method="POST" if body else "GET",
                                body=body, status=status, **auth[role])

        def action(item, verb, **fields):
            role = "reviewer" if verb == "return" else "operator"
            return call("/" + item["id"] + "/actions", role,
                        body=dict(action=verb, version=item["version"], note="虚构复核", **fields))

        query = "?month=2024-12&discoveredFrom=2024-11-30&discoveredTo=2024-11-30"
        report = "/stats/report" + query
        download = "/stats/export" + query
        discovered = "2024-11-30T23:59:59"
        with patch.object(defects, "now", return_value="2024-12-02T00:00:00+08:00"):
            first = call("", body=dict(REPORT, discoveredAt=discovered))
            second = call("", body=dict(REPORT, deviceId="S1-D2", discoveredAt=discovered))
            returned = action(action(first, "submit"), "return")
            action(second, "submit", recoveredAt=discovered)
            original = call(report, "reviewer")
            self.assertEqual(original["items"], call(query))
            self.assertEqual(original["stats"], call("/stats" + query))
            self.assertEqual(original["stats"]["byStatus"]["returned"], 1)
            self.assertEqual(original["stats"]["averageRecoverySeconds"], 0)
            old_export = download + "&snapshot=" + original["snapshot"]
            self.assertEqual(call(old_export), call(download, "reviewer"))
            revised = action(returned, "submit", recoveredAt="2024-12-01T23:59:59")

        conflict = call(old_export, "reviewer", status=409)
        self.assertIn("刷新", conflict["error"])
        current = call(report)
        self.assertEqual(original["stats"]["total"], current["stats"]["total"])
        self.assertEqual(current["stats"]["byStatus"]["submitted"], 2)
        self.assertEqual(current["stats"]["averageRecoverySeconds"], 43200)
        self.assertEqual(current["items"], call(query, "reviewer"))
        selected = download + "&snapshot=" + current["snapshot"]
        content = call(selected, "reviewer")
        self.assertEqual(content, call(download))
        rows = list(csv.DictReader(io.StringIO(content)))
        self.assertEqual(rows[0]["平均发现至记录恢复历时（秒）"], "43200")
        self.assertEqual([(r["缺陷编号"], r["版本"]) for r in rows if r["行类型"] == "明细"],
                         [(second["id"], "2"), (first["id"], "4")])
        self.assertEqual(call("/" + first["id"]), revised)
        self.assertEqual(call(report), current)

        other = call(report, "manager", sid="S2")
        self.assertEqual((other["stationId"], other["items"]), ("S2", []))
        call(selected, "manager", sid="S2", status=409)
        call(report, sid="S2", status=403)
        call(selected, sid="S2", status=403)
        if local:
            for path in (report, selected):
                call(path, "manager", status=403)
                self.request("stations/S1/defects" + path, status=401)
        else:
            self.assertEqual(call(report, "manager"), current)

    def test_demo_roles(self):
        self.exercise(local=False)

    def test_station_accounts(self):
        self.exercise(local=True)
