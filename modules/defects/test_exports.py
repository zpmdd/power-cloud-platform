"""虚构工单的发现与报缺日期、统计下钻和 CSV 回读。"""

import csv
import io
import unittest
from contextlib import closing
from http.client import HTTPConnection
from unittest.mock import patch
from urllib.parse import parse_qs, unquote, urlencode

import testkit
import test_accounts_http
from modules import defects

if __package__:
    from .test_defects import DefectCase, REPORT
else:
    from test_defects import DefectCase, REPORT


PERIOD = "startDate=2024-02-29&endDate=2024-03-01"
GROUPS = (
    ("状态", "byStatus", "status"), ("设备类型", "byDeviceType", "deviceType"),
    ("设备", "byDevice", "deviceId"), ("缺陷类别", "byCategory", "categoryId"),
    ("停机标志", "byShutdown", "shutdown"), ("流程耗时", "byElapsed", "elapsed"),
    ("发现至记录恢复历时", "byRecovery", "recovery"),
)


class ReportPeriodTest(DefectCase):
    def report(self, at, **fields):
        with patch.object(defects, "now", return_value=at + "+08:00"):
            return self.call(body=dict(REPORT, **fields))

    def export(self, query):
        name, mime, text = defects.handle(self.db, "GET", "S1", ["stats", "export"],
                                          parse_qs(query, keep_blank_values=True), "reviewer", {})
        self.assertEqual((name, mime), ("S1-defects-stats.csv", "text/csv"))
        self.assertTrue(text.startswith("\ufeff"))
        reader = csv.DictReader(io.StringIO(text[1:], newline=""), strict=True)
        self.assertIn("电站编号（虚构样例）", reader.fieldnames)
        self.assertNotIn("合格率", text)
        rows = list(reader)
        for row in rows:
            self.assertNotIn(None, row)
            self.assertNotIn(None, row.values())
            self.assertEqual(row["电站编号（虚构样例）"], "S1")
        return rows

    def compare(self, query, expected):
        records = self.call("?" + query)
        self.assertEqual([r["id"] for r in records], [r["id"] for r in expected])
        stats = self.call("stats?" + query)
        self.assertEqual(stats["total"], len(records))
        rows = self.export(query)
        if not records:
            self.assertEqual(rows, [])
            self.assertIsNone(stats["averageElapsedSeconds"])
            self.assertIsNone(stats["averageRecoverySeconds"])
            return
        total = rows[0]
        self.assertEqual((total["行类型"], int(total["缺陷数"]), int(total["未归档数"])),
                         ("合计", stats["total"], stats["open"]))
        for title, field in (("平均流程耗时（秒）", "averageElapsedSeconds"),
                             ("平均发现至记录恢复历时（秒）", "averageRecoverySeconds")):
            self.assertEqual(total[title], "" if stats[field] is None else str(stats[field]))
        for kind, field, _ in GROUPS:
            counts = [(r["分组值"], int(r["缺陷数"])) for r in rows if r["行类型"] == kind]
            self.assertCountEqual(counts, stats[field].items())
            self.assertEqual(sum(stats[field].values()), len(records), field)
        details = [r for r in rows if r["行类型"] == "明细"]
        self.assertEqual([r["缺陷编号"] for r in details], [r["id"] for r in records])
        for detail, record in zip(details, records):
            for title, key in (("报缺时间（东八区）", "reportedAt"), ("发现时间（东八区）", "discoveredAt"),
                               ("归档时间（东八区）", "archivedAt"), ("记录恢复时间（东八区）", "recoveredAt"),
                               ("流程耗时（秒）", "elapsedSeconds"), ("发现至记录恢复历时（秒）", "recoverySeconds"),
                               ("设备编号", "deviceId"), ("类别编号", "categoryId"), ("版本", "version")):
                self.assertEqual(detail[title], "" if record[key] is None else str(record[key]), key)

    def test_legacy_null_group_keys_keep_original_rows_and_literal_types(self):
        items = []
        for kind in (None, None, "", "未记录", "null", "逆变器"):
            day = "2024-02-29" if kind is None else "2024-03-01"
            item = self.report(day + "T10:00:00")
            # 仅在隔离库模拟历史缺项。空串和 SQL NULL 的原值都要保留。
            item["deviceType"] = kind
            if not kind:
                item.update(deviceId=kind, categoryId=kind, status=kind)
            with testkit.transaction(self.db):
                self.db.execute("""UPDATE defects_records SET deviceType=:deviceType, deviceId=:deviceId,
                                   categoryId=:categoryId, status=:status WHERE stationId=:stationId AND id=:id""",
                                item)
            items.insert(0, item)
        testkit.read_only(self.db)
        self.compare(PERIOD, items)
        view = self.call("stats/report?" + PERIOD)
        self.assertEqual(view, self.call("stats/report?" + PERIOD, role="reviewer"))
        self.assertEqual(view["items"], self.call("?" + PERIOD))
        stats = view["stats"]
        self.assertEqual(stats, self.call("stats?" + PERIOD))
        self.assertEqual(stats["byDeviceType"], {"": 3, "未记录": 1, "null": 1, "逆变器": 1})
        self.assertEqual(stats["byDevice"], {"": 3, "S1-D1": 3})
        self.assertEqual(stats["byCategory"], {"": 3, "INV-COMM": 3})
        self.assertEqual(stats["byStatus"][""], 3)
        self.assertEqual(stats["byStatus"]["reported"], 3)
        for row, item in zip(view["items"], items):
            self.assertEqual(self.call(item["id"]), item)
            self.assertEqual(row, {k: v for k, v in item.items() if k != "history"})
        for kind in ("未记录", "null", "逆变器"):
            selected = self.call("?" + PERIOD + "&" + urlencode(dict(deviceType=kind)))
            self.assertEqual([r["deviceType"] for r in selected], [kind])
        for key in ("deviceType", "deviceId", "categoryId", "status"):
            self.reject(400, "stats/report?" + key + "=")
        rows = self.export(PERIOD + "&snapshot=" + view["snapshot"])
        self.assertEqual(rows, self.export(PERIOD))
        self.assertEqual([r["分组名称"] for r in rows if r["行类型"] == "设备" and not r["分组值"]], [""])
        self.assertEqual([r["设备类型"] for r in rows if r["行类型"] == "明细"], ["逆变器", "null", "未记录", "", "", ""])

        query = "month=2024-02"
        self.compare(query, items[-2:])
        missing = self.call("stats/report?" + query)
        self.assertEqual(missing, self.call("stats/report?" + query))
        for field in ("byDeviceType", "byCategory", "byDevice"):
            self.assertEqual(missing["stats"][field], {"": 2})
        self.assertEqual(missing["stats"]["byStatus"][""], 2)
        self.assertEqual(self.export(query + "&snapshot=" + missing["snapshot"]), self.export(query))

    def test_blank_historical_groups_are_counted_but_original_values_stay_distinct(self):
        values = ["   ", "\t　\u00a0", " \ufeff", "未记录（仅统计）", " 逆变器 ", "逆变器"]
        for value in values:
            item = self.report("2024-03-01T10:00:00")
            with testkit.transaction(self.db):
                self.db.execute("""UPDATE defects_records SET deviceType=?,deviceId=?,categoryId=?
                                   WHERE stationId=? AND id=?""", (value, value, value, item["stationId"], item["id"]))
        report = self.call("stats/report?" + PERIOD)
        for field in ("byDeviceType", "byDevice", "byCategory"):
            self.assertEqual(report["stats"][field], {"": 3, "未记录（仅统计）": 1, " 逆变器 ": 1, "逆变器": 1})
        self.assertEqual([r["deviceType"] for r in report["items"]], values[::-1])
        rows = self.export(PERIOD + "&snapshot=" + report["snapshot"])
        self.assertEqual([r["设备类型"] for r in rows if r["行类型"] == "明细"], values[::-1])
        for key in ("设备类型", "设备", "缺陷类别"):
            self.assertEqual([(r["分组名称"], r["缺陷数"]) for r in rows if r["行类型"] == key and not r["分组值"]],
                             [("", "3")])
        for value in ("未记录（仅统计）", "逆变器"):
            query = PERIOD + "&" + urlencode(dict(deviceType=value))
            view = self.call("stats/report?" + query)
            filtered = self.export(query + "&snapshot=" + view["snapshot"])
            self.assertEqual([r["设备类型"] for r in filtered if r["行类型"] == "明细"], [value])
            self.reject(409, "stats/export?" + query + "&snapshot=" + report["snapshot"])

    def test_cross_month_edges_and_all_drilldowns_use_report_day(self):
        before = self.report("2024-02-28T23:59:59")
        first = self.report("2024-02-29T00:00:00", discoveredAt="2024-02-28T23:50",
                            level="major", shutdown=True, location="虚构区域")
        path = first["id"] + "/actions"
        with patch.object(defects, "now", return_value="2024-03-02T00:00:00+08:00"):
            self.call(path, dict(action="submit", note="虚构初报", version=1, recoveredAt="2024-03-01T00:00"))
            archived = self.call(path, dict(action="archive", version=2), "reviewer")
        last = self.report("2024-03-01T23:59:59", deviceId="S1-D5", categoryId="BOX-DISPLAY")
        after = self.report("2024-03-02T00:00:00", discoveredAt="2024-03-01T23:00")
        self.compare(PERIOD, [last, archived])
        self.compare("startDate=2024-02-29&endDate=2024-02-29", [archived])
        self.compare("endDate=2024-02-29", [archived, before])
        self.compare("startDate=2024-03-01&deviceId=S1-D1", [after])
        self.compare("month=2024-02", [archived, before])
        self.compare(PERIOD + "&status=returned", [])
        self.compare(PERIOD + "&level=major&keyword=虚构区域&shutdown=true&elapsed=known&recovery=known", [archived])
        stats = self.call("stats?" + PERIOD)
        for _, group, field in GROUPS:
            for key, count in stats[group].items():
                query = PERIOD + "&" + urlencode({field: key})
                with self.subTest(query=query):
                    selected = self.call("?" + query)
                    self.assertEqual(len(selected), count)
                    self.compare(query, selected)
        self.assertEqual(self.call(archived["id"]), archived)
        self.assertEqual(self.call(archived["id"] + "/history"), archived["history"])

    def test_discovery_bounds_intersect_report_dates_and_exclude_unknown(self):
        first = self.report("2024-03-01T00:00:00", discoveredAt="2024-02-29T00:00")
        last = self.report("2024-03-01T00:00:01", discoveredAt="2024-02-29T23:59:59+08:00",
                           deviceId="S1-D5", categoryId="BOX-DISPLAY")
        next_day = self.report("2024-03-01T01:00:00", discoveredAt="2024-03-01T00:00")
        missing = self.report("2024-03-01T01:00:01")
        # 只有恢复时间，即使落在目标发现日也应排除。
        with patch.object(defects, "now", return_value="2024-03-01T01:00:02+08:00"):
            submitted = self.call(missing["id"] + "/actions", dict(
                action="submit", version=1, note="虚构补录", recoveredAt="2024-02-29T23:30"))
        later = self.report("2024-04-01T00:00:00", discoveredAt="2024-02-29T12:00")
        day = "discoveredFrom=2024-02-29&discoveredTo=2024-02-29"
        self.compare(day, [later, last, first])
        self.compare("discoveredTo=2024-02-29", [later, last, first])
        self.compare("discoveredFrom=2024-03-01", [next_day])
        self.compare("discoveredFrom=2024-02-29&discoveredTo=2024-03-01", [later, next_day, last, first])
        self.compare(day + "&month=2024-03", [last, first])
        self.compare(day + "&month=2024-02", [])
        self.compare(day + "&startDate=2024-03-01&endDate=2024-03-01&deviceId=S1-D1", [first])
        self.compare(day + "&startDate=2024-04-01&status=reported", [later])
        self.compare(day + "&endDate=2024-03-31&categoryId=BOX-DISPLAY", [last])
        self.compare(day + "&status=submitted", [])
        self.compare("month=2024-03", [submitted, next_day, last, first])
        self.assertIn(submitted["id"], [row["id"] for row in self.call()])

    def test_month_and_day_share_the_same_instant_without_guessing_a_zone(self):
        cases = (
            ("2024-02-29T15:59:59Z", "2024-02-29T23:59:59+08:00"),
            ("2024-03-01T00:59:59+09:00", "2024-02-29T23:59:59+08:00"),
            ("2024-02-29T16:00:00+00:00", "2024-03-01T00:00:00+08:00"),
            ("2024-02-29T08:30:00-07:30", "2024-03-01T00:00:00+08:00"),
            ("2024-03-01T00:00:00+08:00", "2024-03-01T00:00:00+08:00"),
            ("2024-03-01T00:00:00", ""), (None, ""),
            ("2024-02-30T01:00:00+08:00", ""), ("2024-02-29T24:00:00Z", ""),
            ("2024-02-29T15:59:59.999999Z", "2024-02-29T23:59:59.999999+08:00"),
            ("2024-02-29T15:59:59.1Z", "2024-02-29T23:59:59.100000+08:00"),
            ("2024-02-29T15:30-00:30", "2024-03-01T00:00:00+08:00"),
            ("2024-03-01 06:59+15:00", "2024-02-29T23:59:00+08:00"),
            ("2024-02-29T12:00:00+00:60", ""), ("2024-02-29T15:59:59.1234567Z", ""),
        )
        for raw, _ in cases:
            with patch.object(defects, "now", return_value=raw):
                self.call(body=REPORT)
        query = "deviceId=S1-D1"
        self.assertEqual([r["reportedAt"] for r in self.call("?" + query)], [v for v, _ in reversed(cases)])
        rows = [r["报缺时间（东八区）"] for r in self.export(query) if r["行类型"] == "明细"]
        self.assertEqual(rows, [v for _, v in reversed(cases)])
        for day in ("2024-02-29", "2024-03-01"):
            expected = [raw for raw, local in reversed(cases) if local.startswith(day)]
            for period in ("month=" + day[:7], f"startDate={day}&endDate={day}"):
                selected = query + "&" + period
                self.assertEqual([r["reportedAt"] for r in self.call("?" + selected)], expected)
                self.assertEqual(self.call("stats?" + selected)["total"], len(expected))
                details = [r for r in self.export(selected) if r["行类型"] == "明细"]
                self.assertEqual([r["报缺时间（东八区）"][:10] for r in details], [day] * len(expected))

    def test_export_converts_all_five_times_and_keeps_original_history(self):
        with patch.object(defects, "now", side_effect=["2024-02-29T16:00:00Z", "2024-02-29T08:30:01-07:30",
                                                       "2024-03-01T00:00:02+08:00", "2024-02-29T16:00:03+00:00"]):
            did = self.call(body=REPORT)["id"]
            path = did + "/actions"
            self.call(path, dict(action="start", version=1))
            self.call(path, dict(action="submit", version=2, note="虚构处理"))
            self.call(path, dict(action="archive", version=3), "reviewer")
        # 仅在内存夹具加入旧格式的发现和恢复时刻。
        with testkit.transaction(self.db):
            self.db.executemany("INSERT INTO defects_event_times VALUES ('S1', ?, ?, ?)", [
                (did, 1, "2024-03-01T00:59:59+09:00"), (did, 3, "2024-02-29T16:00:02Z")])
        source = self.call(did)
        self.assertEqual((source["elapsedSeconds"], source["recoverySeconds"]), (3, 3))
        row = self.export("month=2024-03&discoveredTo=2024-02-29")[-1]
        self.assertEqual(row["发现时间（东八区）"], "2024-02-29T23:59:59+08:00")
        for second, label in enumerate(("报缺", "开始处理", "记录恢复", "归档")):
            self.assertEqual(row[label + "时间（东八区）"], f"2024-03-01T00:00:0{second}+08:00")
        self.assertEqual(self.call(did), source)
        self.assertEqual(source["history"][0]["at"], "2024-02-29T16:00:00Z")

    def test_discovery_stays_with_first_report_while_recovery_follows_resubmission(self):
        item = self.report("2024-04-01T00:00:00", discoveredAt="2024-03-31T23:59:59")
        path = item["id"] + "/actions"
        query = "discoveredTo=2024-03-31&month=2024-04"
        with patch.object(defects, "now", return_value="2024-04-02T00:00:00+08:00"):
            first = self.call(path, dict(action="submit", version=1, note="虚构初报", recoveredAt="2024-04-01T00:00"))
            self.compare(query + "&recovery=lt1h", [first])
            returned = self.call(path, dict(action="return", version=2, note="虚构退回"), "reviewer")
            self.compare(query + "&recovery=unknown", [returned])
            self.call(path, dict(action="submit", version=3, note="虚构更正", recoveredAt="2024-04-01T00:59:59"))
            archived = self.call(path, dict(action="archive", version=4), "reviewer")
        self.compare(query + "&recovery=1to24h&elapsed=gte24h", [archived])
        self.compare("discoveredFrom=2024-04-01", [])
        self.assertEqual(self.call("stats?" + query)["averageRecoverySeconds"], 3600)
        self.assertEqual([e["recoverySeconds"] for e in archived["history"] if e["action"] == "submit"], [1, 3600])

    def test_renamed_category_formula_text_multiline_and_zero(self):
        category = self.call("categories", dict(deviceType="逆变器", name="＋虚构类别", limitHours=3))
        item = self.report("2024-03-01T00:00:00", categoryId=category["id"], discoveredAt="2024-03-01T00:00",
                           description='\ufeff \t＝虚构,"说明"\r\n第二行', location="-虚构位置", lostKwh=0)
        with patch.object(defects, "now", return_value=item["reportedAt"]):
            path = item["id"] + "/actions"
            self.call(path, dict(action="submit", note="@虚构结果", version=1, recoveredAt=item["discoveredAt"]))
            archived = self.call(path, dict(action="archive", version=2), "reviewer")
        self.call("categories/" + category["id"], dict(name="=虚构新名", enabled=False, limitHours=3,
                                                      version=1, reason="虚构调整"), method="PUT")
        self.compare(PERIOD, [archived])
        rows = self.export(PERIOD)
        self.assertEqual((rows[0]["平均流程耗时（秒）"], rows[0]["平均发现至记录恢复历时（秒）"]), ("0", "0"))
        group, = [r for r in rows if r["行类型"] == "缺陷类别"]
        self.assertEqual(group["分组名称"], "'=虚构新名")
        detail = rows[-1]
        for column, key in (("报缺时类别", "categoryName"), ("缺陷描述", "description"),
                            ("位置", "location"), ("处理结果", "result")):
            self.assertEqual(detail[column], "'" + archived[key])
        self.assertEqual(detail["损失电量（kWh）"], "0")
        self.assertEqual(self.call(item["id"]), archived)

    def test_invalid_period_and_station_rejected_by_all_three_reads(self):
        for path in ("", "stats", "stats/export"):
            for query in ("startDate=", "endDate=2024-02-29&endDate=2024-02-29", "endDate=2023-02-29",
                          "startDate=20240229", "endDate=2024-03-01T01:00", "startDate=2024-2-1",
                          "startDate=2024-03-01&endDate=2024-02-29", "month=2024-03&startDate=2024-03-01",
                          "month=2024-03&endDate=2024-03-31", "stationId=S2", "discoveredAt=2024-02-29",
                          "discoveredFrom=", "discoveredTo=2023-02-29", "discoveredFrom=20240229",
                          "discoveredTo=2024-03-01T00:00", "discoveredTo=2024-02-29&discoveredTo=2024-02-29",
                          "discoveredFrom=2024-03-01&discoveredTo=2024-02-29",
                          "discoveredTo=2024-02-29&month=2024-03&startDate=2024-03-01"):
                with self.subTest(path=path, query=query):
                    self.reject(400, path + "?" + query)
            self.reject(403, path + "?" + PERIOD + "&discoveredFrom=2024-02-28", sid="S2")
        self.reject(404, "stats/export", {})


class ExportHttpTest(unittest.TestCase):
    fixture = test_accounts_http.AccountServerTest
    setUp = fixture.setUp
    start = fixture.start
    request = fixture.request
    login = fixture.login

    def download(self, site, query, headers):
        path = f"/api/stations/{site}/defects/stats/export?" + query
        with closing(HTTPConnection("127.0.0.1", self.port, timeout=5)) as client:
            client.request("GET", path, headers=headers)
            response = client.getresponse()
            self.assertEqual(response.status, 200)
            self.assertEqual(response.getheader("Content-Type"), "text/csv; charset=utf-8")
            fallback, encoded = response.getheader("Content-Disposition").split("; filename*=UTF-8''")
            self.assertEqual(fallback, f'attachment; filename="{site}-defects-stats.csv"')
            self.assertEqual(unquote(encoded), f"电力云平台-{site}-defects-stats.csv")
            text = response.read().decode("utf-8")
        self.assertTrue(text.startswith("\ufeff"))
        return list(csv.DictReader(io.StringIO(text[1:], newline="")))

    def exercise(self, local):
        self.start(local=local)
        roles = {"operator": "S1", "reviewer": "S1", "manager": "S2"}
        if local:
            auth = {r: {"Authorization": "Bearer " + self.login(r, sid)} for r, sid in roles.items()}
        else:
            auth = {r: {"X-Demo-Role": r} for r in roles}
        operator, reviewer, manager = auth["operator"], auth["reviewer"], auth["manager"]
        base = "stations/S1/defects"
        export = base + "/stats/export"
        period = "startDate=2023-12-31&endDate=2024-01-01"
        with patch.object(defects, "now", return_value="2023-12-31T23:59:59+08:00"):
            body = dict(REPORT, discoveredAt="2023-11-30T23:59:59")
            first = self.request(base, method="POST", body=body, headers=operator)
        with patch.object(defects, "now", return_value="2024-01-01T00:00:00+08:00"):
            second = self.request(base, method="POST", body=dict(REPORT, deviceId="S1-D2"), headers=operator)
            detail = base + "/" + first["id"]
            submit = dict(action="submit", version=first["version"], note="虚构跨年结果")
            current = self.request(detail + "/actions", method="POST", body=submit, headers=operator)
            self.request(detail + "/actions", method="POST", body=submit, headers=operator, status=409)
        records = self.request(base + "?" + period, headers=reviewer)
        stats = self.request(base + "/stats?" + period, headers=operator)
        self.assertEqual([r["id"] for r in records], [second["id"], first["id"]])
        self.assertEqual(stats["total"], 2)
        rows = self.download("S1", period, reviewer)
        self.assertEqual(rows, self.download("S1", period, operator))
        self.assertEqual([r["缺陷编号"] for r in rows if r["行类型"] == "明细"], [r["id"] for r in records])
        self.assertEqual(rows[-1]["当前状态"], "待审核")
        self.assertEqual(self.request(base + "?deviceId=S1-D1", headers=reviewer), [records[-1]])
        self.assertEqual(self.request(detail, headers=reviewer), current)
        self.assertEqual(self.request(detail + "/history", headers=reviewer), current["history"])
        dates = "discoveredFrom=2023-11-30&discoveredTo=2023-11-30"
        selection = period + "&" + dates
        self.assertEqual(self.request(base + "?" + selection, headers=reviewer), [records[-1]])
        self.assertEqual(self.request(base + "/stats?" + selection, headers=operator)["total"], 1)
        filtered = self.download("S1", selection, reviewer)
        self.assertEqual([r for r in filtered if r["行类型"] == "明细"], [rows[-1]])
        self.assertEqual(self.download("S1", "month=2024-01&" + dates, operator), [])
        self.assertEqual(self.download("S2", dates, manager), [])
        invalid = self.request(export + "?discoveredFrom=2024-02-30", headers=operator, status=400)
        self.assertIn("发现", invalid["error"])
        self.assertEqual(self.download("S2", period, manager), [])
        other = self.download("S2", "month=2026-11", manager)
        self.assertEqual({row["电站编号（虚构样例）"] for row in other}, {"S2"})
        self.assertEqual([row["设备编号"] for row in other if row["行类型"] == "明细"], ["S2-D5"])
        self.request(export.replace("/S1/", "/S2/"), headers=operator, status=403)
        self.request(detail.replace("/S1/", "/S2/"), headers=manager, status=404)
        error = self.request(export + "?" + period + "&month=2024-01", headers=operator, status=400)
        self.assertIn("报缺月份", error["error"])
        if local:
            self.request(export, status=401)
            self.request(export + "?" + period, headers=manager, status=403)
            self.request(export + "?" + dates, headers=manager, status=403)
        else:
            self.assertEqual(rows, self.download("S1", period, manager))
            self.assertEqual(filtered, self.download("S1", selection, manager))

        self.request(detail + "/actions", method="POST", headers=reviewer,
                     body=dict(action="archive", version=current["version"]))
        query = "?month=2023-12&" + dates
        case, = self.request("stations/S1/knowledge/shares" + query, headers=reviewer)
        archived, = self.request(base + query, headers=reviewer)
        for key in ("id", "discoveredAt", "reportedAt", "archivedAt"):
            self.assertEqual(case[key], archived[key])

    def test_demo_roles(self):
        self.exercise(local=False)

    def test_station_accounts(self):
        self.exercise(local=True)
