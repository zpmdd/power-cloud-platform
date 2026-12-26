"""用虚构工单复核统计同版读取、交错更新和下载前校验。"""

import csv
import io
import json
import tempfile
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch
from urllib.parse import parse_qs, urlencode

import test_accounts_http
from domain import report_snapshot
from modules import defects, report_encoding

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

    def test_batched_records_preserve_original_bytes_filtered_snapshot_and_download(self):
        for size in (0, 1, 16, 17, 32, 33, 129):
            with self.subTest(size=size):
                marker = "虚构测试记录"
                for index in range(size - len(self.call("?keyword=" + marker))):
                    self.call(body=dict(REPORT, description=f'{marker} 第 {index} 笔 "换行"\n\\转义 🔧',
                                        lostKwh=0 if index % 2 else None))
                for query in ("", "keyword=" + marker):
                    report = self.call(VIEW + "?" + query)
                    snapshot = report.pop("snapshot")
                    self.assertTrue(report.pop("supportsDescriptionFilter"))
                    filters = dict(keyword=marker) if query else {}
                    self.assertEqual(snapshot, report_snapshot([filters, report]))
                    if query:
                        self.assertEqual(report["stats"]["total"], size)
                    for data in (report, report["items"]):
                        self.assertEqual(report_encoding.response(data), json.dumps(data).encode())
                    self.assertEqual(self.export(query + "&snapshot=" + snapshot), self.export(query))

    def test_existing_snapshot_of_unchanged_sample_still_exports(self):
        # 修复前，本站仅有初始虚构工单且未加筛选时返回的快照。
        original = "3923b98dd025a136c1e70f93684e61a8192d702ce76a906ccc6cf256049e92af"
        self.assertEqual(self.call(VIEW)["snapshot"], original)
        self.assertEqual(self.export("snapshot=" + original), self.export(""))

    def test_report_period_with_one_sided_discovery_uses_both_dates(self):
        with patch.object(defects, "now", return_value="2024-03-01T00:00:01+08:00"):
            self.call(body=REPORT)
            before = self.call(body=dict(REPORT, discoveredAt="2024-02-29T23:59:59"))
            after = self.call(body=dict(REPORT, discoveredAt="2024-03-01T00:00:00"))
        with patch.object(defects, "now", return_value="2024-04-01T00:00:00+08:00"):
            self.call(body=dict(REPORT, discoveredAt="2024-03-01T00:00:00"))
        for period in ("month=2024-03", "startDate=2024-03-01&endDate=2024-03-31"):
            for bound, expected in (("discoveredFrom=2024-03-01", [after]),
                                    ("discoveredTo=2024-02-29", [before]),
                                    ("discoveredFrom=2024-02-01", [after, before]),
                                    ("discoveredTo=9999-12-31", [after, before])):
                with self.subTest(period=period, bound=bound):
                    query = "?" + period + "&" + bound
                    result = self.call(VIEW + query)
                    self.assertEqual([r["id"] for r in result["items"]], [r["id"] for r in expected])
                    self.assertEqual(result["items"], self.call(query))
                    self.assertEqual(result["stats"], self.call("stats" + query))

    def test_description_only_intersects_keyword_and_all_record_filters(self):
        fields = dict(REPORT, level="major", shutdown=True, discoveredAt="2024-02-29T23:59:59")
        with patch.object(defects, "now", return_value="2024-03-01T00:00:00+08:00"):
            first = self.call(body=dict(fields, description="虚构 Ab%_  闪断", location="虚构东区"))
            other = self.call(body=dict(fields, location="虚构 aB%_"))
            for task in (first, other):
                self.call(task["id"] + "/actions", dict(action="submit", version=1, note="虚构复位",
                                                        recoveredAt="2024-03-01T00:00:00"))
            self.call(body=dict(fields, description=first["description"]))  # 同设备的待处理单
        base = dict(deviceId=first["deviceId"], deviceType=first["deviceType"], categoryId=first["categoryId"],
                    status="submitted", level="major", shutdown="true", elapsed="unknown", recovery="lt1h",
                    startDate="2024-03-01", endDate="2024-03-01", discoveredFrom="2024-02-29",
                    discoveredTo="2024-02-29", keyword=" ab%_ ")
        self.db.execute("PRAGMA query_only=ON")
        both = self.call("?" + urlencode(base))
        self.assertEqual([r["id"] for r in both], [other["id"], first["id"]])
        filters = dict(base, description="  AB%_  闪  ")
        query = urlencode(filters)
        report = self.call(VIEW + "?" + query, role="reviewer")
        self.assertIs(report["supportsDescriptionFilter"], True)
        self.assertEqual(report["items"], [both[1]])
        self.assertEqual(report["items"], self.call("?" + query))
        self.assertEqual(report["stats"], self.call("stats?" + query))
        self.assertEqual(report["stats"]["averageRecoverySeconds"], 1)
        self.assertEqual(report["stats"]["byStatus"]["submitted"], 1)
        for change in (dict(keyword="东区"), dict(description="%"), dict(description="_")):
            self.assertEqual(self.call("?" + urlencode(dict(filters, **change))), [both[1]])
        for change in (dict(keyword="不存在"), dict(description="Ab%_ 闪"), dict(description="虚构复位"),
                       dict(description=first["categoryName"]), dict(description=first["deviceName"]),
                       dict(description="东区"), dict(deviceId="S1-D2"), dict(shutdown="false"),
                       dict(discoveredTo="2024-02-28", discoveredFrom="2024-02-28")):
            with self.subTest(change=change):
                self.assertEqual(self.call("?" + urlencode(dict(filters, **change))), [])
        self.assertEqual(self.call("?" + urlencode(dict(base, description=" "))), both)

    def test_description_empty_duplicate_and_snapshot_scope(self):
        self.call(body=REPORT)
        initial = self.call(VIEW)
        for value in ("", "+%09+", "%E3%80%80"):
            query = "description=" + value
            self.assertEqual(self.call(VIEW + "?" + query), initial)
            self.assertEqual(self.export(query + "&snapshot=" + initial["snapshot"]), self.export(""))
        for endpoint in ("", "stats", VIEW, EXPORT):
            for query in ("description=&description=", "description=x&description=x", "keyword=&description=x"):
                self.reject(400, endpoint + "?" + query)
        self.reject(400, "categories?description=")
        self.reject(400, "categories/manage?description=x")
        for match, changed, expected in (("通信", "告警", 1), ("无此描述", "另一空集", 0)):
            query = urlencode({"description": match})
            view = self.call(VIEW + "?" + query)
            other = urlencode({"description": changed})
            self.assertEqual(view["items"], self.call("?" + other))
            self.assertEqual(view["stats"]["total"], expected)
            self.assertIs(view["supportsDescriptionFilter"], True)
            token = "&snapshot=" + view["snapshot"]
            padded = urlencode({"description": f" {match} "})
            self.assertEqual(self.export(padded + token), self.export(query))
            self.reject(409, EXPORT + "?" + other + token)
            self.reject(409, EXPORT + "?" + query + token, role="manager", sid="S2")
            self.reject(409, EXPORT + "?snapshot=" + view["snapshot"])
            if not view["items"]:
                self.assertEqual(len(self.export(query + token)[2].splitlines()), 1)

    def test_same_status_progress_and_category_revision_invalidate_export(self):
        record = self.call(body=REPORT)
        query = "deviceId=S1-D1&shutdown=false"
        view = VIEW + "?" + query
        initial = self.call(view)
        other = self.call(VIEW, role="manager", sid="S2")
        self.assertEqual(set(initial), {"stationId", "items", "stats", "categories", "snapshot",
                                        "supportsDescriptionFilter"})
        self.assertIs(initial["supportsDescriptionFilter"], True)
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
            first = call("", body=dict(REPORT, description="虚构 ChK 闪断", discoveredAt=discovered))
            second = call("", body=dict(REPORT, location="虚构 CHK", deviceId="S1-D2", discoveredAt=discovered))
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

        words = "&keyword=chk&description=+cHk+"
        filtered = call(report + words, "reviewer")
        self.assertIs(filtered["supportsDescriptionFilter"], True)
        self.assertEqual(filtered["items"], [current["items"][1]])
        self.assertEqual(filtered["stats"], call("/stats" + query + words))
        self.assertEqual(filtered["items"], call(query + words))
        checked = download + words + "&snapshot=" + filtered["snapshot"]
        rows = list(csv.DictReader(io.StringIO(call(checked, "reviewer"))))
        self.assertEqual(rows[0]["缺陷数"], "1")
        self.assertEqual([r["缺陷编号"] for r in rows if r["行类型"] == "明细"], [first["id"]])
        call(selected + words, status=409)
        call(checked, sid="S2", status=403)
        call(checked, "manager", sid="S2", status=409)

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

        # 同站一张旧单缺少类型，另一张正常。统计可读，且仍可按完整编号定位两单。
        with closing(connect(self.business if local else self.demo)) as db, db:
            db.execute("UPDATE defects_records SET deviceType=NULL WHERE stationId='S1' AND id=?", (first["id"],))
        mixed = call(report)
        self.assertEqual(mixed["stats"]["byDeviceType"], {"": 1, "逆变器": 1})
        self.assertEqual(mixed["stats"], call("/stats" + query, "reviewer"))
        self.assertEqual(mixed["items"], call(query))
        self.assertEqual(mixed, call(report, "reviewer"))
        self.assertEqual(call("/" + first["id"]), dict(revised, deviceType=None))
        self.assertEqual(call("/" + second["id"])["deviceType"], "逆变器")
        checked = download + "&snapshot=" + mixed["snapshot"]
        self.assertEqual(call(checked), call(download, "reviewer"))
        call(checked, sid="S2", status=403)
        self.assertEqual(call(report, "manager", sid="S2"), other)

        # 分组结果不变，但原值从 NULL 变成空串，旧快照仍须失效。
        with closing(connect(self.business if local else self.demo)) as db, db:
            db.execute("UPDATE defects_records SET deviceType='' WHERE stationId='S1' AND id=?", (first["id"],))
        empty = call(report)
        self.assertEqual(mixed["stats"], empty["stats"])
        self.assertNotEqual(mixed["snapshot"], empty["snapshot"])
        call(checked, status=409)

    def test_demo_roles(self):
        self.exercise(local=False)

    def test_station_accounts(self):
        self.exercise(local=True)
