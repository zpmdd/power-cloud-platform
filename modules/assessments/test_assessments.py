"""两个细则考核的虚构样例与业务边界。"""

import csv
import io
import json
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from datetime import datetime, timedelta
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
from threading import Barrier, Thread
from unittest.mock import patch
from urllib.parse import parse_qs, urlencode, urlsplit

import changes
import database
import testkit
import server
from domain import Problem
from modules import activity, assessments


class RecordTraceTests(unittest.TestCase):
    """仅核对虚构的初登依据、原值和留存笔展示。"""

    def entry(self):
        at = "2033-01-02T09:00:00+08:00"
        first = dict(action="register", version=1, role="operator", at=at, note="虚构登记说明")
        return dict(stationId="example", id="sample", month="2033-01", registeredAt=at,
                    version=1, status="pending", itemName="虚构考核项", history=[first])

    def test_manual_and_legacy_registration(self):
        record = self.entry()
        initial = assessments.withdrawals.initial_values(record)
        view = assessments.withdrawals.trace(record, initial, "operator")
        self.assertEqual((view["source"], view["active"], view["withdrawalCandidate"]), ("manual", True, True))
        self.assertTrue(view["supportsWithdrawal"])
        self.assertIsNone(view["withdrawalBlockReason"])
        basis = dict(stationId="example", month="2033-01", recordId="sample", version=1,
                     reason="虚构误录说明", confirmed=True)
        self.assertEqual(assessments.withdrawals.verify_basis(view, basis), basis["reason"])
        old = assessments.withdrawals.trace(record, None, "operator")
        self.assertEqual((old["source"], old["active"], old["withdrawalCandidate"]), ("unknown", True, False))
        self.assertEqual(old["registration"], record["history"][0])
        self.assertIsNone(old["initial"])
        self.assertTrue(old["withdrawalBlockReason"])

    def test_material_and_confirmation_keep_registration(self):
        record = dict(self.entry(), supplement={"original": {"unit": "分", "value": "1.00"}})
        initial = assessments.withdrawals.initial_values(record)
        self.assertTrue(initial["hasSupplement"])
        self.assertNotIn("supplement", initial)
        self.assertFalse(assessments.withdrawals.trace(record, initial, "operator")["withdrawalCandidate"])
        record = self.entry()
        initial = assessments.withdrawals.initial_values(record)
        event = dict(action="confirm", version=2, role="reviewer", at="2033-01-03T09:00:00+08:00", note="虚构说明")
        confirmed = dict(record, version=2, status="confirmed", history=[*record["history"], event])
        view = assessments.withdrawals.trace(confirmed, initial, "operator")
        self.assertEqual((view["initial"]["version"], view["record"]["version"]), (1, 2))
        self.assertTrue(view["active"])
        self.assertFalse(view["withdrawalCandidate"])

    def test_retained_record_by_original_id(self):
        record = self.entry()
        initial = assessments.withdrawals.initial_values(record)
        exit_event = dict(action="withdraw", version=2, role="operator", at="2033-01-03T09:00:00+08:00",
                          note="虚构误录说明")
        retained = dict(record, version=2, history=[*record["history"], exit_event])
        view = assessments.withdrawals.trace(retained, initial, "operator")
        self.assertEqual((view["recordId"], view["initial"]["id"]), (record["id"], record["id"]))
        self.assertEqual(view["registration"], record["history"][0])
        self.assertEqual(view["withdrawal"], dict(version=2, reason=exit_event["note"],
                                                  role=exit_event["role"], at=exit_event["at"]))
        self.assertEqual((view["initial"]["version"], view["record"]["version"]), (1, 2))
        self.assertEqual(view["record"]["itemName"], initial["itemName"])
        self.assertEqual(view["record"]["status"], initial["status"])
        self.assertFalse(view["active"])
        self.assertFalse(view["withdrawalCandidate"])
        self.assertTrue(view["withdrawalBlockReason"])
        summary = changes._changes("example", "assessments", ["sample", "withdraw"], view)
        self.assertEqual(list(summary), [("assessment", "撤回考核误录", "sample", 2)])


class ProgressBasisTests(unittest.TestCase):
    """仅核对虚构内存成员与已存进度的展示。"""

    def test_ordered_members_and_initial_version(self):
        row = dict(stationId="example", month="2033-01", id="sample-2", version=1, status="pending",
                   original=dict(unit="分", reference="虚构原单甲", value="1"))
        groups = assessments.progress.bases([row, dict(row, id="sample-1", version=2)], {},
                                           source_check=assessments._source_complete)
        group, = groups.values()
        self.assertIsNone(assessments.progress.block_reason(group))
        self.assertEqual((group["progressVersion"], group["groupProgress"]), (0, None))
        self.assertEqual(group["members"], [dict(recordId="sample-1", version=2, status="pending"),
                                            dict(recordId="sample-2", version=1, status="pending")])

    def test_retained_progress_starts_at_known_version(self):
        row = dict(stationId="example", month="2033-01", id="sample-1", version=1, status="pending")
        key = assessments.progress.group_id(row, dict(unit="分"))
        before = dict(id=key, version=2, status="pending", at="2033-01-02T09:00:00+08:00")
        after = dict(id=key, version=3, status="processing", at="2033-01-03T09:00:00+08:00")
        group = dict(stationId=row["stationId"], month=row["month"], groupId=key,
                     groupProgress=after, progressVersion=3)
        entry = dict(version=3, before=before, after=after, role="operator", at=after["at"],
                     reason="虚构进度说明", source="group",
                     members=[dict(recordId=row["id"], version=row["version"], status=row["status"])])
        view = assessments.progress.history_view(group, [entry])
        self.assertEqual(view["history"], [entry])
        self.assertEqual(view["groupProgress"], after)
        self.assertFalse(view["historyComplete"])


class AssessmentTests(unittest.TestCase):
    def setUp(self):
        self.db = testkit.module_db(self)
        self.db.begin_write()
        assessments.initialize(self.db)
        self.entry = dict(month="2027-01", itemId="S1-I2", value=5, kind="penalty",
                          amountFen=101, note="  虚构样例 · 响应时间记录  ")
        self.approval = dict(version=1, note="  已核对  ")

    def call(self, path="", *, method="GET", sid="S1", role="operator", query="", body=None):
        result = assessments.handle(self.db, method, sid, path.split("/") if path else [],
                                    parse_qs(query, keep_blank_values=True), role, body or {})
        return json.loads(json.dumps(result, allow_nan=False))

    def reject(self, status, *args, **kwargs):
        with self.assertRaises(Problem) as raised:
            self.call(*args, **kwargs)
        self.assertEqual(raised.exception.status, status)

    def export(self, query, annual=False, **kwargs):
        name, mime, content = self.call("annual/export" if annual else "export", query=query, **kwargs)
        self.assertTrue(name.endswith(".csv"))
        self.assertEqual(mime, "text/csv")
        self.assertTrue(content.startswith("\ufeff"))
        rows = list(csv.reader(io.StringIO(content[1:])))
        self.assertIn("虚构", rows[0][0])
        self.assertTrue(all(len(row) == len(rows[0]) for row in rows))
        return rows[1:]

    def test_original_progress_applies_to_both_lines_without_touching_the_ledger(self):
        original = dict(reference="虚构原单甲", unit="分", value="3.00", totalYuan="10.8000")
        entry = dict(self.entry, supplement=dict(original=original))
        first = self.call(method="POST", body=dict(entry, groupStatus="pending"))
        second = self.call(method="POST", body=entry)
        self.assertEqual(first["groupProgress"], second["groupProgress"])
        path = "groups/" + first["groupProgress"]["id"]
        group = self.call(path, query="month=2027-01")
        body = {field: group[field] for field in ("stationId", "month", "groupId", "members", "progressVersion")}
        body.update(groupStatus="processing", confirmed=True, reason="虚构整组核对")
        self.call(path + "/progress", method="POST", body=body)
        result = self.call(query="month=2027-01&groupStatus=processing")
        self.assertEqual({line["id"] for line in result["records"]}, {first["id"], second["id"]})
        for line in result["records"]:
            self.assertEqual(line["groupProgress"]["version"], 2)
            self.assertEqual(line["original"], original)
            self.assertEqual((line["status"], line["amountFen"], line["version"]), ("pending", 101, 1))

    def test_annual_groups_and_drilldowns(self):
        report = self.call("annual", query="year=2026")
        self.assertEqual([m["month"] for m in report["months"]], [f"2026-{i:02}" for i in range(1, 13)])
        self.assertEqual([m["count"] for m in report["months"]], [0] * 9 + [3, 3, 3])
        self.assertEqual(report["total"], dict(count=9, rewardCount=6, penaltyCount=3,
                                                rewardFen=495150, penaltyFen=50930,
                                                pendingCount=6, confirmedCount=3))
        self.assertEqual({r["unit"] for r in report["units"]}, {"分钟", "次", "项"})
        for dimension in ("unit", "month"):
            grouped = report[dimension + "s"]
            for key, expected in report["total"].items():
                self.assertEqual(sum(r[key] for r in grouped), expected)
            exported = self.export("year=2026&group=" + dimension, annual=True)
            self.assertEqual(len(exported), len(grouped) + 1)
            self.assertEqual(exported[-1], ["S1", "2026", "全年合计", "6", "4951.50", "3",
                                            "509.30", "6", "3", "9"])
            for row, line in zip(grouped, exported):
                self.assertEqual(line[2], row[dimension])
                query = {dimension: row[dimension]}
                if dimension == "unit":
                    query["year"] = "2026"
                for param, value in (("kind", "reward"), ("kind", "penalty"),
                                     ("status", "pending"), ("status", "confirmed")):
                    details = self.call(query=urlencode({**query, param: value}))
                    self.assertEqual(len(details["records"]), row[value + "Count"])
                    self.assertTrue(all(r[param] == value and r[dimension] == row[dimension]
                                        for r in details["records"]))
                    if param == "kind":
                        self.assertEqual(details[value + "Fen"], row[value + "Fen"])

    def test_cross_year_empty_period_and_confirmation_exports(self):
        empty = self.call("annual", query="year=2027")
        self.assertEqual(empty["units"], [])
        self.assertEqual([r["count"] for r in empty["months"]], [0] * 12)
        self.assertEqual(self.export("month=2027-03"), [])
        self.assertEqual(self.export("year=2027&group=month", annual=True)[0][3:], ["0", "0.00", "0", "0.00", "0", "0", "0"])
        self.call(method="POST", body=dict(self.entry, month="2026-12", amountFen=999999999))
        first = self.call(method="POST", body=dict(self.entry, amountFen=1))
        second = self.call(method="POST", body=dict(self.entry, month="2027-02", amountFen=999999999))
        self.call(method="POST", body=dict(self.entry, month="2027-02", kind="reward", amountFen=29))
        before = self.call("annual", query="year=2027")
        self.assertEqual((before["total"]["penaltyFen"], before["total"]["rewardFen"]), (10**9, 29))
        self.assertEqual(len(before["units"]), 1)
        path = first["id"] + "/confirm"
        self.call(path, method="POST", role="reviewer", body=self.approval)
        self.reject(409, path, method="POST", role="reviewer", body=self.approval)
        after = self.call("annual", query="year=2027")
        self.assertEqual(after["total"], dict(before["total"], pendingCount=2, confirmedCount=1))
        self.assertEqual(after["months"][0]["confirmedCount"], 1)
        self.assertEqual(after["units"][0]["confirmedCount"], 1)
        query = "year=2027&kind=penalty&" + urlencode({"unit": "分钟"})
        for status, record, amount, name in (("confirmed", first, "0.01", "已确认"),
                                             ("pending", second, "9999999.99", "待处理")):
            filtered = query + "&status=" + status
            lines = self.export(filtered, role="manager")
            self.assertEqual([r[-1] for r in lines], [r["id"] for r in self.call(query=filtered)["records"]])
            self.assertEqual(len(lines), 1)
            self.assertEqual(lines[0][1:8], [record["month"], record["itemName"], "分钟", "5", "惩罚", amount, name])
        self.assertEqual(self.export("year=2027&group=unit", annual=True)[0][3:7],
                         ["1", "0.29", "2", "10000000.00"])

    def test_range_keeps_empty_months_and_reconciles_both_groups(self):
        # 两端都有记录，中间空一个月。相邻月份及下一年的同月均在范围外。
        for month in ("2027-01", "2027-05", "2028-02"):
            self.call(method="POST", body=dict(self.entry, month=month))
        for month, fen in (("2027-02", 1), ("2027-04", 999999999)):
            self.call(method="POST", body=dict(self.entry, month=month, itemId="S1-I1",
                                               kind="reward", amountFen=fen))
        penalty = self.call(method="POST", body=dict(self.entry, month="2027-04", amountFen=20705))
        query = "year=2027&startMonth=02&endMonth=4"
        before = self.call("annual", query=query)
        self.assertEqual(before["total"]["pendingCount"], 3)
        self.call(penalty["id"] + "/confirm", method="POST", role="reviewer", body=self.approval)
        report = self.call("annual", query=query)
        details = self.call(query=query)
        for result in (report, details):
            self.assertEqual((result["periodType"], result["year"], result["startMonth"], result["endMonth"]),
                             ("range", "2027", 2, 4))
        self.assertEqual([(row["month"], row["count"]) for row in report["months"]],
                         [("2027-02", 1), ("2027-03", 0), ("2027-04", 2)])
        self.assertEqual({row["unit"] for row in report["units"]}, {"次", "分钟"})
        self.assertEqual(report["total"], dict(count=3, rewardCount=2, rewardFen=1000000000,
                                               penaltyCount=1, penaltyFen=20705, pendingCount=2, confirmedCount=1))
        self.assertEqual((details["rewardFen"], details["penaltyFen"]), (1000000000, 20705))
        for group in ("month", "unit"):
            groups = report[group + "s"]
            for key, value in report["total"].items():
                self.assertEqual(sum(row[key] for row in groups), value)
            exported = self.export(query + "&group=" + group, annual=True)
            self.assertEqual(len(exported), len(groups) + 1)
            self.assertEqual(exported[-1], ["S1", "2027-02 至 2027-04", "区间合计", "2", "10000000.00",
                                            "1", "207.05", "2", "1", "3"])
        filtered = query + "&" + urlencode(dict(unit="分钟", status="confirmed", kind="penalty"))
        self.assertEqual([row["id"] for row in self.call(query=filtered)["records"]], [penalty["id"]])
        self.assertEqual(self.export(filtered)[0][-2:], ["2", penalty["id"]])
        self.assertEqual(self.call("export", query=filtered)[0], "S1-assessments-2027-02_to_2027-04.csv")
        self.assertEqual(self.call("annual/export", query=query + "&group=unit")[0],
                         "S1-assessments-2027-02_to_2027-04-unit.csv")

    def test_explicit_ranges_stay_distinct_from_month_and_year(self):
        single = "year=2026&startMonth=11&endMonth=11"
        full = "year=2026&startMonth=1&endMonth=12"
        for original, ranged, mode in (("month=2026-11", single, "month"), ("year=2026", full, "year")):
            self.assertEqual(self.call(query=original)["periodType"], mode)
            self.assertEqual(self.call(query=ranged)["periodType"], "range")
            self.assertEqual(self.call(query=original)["records"], self.call(query=ranged)["records"])
            self.assertEqual(self.export(original), self.export(ranged))
            self.assertNotEqual(self.call("export", query=original)[0], self.call("export", query=ranged)[0])
        self.assertEqual(len(self.call("annual", query=single)["months"]), 1)
        self.assertEqual(self.call("annual", query=full)["total"], self.call("annual")["total"])
        self.assertEqual(self.export(full, annual=True)[-1][2], "区间合计")
        empty = "year=2026&startMonth=3&endMonth=5"
        report = self.call("annual", query=empty)
        self.assertEqual([m["count"] for m in report["months"]], [0, 0, 0])
        self.assertEqual(report["units"], [])
        self.assertFalse(any(report["total"].values()))
        self.assertEqual(self.export(empty), [])
        self.assertEqual(self.export(empty + "&group=unit", annual=True)[0][-1], "0")

    def test_reject_ambiguous_and_invalid_ranges_on_all_exports_and_queries(self):
        base = "year=2026&startMonth=2&endMonth=4"
        invalid = ["startMonth=2&endMonth=4", "year=2026&startMonth=2", "year=2026&endMonth=4",
                   "year=2026&startMonth=4&endMonth=2", "year=0000&startMonth=1&endMonth=2",
                   base + "&month=2026-02", base + "&startMonth=2", base + "&endMonth=4"]
        for value in ("", "0", "00", "13", "-1", "002", "2.0", "2026-02", "2027-01", "+2"):
            invalid.extend([f"year=2026&startMonth={value}&endMonth=12",
                            f"year=2026&startMonth=1&endMonth={value}"])
        for path in ("", "export", "annual", "annual/export"):
            for query in invalid:
                with self.subTest(path=path, query=query):
                    self.reject(400, path, query=query)

    def test_snapshot_unit_and_csv_cell_safety(self):
        row = self.call(method="POST", body=self.entry)
        self.db.execute("UPDATE assessments_records SET unit=?, itemName=? WHERE stationId=? AND id=?",
                        ("旧单位", "  ＝示例,字段", "S1", row["id"]))
        assessments.initialize(self.db)
        historical = self.call("annual", query="year=2027")
        self.assertEqual(historical["units"][0]["unit"], "旧单位")
        query = "month=2027-01&" + urlencode({"unit": "旧单位"})
        self.assertIn("旧单位", self.call(query=query)["availableUnits"])
        self.assertEqual(self.export(query)[0][2:4], ["'  ＝示例,字段", "旧单位"])
        period = "year=2027&startMonth=1&endMonth=3"
        self.assertEqual(self.call("annual", query=period)["units"], historical["units"])
        self.assertEqual(self.export(period + "&" + urlencode({"unit": "旧单位"})), self.export(query))
        self.assertEqual(self.call(row["id"])["itemName"], "  ＝示例,字段")
        self.reject(400, query=query, role="manager", sid="S2")

    def test_snapshot_binds_report_station_period_and_filters_even_when_empty(self):
        empty = "year=2027"
        details = self.call(query=empty)["snapshot"]
        annual = self.call("annual", query=empty)["snapshot"]
        self.assertNotEqual(details, annual)
        for source, path, snapshot in (("", "export", details), ("annual", "annual/export", annual)):
            self.assertRegex(snapshot, r"^[0-9a-f]{64}$")
            signed = empty + "&snapshot=" + snapshot
            self.assertEqual(self.call(path, query=signed), self.call(path, query=empty))
            self.reject(400, source, query=signed)
            self.reject(403, path, query=signed, sid="S2")
            self.reject(409, path, query=signed, sid="S2", role="manager")
            for invalid in ("", "0" * 63, "0" * 65, "A" * 64, "g" * 64, snapshot + "&snapshot=" + snapshot):
                self.reject(400, path, query=empty + "&snapshot=" + invalid)
            for changed in ("year=2028", empty + "&startMonth=1&endMonth=12",
                            empty + "&startMonth=1&endMonth=2"):
                self.reject(409, path, query=changed + "&snapshot=" + snapshot)
        self.reject(409, "annual/export", query=empty + "&snapshot=" + details)
        self.reject(409, "export", query=empty + "&snapshot=" + annual)
        for change in ("kind=penalty", "status=pending", urlencode(dict(unit="分钟"))):
            self.reject(409, "export", query=f"{empty}&{change}&snapshot={details}")

    def test_equivalent_periods_and_distinct_filter_modes(self):
        for source, path in (("", "export"), ("annual", "annual/export")):
            default = "month=2026-11" if not source else "year=2026"
            self.assertEqual(self.call(source), self.call(source, query=default))
            query = "year=2026&startMonth=09&endMonth=11"
            equivalent = "endMonth=11&year=2026&startMonth=9"
            data = self.call(source, query=query)
            self.assertEqual(self.call(source, query=equivalent), data)
            self.assertEqual(self.call(path, query=equivalent + "&snapshot=" + data["snapshot"]),
                             self.call(path, query=query))
            # 九月为空，去掉九月不会改变任何奖惩记录。
            self.reject(409, path, query="year=2026&startMonth=10&endMonth=11&snapshot=" + data["snapshot"])
        pending = self.call(query="month=2026-11&kind=penalty")
        for query in ("year=2026&startMonth=11&endMonth=11&kind=penalty",
                      "month=2026-11&kind=penalty&status=pending",
                      "month=2026-11&" + urlencode(dict(unit="分钟"))):
            self.assertEqual(self.call(query=query)["records"], pending["records"])
            self.reject(409, "export", query=query + "&snapshot=" + pending["snapshot"])

    def test_annual_snapshot_tracks_source_even_when_both_groups_stay_equal(self):
        period = "year=2027&startMonth=1&endMonth=3"

        def summary():
            data = self.call("annual", query=period)
            self.assertNotIn("records", data)
            return data.pop("snapshot"), data

        # 两组独立虚构数据只差记录编号，登记时间、金额、状态、月份和单位均相同。
        with patch.object(assessments, "now", return_value="2027-01-01T09:00:00+08:00"):
            self.db.begin_write()
            self.db.execute("SAVEPOINT first_sample")
            first = self.call(method="POST", body=self.entry)
            original, visible = summary()
            self.db.execute("ROLLBACK TO first_sample")
            self.db.execute("RELEASE first_sample")
            second = self.call(method="POST", body=self.entry)
        self.assertNotEqual(first["id"], second["id"])
        replacement, current = summary()
        self.assertEqual(current, visible)
        self.assertNotEqual(replacement, original)
        for group in ("month", "unit"):
            query = period + "&group=" + group
            self.reject(409, "annual/export", query=query + "&snapshot=" + original)
            self.assertEqual(self.export(query + "&snapshot=" + replacement, annual=True),
                             self.export(query, annual=True))

        # 在隔离测试库模拟只改变版本、只改变考核值的两次修订。
        for change in ("version=version+1", "value=value+1"):
            before, _ = summary()
            detail = self.call(query=period)["snapshot"]
            self.db.execute(f"UPDATE assessments_records SET {change} WHERE stationId=? AND id=?",
                            ("S1", second["id"]))
            self.assertEqual(summary()[1], visible)
            self.reject(409, "annual/export", query=period + "&snapshot=" + before)
            self.reject(409, "export", query=period + "&snapshot=" + detail)

    def test_unrelated_changes_leave_snapshot_valid(self):
        period = "year=2027&startMonth=1&endMonth=3"
        selected = period + "&kind=penalty"
        self.call(method="POST", body=self.entry)
        detail = self.call(query=selected)["snapshot"]
        annual = self.call("annual", query=period)["snapshot"]
        for month in ("2026-12", "2027-04", "2028-01"):
            self.call(method="POST", body=dict(self.entry, month=month))
        self.export(period + "&snapshot=" + annual, annual=True)
        self.call(method="POST", body=dict(self.entry, kind="reward"))
        self.assertEqual(len(self.export(selected + "&snapshot=" + detail)), 1)
        self.reject(409, "annual/export", query=period + "&snapshot=" + annual)

    def test_report_filters_and_authorization(self):
        for query in ("year=2026&month=2026-11", "year=0000", "year=2026&year=2025", "year=", "kind=all",
                      "unit=", "unit=a&unit=b", "status=done", "stationId=S2"):
            for path in ("", "export"):
                self.reject(400, path, query=query)
        for query in ("year=202", "year=2026&year=2027", "month=2026-12", "status=pending", "group=other"):
            for path in ("annual", "annual/export"):
                self.reject(400, path, query=query)
        for path in ("annual", "annual/export", "export"):
            for role in ("reviewer", "operator"):
                self.reject(403, path, sid="S2", role=role)
            with self.assertRaises(Problem) as denied:
                server.route(self.db, "GET", urlsplit("/api/stations/S1/assessments/" + path),
                             "manager", {}, allowed_stations=["S2"])
            self.assertEqual(denied.exception.status, 403)
        for role in ("operator", "reviewer", "manager"):
            self.assertEqual(len(self.export("year=2026", role=role)), 9)
            self.assertEqual(len(self.export("year=2026&group=unit", annual=True, role=role)), 4)
        other = self.export("year=2026", role="manager", sid="S2")
        self.assertTrue(all(row[0] == "S2" and row[-1].startswith("S2-") for row in other))
        self.assertEqual(self.call("annual", role="manager", sid="S2")["total"]["rewardFen"], 391800)

    def test_initialization_is_idempotent_and_transactional(self):
        initial = self.call()
        assessments.initialize(self.db)
        self.assertEqual(self.call(), initial)
        self.assertEqual(self.db.execute("SELECT count(*) FROM assessments_history").fetchone()[0], 24)
        self.assertTrue(self.db.in_transaction)
        self.db.rollback()
        self.assertEqual(testkit.contents(self.db), {
            "assessments_records": [], "assessments_history": [], "assessments_manual_entries": [],
            "assessments_supplements": [], "assessments_progress": [], "assessments_progress_history": [],
        })
        assessments.initialize(self.db)
        self.assertEqual(self.call(), initial)

    def test_catalog_month_status_and_amounts(self):
        data = self.call()
        self.assertIn("虚构", data["notice"])
        self.assertEqual((data["stationId"], data["month"]), ("S1", "2026-11"))
        self.assertEqual(len(data["items"]), 3)
        self.assertEqual((data["rewardFen"], data["penaltyFen"]), (165050, 20705))
        self.assertEqual([r["status"] for r in data["records"]], ["pending", "pending", "confirmed"])
        for row in data["records"]:
            self.assertIn(dict(id=row["itemId"], name=row["itemName"], unit=row["unit"]), data["items"])
            self.assertIs(type(row["amountFen"]), int)
        result = self.call(query="month=2026-10&status=confirmed")
        self.assertEqual(self.call(query="month=2026-10")["penaltyFen"], 18025)
        self.assertEqual([r["month"] for r in result["records"]], ["2026-10"])
        self.assertEqual((result["rewardFen"], result["penaltyFen"]), (125050, 0))
        pending = self.call(query="status=pending")
        self.assertEqual((pending["rewardFen"], pending["penaltyFen"]), (40000, 20705))
        empty = self.call(query="month=2027-01")
        self.assertEqual((empty["records"], empty["rewardFen"], empty["penaltyFen"]), ([], 0, 0))
        self.assertEqual(empty["items"], data["items"])

    def test_register_confirm_and_history_survive_reinitialization(self):
        created = self.call(method="POST", body=self.entry)
        self.assertIn("虚构", created["notice"])
        rid = created["id"]
        self.assertEqual((created["status"], created["version"]), ("pending", 1))
        self.assertEqual(created["history"][0]["at"], created["registeredAt"])
        self.assertEqual(self.call(rid, role="manager"), created)
        self.assertEqual(self.call(query="month=2027-01&status=pending")["penaltyFen"], 101)
        confirmed = self.call(rid + "/confirm", method="POST", role="reviewer", body=self.approval)
        self.assertEqual((confirmed["status"], confirmed["version"]), ("confirmed", 2))
        self.assertEqual([(e["version"], e["action"], e["role"], e["note"]) for e in confirmed["history"]],
                         [(1, "register", "operator", self.entry["note"].strip()),
                          (2, "confirm", "reviewer", "已核对")])
        for event in confirmed["history"]:
            self.assertEqual(datetime.fromisoformat(event["at"]).utcoffset(), timedelta(hours=8))
        assessments.initialize(self.db)
        self.assertEqual(self.call(rid), confirmed)
        self.assertEqual(self.call(query="month=2027-01&status=pending")["records"], [])
        self.assertEqual(self.call(query="month=2027-01&status=confirmed")["penaltyFen"], 101)

    def test_confirmation_only_once_with_matching_version(self):
        rid = self.call(query="status=pending")["records"][0]["id"]
        action = rid + "/confirm"
        for version, status in ((True, 400), ("1", 400), (1.0, 400), (0, 409), (2, 409)):
            self.reject(status, action, method="POST", role="reviewer", body=dict(self.approval, version=version))
        for invalid in ({"note": "  "}, {"note": "字" * 1001}, {"amountFen": 1}, {"role": "manager"}):
            self.reject(400, action, method="POST", role="reviewer", body={**self.approval, **invalid})
        self.assertEqual(len(self.call(rid)["history"]), 1)
        saved = self.call(action, method="POST", role="reviewer", body=self.approval)
        for version in (1, 2):
            self.reject(409, action, method="POST", role="reviewer", body=dict(self.approval, version=version))
        assessments.initialize(self.db)
        self.assertEqual(self.call(rid), saved)

    def test_station_and_role_boundaries(self):
        other = self.call(sid="S2", role="manager")
        self.assertTrue(all(r["stationId"] == "S2" for r in other["records"]))
        rid = other["records"][0]["id"]
        self.reject(404, rid, role="manager")
        self.reject(404, rid + "/confirm", method="POST", role="reviewer", body=self.approval)
        self.reject(404, method="POST", body=dict(self.entry, itemId=other["items"][0]["id"]))
        for role in ("operator", "reviewer", "unknown"):
            self.reject(403, sid="S2", role=role)
        for role in ("reviewer", "manager"):
            self.reject(403, method="POST", role=role, body=self.entry)
        path = self.call()["records"][0]["id"] + "/confirm"
        for role in ("operator", "manager"):
            self.reject(403, path, method="POST", role=role, body=self.approval)
        self.assertEqual(other, self.call(sid="S2", role="manager"))

    def test_input_types_bounds_and_untrusted_fields(self):
        for field in ("amountFen", "value"):
            for value in (True, 1.0, 2.3, "1", None, 0, -1, 10**9, 10**30):
                with self.subTest(field=field, value=value):
                    self.reject(400, method="POST", body={**self.entry, field: value})
        for patch in ({"month": "2026-13"}, {"month": 202611}, {"kind": "other"}, {"kind": []},
                      {"itemId": None}, {"itemId": " "},
                      {"note": None}, {"note": " \n "}, {"note": "字" * 1001}, {"unit": "次"},
                      {"id": "x"}, {"version": 1}, {"status": "confirmed"}, {"stationId": "S2"}):
            self.reject(400, method="POST", body={**self.entry, **patch})
        self.assertEqual(self.call(query="month=2027-01")["records"], [])
        for amount in (1, 999999999):
            self.call(method="POST", body=dict(self.entry, kind="reward", amountFen=amount))
        self.assertEqual(self.call(query="month=2027-01")["rewardFen"], 10**9)

    def test_invalid_filter_or_route(self):
        for query in ("month=", "month=0000-01", "month=2026-1", "month=2026-00",
                      "month=2026-11&month=2026-11", "status=", "status=done",
                      "status=pending&status=confirmed", "stationId=S2"):
            self.reject(400, query=query)
        self.reject(404, "unknown")
        self.reject(404, "unknown/confirm", method="POST", role="reviewer", body=self.approval)
        self.reject(404, method="PUT", body=self.entry)

    def test_outer_transaction_rolls_back_record_and_event_together(self):
        rid = self.call()["records"][0]["id"]
        before = self.call(rid)
        self.db.commit()
        self.db.begin_write()
        self.call(rid + "/confirm", method="POST", role="reviewer", body=self.approval)
        self.db.rollback()
        self.assertEqual(before, self.call(rid))


class AssessmentHttpTests(unittest.TestCase):
    def test_concurrent_confirmation_and_reopen(self):
        with patch.dict(server.REGISTRY, assessments=assessments):
            storage = testkit.fresh(self)
            with database.session(storage, "demo", prepare=True) as db:
                assessments.initialize(db)
                activity.initialize(db)
            with ThreadingHTTPServer(("127.0.0.1", 0), server.Handler) as http:
                http.db_path = storage
                http.purpose = "demo"
                thread = Thread(target=http.serve_forever, args=(0.05,))
                thread.start()

                def request(role, suffix="", body=None, station="S1"):
                    with closing(HTTPConnection(*http.server_address, timeout=10)) as conn:
                        conn.request("POST" if body else "GET",
                                     f"/api/stations/{station}/assessments{suffix}",
                                     json.dumps(body) if body else None,
                                     {"X-Demo-Role": role, "Content-Type": "application/json"})
                        response = conn.getresponse()
                        return response.status, json.load(response)

                try:
                    self.assertEqual(request("operator", station="S2")[0], 403)
                    status, report = request("operator", "?month=2027-02")
                    self.assertEqual((status, report["records"]), (200, []))
                    body = dict(itemId=report["items"][0]["id"], month=report["month"], kind="reward",
                                value=1, amountFen=29, note="虚构样例 · 登记")
                    self.assertEqual(request("manager", body=body)[0], 403)
                    status, saved = request("operator", body=body)
                    self.assertEqual(status, 200)
                    suffix = "/" + saved["id"]
                    barrier = Barrier(2, timeout=5)

                    def confirm(remark):
                        barrier.wait()
                        return request("reviewer", suffix + "/confirm",
                                       dict(version=saved["version"], note=remark))

                    with ThreadPoolExecutor(max_workers=2) as pool:
                        results = sorted(pool.map(confirm, ["核对甲", "核对乙"]))
                    self.assertEqual([code for code, _ in results], [200, 409])
                    self.assertIn("error", results[1][1])
                    confirmed = results[0][1]
                    self.assertEqual(request("manager", suffix), (200, confirmed))
                    self.assertEqual(len(confirmed["history"]), 2)
                    self.assertEqual(request("manager", suffix, station="S2")[0], 404)
                    self.assertEqual(request("operator", "?month=2027-02&status=confirmed")[1]["rewardFen"], 29)
                finally:
                    http.shutdown()
                    thread.join()

            with database.session(storage, "demo", prepare=True) as db:
                assessments.initialize(db)
                self.assertEqual(assessments.handle(db, "GET", "S1", [saved["id"]], {}, "manager", {}), confirmed)


if __name__ == "__main__":
    unittest.main()
