"""虚构工单在次月消缺，只有归档确认的补报才回到报缺日的损失核对。"""
import csv
from io import BytesIO, StringIO
import sqlite3
import unittest
from unittest.mock import patch
from urllib.parse import urlsplit
from zipfile import ZipFile

import domain
import server
from modules import aerial, defects, imagery
from modules.imagery.test_imagery import step, submit


DAY = "2028-02-29"
GRID = "year=2028&startMonth=2&endMonth=2&status=all"
STATS = "defects/stats/export?month=2028-02&snapshot="


class ReconciliationLossTest(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.row_factory = sqlite3.Row
        self.db.execute("PRAGMA foreign_keys=ON")
        with self.db:
            server.initialize_business(self.db)
        for module in (aerial, imagery, defects):
            clock = patch.object(module, "now", lambda: self.stamp)
            clock.start()
            self.addCleanup(clock.stop)

        # 一月有正损失，才会返回二月的跨月试算基数。三月另有独立的已报量。
        self.stamp = "2028-01-31T23:59:59+08:00"
        self.report(1)
        self.stamp = "2028-03-01T00:00:00+08:00"
        self.report(13)
        self.stamp = DAY + "T23:59:59+08:00"
        self.call("metering/daily/" + DAY, dict(version=0, reason="虚构报损", faultLossKwh=8))
        self.other = self.month(sid="S2")
        self.march = self.month(3)
        self.grid = self.call("reports/grid?" + GRID)
        self.grid_file = "reports/grid/export?" + GRID + "&snapshot=" + self.grid["snapshot"]
        self.meter_file = "metering/daily/export?month=2028-02&snapshot=" + self.month()["meter"]["snapshot"]
        self.originals = self.call(self.grid_file), self.call(self.meter_file)

    def call(self, path, body=None, role=None, sid="S1"):
        method = "GET" if body is None else "POST"
        role = role or ("manager" if body is None else "operator")
        with self.db:
            return server.route(self.db, method, urlsplit(f"/api/stations/{sid}/" + path), role, body or {})

    def reject(self, status, *args, **kwargs):
        with self.assertRaises(domain.Problem) as error:
            self.call(*args, **kwargs)
        self.assertEqual(error.exception.status, status, str(error.exception))

    def report(self, loss=None):
        fields = dict(deviceId="S1-D1", categoryId="INV-TEMP", description="虚构普通报缺")
        if loss is not None:
            fields["lostKwh"] = loss
        return self.call("defects", fields)["id"]

    def month(self, number=2, sid="S1"):
        query = f"year=2028&startMonth={number}&endMonth={number}&status=all"
        grid = self.call("reports/grid?" + query, sid=sid)
        result = self.call("reports/grid/reconciliation?" + query + "&snapshot=" + grid["snapshot"], sid=sid)
        self.assertEqual((result["stationId"], result["month"]), (sid, f"2028-{number:02}"))
        result.pop("asOf")
        return result

    def test_invalid_legacy_report_days_do_not_spill_into_following_month(self):
        # 闰日最后一秒计入二月。旧记录中的无效日、24 时或无偏移不补作三月一日。
        self.stamp = "2028-02-29T15:59:59Z"
        valid = self.report(7)
        before = self.month()
        following = before["nextMonthLoss"]
        self.assertEqual(following["reportedKwh"], 13)
        for stamp in ("2028-02-30T00:00:00+08:00", "2028-02-29T24:00:00Z", "2028-03-01T00:00:00"):
            self.stamp = stamp
            self.report(999)
        self.assertEqual([row["id"] for row in self.month()["defects"]["items"]], [valid])
        self.assertEqual(self.month()["nextMonthLoss"], following)
        self.assertEqual(self.month(3), self.march)

    def test_same_offset_boundaries_for_current_and_next_month(self):
        ids = []
        for self.stamp in ("2028-01-30T16:01:00-23:59", "2028-03-01T15:58:59.999999+23:59"):
            ids.append(self.report(2))
        self.assertCountEqual([item["id"] for item in self.month()["defects"]["items"]], ids)
        following = self.month(1)["nextMonthLoss"]
        self.assertEqual((following["total"], following["known"], following["reportedKwh"]), (2, 2, 4))
        self.assertEqual(self.month()["nextMonthLoss"]["reportedKwh"], 13)

    def test_redacted_or_changed_pair_never_alters_month_or_next_month_totals_silently(self):
        did = self.report()
        path = f"defects/{did}/actions"
        self.call(path, dict(action="submit", version=1, note="虚构测算", proposedLostKwh=0))
        self.call(path, dict(action="archive", version=2, confirmLostKwh=0), "reviewer")
        for change in ("UPDATE defects_loss_entries SET kwh=7", "DELETE FROM defects_loss_entries"):
            with self.subTest(change=change):
                with self.db:
                    self.db.execute(change)
                self.reject(409, "defects?month=2028-02")
                for month in (1, 2):
                    with self.assertRaises(domain.Problem) as error:
                        self.month(month)
                    self.assertEqual(error.exception.status, 409)
                self.assertEqual(self.month(sid="S2"), self.other)
                self.assertEqual(self.month(3), self.march)

    def check_day(self, expected, delta):
        """从真实明细独立算日差。后端只提供来源，未齐填时不把未知当零。"""
        current = self.month()
        self.assertEqual(current["gridSnapshot"], self.grid["snapshot"])
        self.assertEqual(self.call("reports/grid?" + GRID), self.grid)
        self.assertEqual((self.call(self.grid_file), self.call(self.meter_file)), self.originals)
        self.assertEqual(self.month(sid="S2"), self.other)
        self.assertEqual(self.month(3), self.march)
        march = dict(stationId="S1", month="2028-03", total=1, known=1, reportedKwh=13)
        self.assertEqual(current["nextMonthLoss"], march if any(expected.values()) else None)
        day, = [d for d in current["meter"]["days"] if d["date"] == DAY]
        self.assertEqual(day["faultLossKwh"], 8)
        self.assertEqual(self.grid["months"][0]["analysis"]["faultLossKwh"], 8)
        tickets = current["defects"]
        self.assertEqual(tickets["stats"]["total"], len(expected))
        self.assertEqual(len(tickets["items"]), len(expected))
        self.assertEqual({t["id"]: t["lostKwh"] for t in tickets["items"]}, expected)
        for ticket in tickets["items"]:
            self.assertEqual((ticket["stationId"], ticket["reportedAt"]), ("S1", DAY + "T23:59:59+08:00"))
        known = [t["lostKwh"] for t in tickets["items"] if t["lostKwh"] is not None]
        difference = day["faultLossKwh"] - sum(known) if len(known) == len(expected) else None
        self.assertEqual(difference, delta)
        self.assertEqual(self.month(1)["nextMonthLoss"], dict(stationId="S1", month="2028-02",
                         total=len(expected), known=len(known), reportedKwh=sum(known) if known else None))

        stats = self.call("defects/stats/report?month=2028-02")
        self.assertEqual(stats["snapshot"], tickets["snapshot"])
        self.assertEqual(self.call("defects?month=2028-02"), stats["items"])
        by_id = {item["id"]: item for item in stats["items"]}
        self.assertEqual(len(stats["items"]), len(expected))
        for ticket in tickets["items"]:
            item = by_id[ticket["id"]]
            self.assertEqual({k: item[k] for k in ticket}, ticket)
        _, mime, text = self.call(STATS + tickets["snapshot"])
        self.assertEqual(mime, "text/csv")
        rows = csv.DictReader(StringIO(text.lstrip("\ufeff")))
        cells = [(r["缺陷编号"], r["损失电量（kWh）"]) for r in rows if r["行类型"] == "明细"]
        self.assertCountEqual(cells, [(k, "" if v is None else str(v)) for k, v in expected.items()])
        return current

    def test_survey_reopens_comparison_until_latest_amount_is_confirmed(self):
        ordinary = {self.report(2): 2, self.report(3): 3}
        before = self.check_day(ordinary, 3)
        path = submit(self.call)
        approval = step(4, "approve")
        image = self.call(path + "/actions", approval, "reviewer")
        did = image["defectId"]
        order = "defects/" + did
        actions = order + "/actions"
        query = "?caseId=" + image["id"]
        download = "survey-reports/export" + query + "&snapshot="
        refs = [s[k] for s in image["history"] if "visible" in s for k in ("visible", "thermal")]
        originals = [self.call(path + "/photos/" + ref["id"])[2] for ref in refs]
        self.assertEqual(len(originals), 4)
        self.assertEqual(self.call(order)["imageryId"], image["id"])
        self.assertIsNone(self.call(order)["lostKwh"])
        self.stamp = "2028-03-01T00:00:01+08:00"

        def read(version, status, amount=None, delta=None):
            detail = self.call(order)
            self.assertEqual((detail["version"], detail["status"], detail["lostKwh"]), (version, status, amount))
            self.assertEqual(self.call(order + "/history"), detail["history"])
            current = self.check_day({**ordinary, did: amount}, delta)
            ticket, = [t for t in current["defects"]["items"] if t["id"] == did]
            self.assertEqual(ticket["version"], version)
            survey = self.call("survey-reports" + query)
            linked, = survey["items"]
            self.assertEqual((linked["defectId"], linked["defect"]["version"], linked["defect"]["status"]),
                             (did, version, status))
            return current["snapshot"], current["defects"]["snapshot"], survey["snapshot"]

        snapshots = read(1, "reported")
        self.assertNotEqual(snapshots[0], before["snapshot"])
        self.reject(409, STATS + before["defects"]["snapshot"])
        self.reject(403, actions, dict(action="submit", version=1, proposedLostKwh=0, note="虚构"), "manager")
        self.reject(403, order, role="operator", sid="S2")
        self.reject(404, order, sid="S2")
        for version, (action, status, fields) in enumerate((
            ("submit", "submitted", dict(proposedLostKwh=0)),
            ("return", "returned", {}),
            ("submit", "submitted", dict(proposedLostKwh=4)),
            ("archive", "archived", dict(confirmLostKwh=4)),
        ), 1):
            role = "operator" if action == "submit" else "reviewer"
            if action == "archive":
                confirm = dict(action="archive", version=version)
                for invalid in (confirm, dict(confirm, confirmLostKwh=0), dict(confirm, version=2, confirmLostKwh=4)):
                    self.reject(409, actions, invalid, role)
                self.assertEqual(read(4, "submitted"), snapshots)
            body = dict(action=action, version=version, note="虚构处理", **fields)
            saved = self.call(actions, body, role)
            self.assertEqual(saved, self.call(order))
            self.assertEqual(saved["history"][-1]["at"], self.stamp)
            updated = read(version + 1, status, 4, -1) if action == "archive" else read(version + 1, status)
            for old, new in zip(snapshots, updated):
                self.assertNotEqual(old, new)
            self.reject(409, STATS + snapshots[1])
            self.reject(409, download + snapshots[2])
            snapshots = updated

        events = self.call(order)["history"]
        self.assertEqual([(e["version"], e["proposedLostKwh"]) for e in events if "proposedLostKwh" in e],
                         [(2, 0), (4, 4)])
        self.assertEqual([(e["version"], e["confirmedLostKwh"]) for e in events if "confirmedLostKwh" in e],
                         [(5, 4)])
        self.assertEqual(self.call(path + "/actions", approval, "reviewer"), image)
        self.assertEqual(read(5, "archived", 4, -1), snapshots)
        _, mime, raw = self.call(download + snapshots[2])
        self.assertEqual(mime, "application/zip")
        with ZipFile(BytesIO(raw)) as package:
            self.assertIn(did, package.read("index.html").decode())
            self.assertCountEqual(originals, [package.read(p) for p in package.namelist() if p.startswith("images/")])

    def test_ordinary_zero_counts_and_only_meter_change_invalidates_grid_export(self):
        zero = self.report()
        self.check_day({zero: None}, None)
        self.stamp = "2028-03-01T10:00:00+08:00"
        self.call(f"defects/{zero}/actions", dict(version=1, action="submit", note="虚构无损", proposedLostKwh=0))
        pending = self.check_day({zero: None}, None)
        done = self.call(f"defects/{zero}/actions", dict(version=2, action="archive", confirmLostKwh=0), "reviewer")
        self.assertEqual(done["lostKwh"], 0)
        self.assertEqual(done["history"][-1]["confirmedLostKwh"], 0)
        self.reject(409, STATS + pending["defects"]["snapshot"])
        confirmed = self.check_day({zero: 0}, 8)

        # 真正改变日报后，旧电量快照应失效，工单原件仍可按确认时的快照复取。
        stats_file = STATS + confirmed["defects"]["snapshot"]
        original = self.call(stats_file)
        self.call("metering/daily/2028-02-28", dict(version=0, reason="虚构补录", faultLossKwh=1))
        self.reject(409, self.grid_file)
        self.reject(409, self.meter_file)
        self.reject(409, "reports/grid/reconciliation?" + GRID + "&snapshot=" + self.grid["snapshot"])
        self.assertEqual(self.call(stats_file), original)
        refreshed = self.month()
        self.assertNotEqual(refreshed["snapshot"], confirmed["snapshot"])
        self.assertEqual(refreshed["defects"], confirmed["defects"])

    def test_blank_resubmission_does_not_reuse_a_returned_amount(self):
        zero = self.report(0)
        unknown = self.report()
        self.stamp = "2028-03-01T10:01:00+08:00"
        actions = f"defects/{unknown}/actions"
        self.call(actions, dict(version=1, action="submit", note="虚构待核", proposedLostKwh=8))
        self.call(actions, dict(version=2, action="return", note="虚构退回"), "reviewer")
        self.check_day({zero: 0, unknown: None}, None)
        again = self.call(actions, dict(version=3, action="submit", note="虚构暂无依据"))
        self.assertNotIn("proposedLostKwh", again["history"][-1])
        self.reject(409, actions, dict(version=4, action="archive", confirmLostKwh=8), "reviewer")
        blank = self.call(actions, dict(version=4, action="archive"), "reviewer")
        self.assertEqual(blank["history"][1]["proposedLostKwh"], 8)
        self.assertNotIn("confirmedLostKwh", blank["history"][-1])
        self.assertIsNone(blank["lostKwh"])
        self.check_day({zero: 0, unknown: None}, None)
