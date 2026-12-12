"""虚构样例。使用独立库验证检查、整改、复查和统计。"""
import json
import sqlite3
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path
from threading import Barrier
from unittest.mock import patch
from urllib.parse import parse_qs, urlencode, urlsplit

from domain import Problem
from modules import safety


PLAN = dict(unit="检查组（虚构）", content="标识检查（虚构）",
            project="示例三部（虚构）", plannedDate="2026-10-31")
EXECUTE = dict(action="execute", version=1, checkedDate="2026-11-01", note="标识模糊（虚构）")
HAZARD = dict(location="示例区（虚构）", description="标识模糊（虚构）",
              owner="示例组（虚构）", dueDate="2026-12-05")
SUBMIT = dict(action="submit", version=1, note="已更换（虚构）")
RETURN = dict(action="return", version=2, note="补充复核说明（虚构）")
ARCHIVE = dict(action="archive", version=2)


class SafetyTest(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        with self.db:
            safety.initialize(self.db)
        self.db.row_factory = sqlite3.Row
        clock = patch.object(safety, "now", return_value="2026-11-30T23:59:59+08:00")
        self.now = clock.start()
        self.addCleanup(clock.stop)

    def call(self, path, body=None, role="operator", sid="S1", method=None):
        url = urlsplit(path)
        tail = url.path.split("/") if url.path else []
        method = method or ("GET" if body is None else "POST")
        with self.db:
            if method != "GET":
                self.db.execute("BEGIN IMMEDIATE")
            result = safety.handle(self.db, method, sid, tail,
                                   parse_qs(url.query, keep_blank_values=True), role, body or {})
            self.assertEqual(json.loads(json.dumps(result)), result)
            return result

    def rejected(self, status, *args, **kwargs):
        with self.assertRaises(Problem) as caught:
            self.call(*args, **kwargs)
        self.assertEqual(caught.exception.status, status)

    def test_seed_idempotence_and_caller_transaction(self):
        self.assertEqual(self.call(""), self.call("stats?month=2026-11"))
        self.assertEqual(self.call("stats?week=2026-W45"), dict(
            stationId="S1", periodType="week", period="2026-W45",
            startDate="2026-11-02", endDate="2026-11-08", inspectionCount=1,
            hazardCount=1, submissionCount=0, returnCount=0, closedCount=0,
            openAtStart=0, openAtEnd=1))
        self.assertEqual(self.call("inspections", role="manager", sid="S2")[0]["status"],
                         "archived")
        self.db.execute("BEGIN IMMEDIATE")
        safety.initialize(self.db)
        safety.handle(self.db, "POST", "S1", ["hazards", "S1-H1", "actions"], {},
                      "operator", SUBMIT)
        self.assertTrue(self.db.in_transaction)
        self.db.rollback()
        self.assertEqual(self.call("hazards/S1-H1")["version"], 1)
        changed = self.call("hazards/S1-H1/actions", SUBMIT)
        with self.db:
            safety.initialize(self.db)
        self.assertEqual(self.call("hazards"), [changed])

    def test_linked_hazards_gate_inspection_archive(self):
        plan = self.call("inspections", PLAN)
        path = "inspections/" + plan["id"] + "/actions"
        linked = dict(HAZARD, inspectionId=plan["id"])
        self.rejected(409, "hazards", linked)
        self.rejected(409, path, dict(ARCHIVE, version=1), "reviewer")
        checked = self.call(path, EXECUTE)
        self.assertEqual(checked["result"], EXECUTE["note"])
        self.rejected(409, path, EXECUTE)
        self.rejected(400, "hazards", dict(linked, project="其他组（虚构）"))
        self.rejected(400, "hazards", dict(linked, foundDate="2026-11-02"))
        hazards = [self.call("hazards", linked) for _ in range(2)]
        self.assertEqual(self.call("hazards?inspectionId=" + plan["id"]), hazards[::-1])
        for hazard in hazards:
            self.assertEqual(hazard["foundDate"], checked["checkedDate"])
            self.assertEqual(hazard["project"], PLAN["project"])
            actions = "hazards/" + hazard["id"] + "/actions"
            self.call(actions, SUBMIT)
            self.rejected(409, path, ARCHIVE, "reviewer")
            self.call(actions, ARCHIVE, "reviewer")
        archived = self.call(path, ARCHIVE, "reviewer")
        self.assertEqual(archived["status"], "archived")
        self.assertEqual(archived["version"], 3)
        self.rejected(409, "hazards", linked)
        self.rejected(409, path, dict(ARCHIVE, version=3), "reviewer")

    def test_inspection_without_hazards(self):
        plan = self.call("inspections", PLAN)
        path = "inspections/" + plan["id"] + "/actions"
        self.rejected(403, path, EXECUTE, "reviewer")
        self.rejected(400, path, dict(EXECUTE, checkedDate="2026-12-01"))
        self.rejected(400, path, dict(EXECUTE, note=" "))
        self.call(path, dict(EXECUTE, note="未发现隐患（虚构）"))
        result = self.call(path, ARCHIVE, "reviewer")
        self.assertEqual(result["status"], "archived")
        self.assertEqual(self.call("hazards?inspectionId=" + plan["id"]), [])
        report = self.call("stats?project=示例三部（虚构）")
        self.assertEqual((report["inspectionCount"], report["hazardCount"]), (1, 0))

    def test_plan_revisions_preserve_legacy_history_and_freeze_on_execution(self):
        original = self.call("inspections", PLAN)
        path = "inspections/" + original["id"]
        self.assertNotIn("inspector", original)
        revised = dict(project="示例四部（虚构）", unit="新检查组（虚构）",
                       content="标识复查（虚构）", plannedDate="2026-11-24",
                       inspector="示例检查人（虚构）")
        first = self.call(path, dict(revised, reason="  调整计划（虚构）  ", version=1), method="PUT")
        self.assertEqual(first["history"][0], original["history"][0])
        self.assertEqual(first["history"][1], dict(
            action="revise", at=self.now.return_value, note="调整计划（虚构）", role="operator",
            version=2, before=dict(PLAN, inspector=""), after=revised))
        self.assertEqual(self.call("inspections?q=示例检查人&month=2026-11"), [first])
        self.assertEqual(self.call("inspections?month=2026-10"), [])
        self.assertEqual(self.call("stats?project=示例四部（虚构）")["inspectionCount"], 0)
        self.rejected(409, path + "/actions", EXECUTE)
        edit = dict(version=2, reason="检查人轮换（虚构）", inspector="示例乙（虚构）")
        second = self.call(path, edit, method="PUT")
        self.assertEqual(second["history"][:2], first["history"])
        self.assertEqual(second["history"][2]["before"], revised)
        self.assertEqual(second["history"][2]["after"], dict(revised, inspector=edit["inspector"]))
        self.assertEqual((second["version"], second["status"]), (3, "planned"))
        self.rejected(409, path, edit, method="PUT")
        executed = self.call(path + "/actions", dict(EXECUTE, checkedDate="2026-11-24", version=3))
        self.rejected(409, path, dict(edit, version=4, project=""), method="PUT")
        self.assertEqual(self.call("stats?project=示例四部（虚构）")["inspectionCount"], 1)
        self.assertEqual(self.call(path), executed)
        archived = self.call(path + "/actions", dict(ARCHIVE, version=4), "reviewer")
        self.rejected(409, path, dict(edit, version=5, unit="示例组（虚构）"), method="PUT")
        with self.db:
            safety.initialize(self.db)
        self.assertEqual(self.call(path), archived)

    def test_reassignments_do_not_change_status_or_period_counts(self):
        path = "hazards/S1-H1"
        actions = path + "/actions"

        def totals():
            return [self.call("stats?" + query) for query in
                    ("week=2026-W45", "week=2026-W49", "month=2026-11", "month=2026-12")]

        initial = self.call(path)
        baseline = totals()
        change = dict(owner="接手组（虚构）", version=1, reason="责任调整（虚构）")
        assigned = self.call(path, change, method="PUT")
        before = dict(owner=initial["owner"], dueDate=initial["dueDate"])
        self.assertEqual(assigned["history"][-1], dict(
            action="reassign", version=2, role="operator", at=self.now.return_value,
            note=change["reason"], before=before, after=dict(before, owner=change["owner"])))
        self.assertEqual(assigned["status"], "registered")
        self.assertEqual(totals(), baseline)
        self.rejected(409, actions, SUBMIT)
        self.call(actions, dict(SUBMIT, version=2))
        self.rejected(409, path, dict(change, version=3, dueDate="2026-12-02"), method="PUT")
        returned = self.call(actions, dict(RETURN, version=3), "reviewer")
        self.now.return_value = "2026-12-01T00:00:00+08:00"
        baseline = totals()
        revised = self.call(path, dict(version=4, dueDate="2026-12-04", reason="延长（虚构）"),
                            method="PUT")
        self.assertEqual(revised["history"][:4], returned["history"])
        self.assertEqual(revised["history"][-1]["before"], assigned["history"][-1]["after"])
        self.assertEqual(revised["history"][-1]["after"],
                         dict(owner=change["owner"], dueDate="2026-12-04"))
        self.assertEqual(revised["history"][-2]["note"], RETURN["note"])
        for field in ("id", "status", "owner", "rectification", "inspectionId", "foundDate"):
            self.assertEqual(revised[field], returned[field])
        self.assertEqual(totals(), baseline)
        self.rejected(409, actions, dict(ARCHIVE, version=5), "reviewer")
        self.call(actions, dict(SUBMIT, version=5))
        closed = self.call(actions, dict(ARCHIVE, version=6), "reviewer")
        self.rejected(409, path, dict(change, version=7, owner=initial["owner"]), method="PUT")
        self.assertEqual(self.call(path), closed)
        for metric, versions in (("submissionCount", [6, 3]), ("returnCount", [4]),
                                 ("closedCount", [7])):
            rows = self.call("stats/details?week=2026-W49&metric=" + metric)
            self.assertEqual([row["version"] for row in rows], versions)
            self.assertEqual(self.call("stats?week=2026-W49")[metric], len(versions))

    def test_revision_permissions_validation_and_rollback(self):
        original = self.call("inspections", dict(PLAN, inspector="示例甲（虚构）"))
        inspection = "inspections/" + original["id"]
        hazard = "hazards/S1-H1"
        reason = "安排变更（虚构）"
        plan_edit = dict(version=1, reason=reason, inspector="", project="")
        hazard_edit = dict(version=1, reason=reason, owner="示例乙（虚构）", dueDate="2026-11-03")
        for path, change in ((inspection, plan_edit), (hazard, hazard_edit)):
            saved = self.call(path)
            for role in ("reviewer", "manager"):
                self.rejected(403, path, change, role, method="PUT")
            self.rejected(403, path, change, sid="S2", method="PUT")
            self.rejected(404, path + "-missing", change, method="PUT")
            self.rejected(404, path, method="DELETE")
            self.rejected(400, path + "?other=1", change, method="PUT")
            for invalid in (dict(version=True), dict(version=0), dict(version=1.0), dict(reason=[]),
                            dict(reason="  "), dict(reason="长" * 1001), dict(stationId="S2"),
                            dict(history=[]), dict(status="archived"), dict(archivedAt="")):
                with self.subTest(path=path, invalid=invalid):
                    self.rejected(400, path, dict(change, **invalid), method="PUT")
            self.rejected(400, path, dict(version=1, reason=reason), method="PUT")
            self.db.execute("BEGIN IMMEDIATE")
            safety.handle(self.db, "PUT", "S1", path.split("/"), {}, "operator", change)
            self.db.rollback()
            self.assertEqual(self.call(path), saved)
        self.rejected(404, "hazards/S2-H1", hazard_edit, method="PUT")
        for fields in (dict(content=" "), dict(unit=None), dict(plannedDate="2026-02-29"),
                       dict(inspector=False), dict(owner="示例组（虚构）"), dict(checkedDate="")):
            self.rejected(400, inspection, dict(fields, version=1, reason=reason), method="PUT")
        for fields in (dict(owner=" "), dict(dueDate="2026-11-02"), dict(dueDate="2026-11-31"),
                       dict(inspectionId="S1-I1"), dict(foundDate="2026-11-02"), dict(project=""),
                       dict(owner=" 值班组（虚构） ")):
            self.rejected(400, hazard, dict(fields, version=1, reason=reason), method="PUT")
        plan = self.call(inspection, plan_edit, method="PUT")
        self.assertEqual((plan["inspector"], plan["project"]), ("", ""))
        changed = self.call(hazard, hazard_edit, method="PUT")
        self.assertEqual(changed["owner"], hazard_edit["owner"])
        self.assertEqual(changed["dueDate"], changed["foundDate"])

    def test_return_resubmit_and_cross_period_reconciliation(self):
        hazard = self.call("hazards", dict(HAZARD, foundDate="2026-11-30", project="T（虚构）"))
        self.assertIsNone(hazard["inspectionId"])
        actions = "hazards/" + hazard["id"] + "/actions"
        self.call(actions, SUBMIT)
        self.now.return_value = "2026-12-01T00:00:00+08:00"
        returned = self.call(actions, RETURN, "reviewer")
        self.assertEqual(returned["status"], "returned")
        self.rejected(409, actions, dict(ARCHIVE, version=3), "reviewer")
        self.rejected(409, actions, SUBMIT)
        revised = self.call(actions, dict(SUBMIT, version=3, note="复核已补（虚构）"))
        self.assertEqual(revised["rectification"], "复核已补（虚构）")
        closed = self.call(actions, dict(ARCHIVE, version=4), "reviewer")
        self.assertEqual(closed["archivedAt"], self.now.return_value)
        self.assertEqual(closed["version"], 5)
        self.assertEqual([h["action"] for h in closed["history"]],
                         ["register", "submit", "return", "submit", "archive"])
        self.assertEqual(closed["history"][1]["note"], SUBMIT["note"])
        self.assertEqual(closed["history"][2]["note"], RETURN["note"])
        self.rejected(409, actions, dict(SUBMIT, version=5))
        self.assertEqual(self.call("hazards/" + hazard["id"]), closed)

        def counts(period):
            report = self.call("stats?project=T（虚构）&" + period)
            return [report[key] for key in ("openAtStart", "hazardCount", "submissionCount",
                                            "returnCount", "closedCount", "openAtEnd")]

        self.assertEqual(counts("month=2026-11"), [0, 1, 1, 0, 0, 1])
        self.assertEqual(counts("month=2026-12"), [1, 0, 1, 1, 1, 0])
        self.assertEqual(counts("week=2026-W49"), [0, 1, 2, 1, 1, 0])
        self.assertEqual(counts("week=2026-W50"), [0] * 6)

    def test_role_and_station_isolation(self):
        for role in ("manager", "reviewer"):
            self.rejected(403, "inspections", PLAN, role)
            self.rejected(403, "hazards", dict(HAZARD, foundDate="2026-11-30"), role)
            self.rejected(403, "hazards/S1-H1/actions", SUBMIT, role)
        for role in ("operator", "manager"):
            self.rejected(403, "hazards/S1-H1/actions", RETURN, role)
            self.rejected(403, "inspections/S1-I1/actions", ARCHIVE, role)
        self.rejected(404, "hazards/S2-H1", role="manager")
        self.rejected(404, "hazards/S2-H1/actions", SUBMIT)
        self.rejected(404, "hazards", dict(HAZARD, inspectionId="S2-I1"))
        self.rejected(404, "hazards?inspectionId=S2-I1")
        self.rejected(404, "inspections/S1-I1", role="manager", sid="S2")
        self.assertEqual(self.call("stats", role="manager", sid="S2")["closedCount"], 1)
        self.assertEqual(self.call("stats", role="reviewer")["closedCount"], 0)

    def test_search_and_calendar_boundaries(self):
        plan = self.call("inspections", PLAN)
        self.assertEqual(self.call("inspections?status=planned&q=标识&month=2026-10"), [plan])
        self.assertEqual(self.call("stats?month=2026-10")["inspectionCount"], 0)
        self.call("inspections/" + plan["id"] + "/actions", EXECUTE)
        self.assertEqual(self.call("inspections?month=2026-10"), [])
        self.assertEqual(self.call("stats?week=2026-W44")["inspectionCount"], 1)
        self.assertEqual(self.call("stats?week=2026-W45")["inspectionCount"], 1)
        self.assertEqual(len(self.call("inspections?month=2026-11&project=示例三部（虚构）")), 1)
        self.assertEqual(self.call("stats?month=2024-02")["endDate"], "2024-02-29")
        report = self.call("stats?week=2026-W53")
        self.assertEqual((report["startDate"], report["endDate"]), ("2026-12-28", "2027-01-03"))
        self.assertEqual(self.call("hazards?q=值班&status=registered")[0]["id"], "S1-H1")
        self.assertEqual(self.call("hazards?q=不存在"), [])

    def test_hazard_discovery_and_closure_intersect_existing_filters(self):
        plan = self.call("inspections", dict(PLAN, plannedDate="2026-11-29"))
        self.call("inspections/" + plan["id"] + "/actions", dict(EXECUTE, checkedDate="2026-11-30"))
        linked = dict(HAZARD, inspectionId=plan["id"])
        pending = self.call("hazards", linked)
        path = "hazards/" + self.call("hazards", linked)["id"] + "/actions"
        self.call(path, SUBMIT)
        self.now.return_value = "2026-12-01T00:00:00+08:00"
        closed = self.call(path, ARCHIVE, "reviewer")
        later = self.call("hazards", dict(HAZARD, project=PLAN["project"], foundDate="2026-12-01"))
        self.assertEqual(self.call("hazards?foundFrom=2026-11-30"), [later, closed, pending])
        self.assertEqual(self.call("hazards?foundTo=2026-11-30&project=" + PLAN["project"]),
                         [closed, pending])
        self.assertEqual(self.call("hazards?closedTo=2026-12-01"), [closed])
        self.assertEqual(self.call("hazards?closedFrom=2026-12-01"), [closed])
        self.assertEqual(self.call("hazards?closedTo=2026-11-30"), [])
        self.assertEqual(self.call("hazards?closedFrom=2026-12-02"), [])
        filters = dict(foundFrom="2026-11-30", foundTo="2026-11-30",
                       closedFrom="2026-12-01", closedTo="2026-12-01",
                       q="已更换", status="archived", project=PLAN["project"],
                       inspectionId=plan["id"], location="示例区", owner=HAZARD["owner"])
        for name, value in (("month", "2026-11"), ("week", "2026-W49")):
            self.assertEqual(self.call("hazards?" + urlencode({**filters, name: value})), [closed])
        for name, value in (("month", "2026-12"), ("week", "2026-W48"), ("q", "未命中"),
                            ("status", "registered"), ("project", "示例"), ("inspectionId", "S1-I1"),
                            ("location", "未命中"), ("owner", "示例组")):
            with self.subTest(field=name):
                self.assertEqual(self.call("hazards?" + urlencode({**filters, name: value})), [])
        self.assertEqual(self.call("stats?month=2026-11&project=" + PLAN["project"])["hazardCount"], 2)
        self.assertEqual(self.call("stats?month=2026-12&project=" + PLAN["project"])["closedCount"], 1)

    def test_hazard_location_literal_owner_current_full_name(self):
        name = "示例A组（虚构）"
        special = "示例区北Aa%_*[甲]（虚构）"
        row = self.call("hazards", dict(HAZARD, foundDate="2026-11-30", owner=name, location=special))
        other = self.call("hazards", dict(HAZARD, foundDate="2026-11-30", owner=name + "分组",
                                         description=special, location="示例区北Aax1（虚构）"))
        self.assertEqual(self.call("hazards?" + urlencode(dict(location=" 北aA "))), [other, row])
        for value in ("%", "_", "*[甲]", "北aa%_*[甲]"):
            self.assertEqual(self.call("hazards?" + urlencode(dict(location=value))), [row])
        self.assertEqual(self.call("hazards?" + urlencode(dict(q=special))), [other, row])
        self.assertEqual(self.call("hazards?owner=示例a组（虚构）"), [])
        self.assertEqual(self.call("hazards?owner=示例A组"), [])
        self.assertEqual(self.call("hazards?" + urlencode(dict(owner=" " + name + " "))), [row])
        path = "hazards/" + row["id"]
        self.call(path + "/actions", SUBMIT)
        self.call(path + "/actions", RETURN, "reviewer")
        change = dict(version=3, owner="新%_组（虚构）", reason="虚构改派")
        moved = self.call(path, change, method="PUT")
        self.rejected(409, path, change, method="PUT")
        self.assertEqual(self.call("hazards?owner=" + name), [])
        self.assertEqual(self.call("hazards?" + urlencode(dict(owner=change["owner"], status="returned"))),
                         [moved])
        self.assertEqual(moved["history"][-1]["before"]["owner"], name)

    def test_hazard_filter_old_dates_and_missing_fields_read_only(self):
        source = self.call("hazards/S2-H1", role="manager", sid="S2")

        def historic(ident, **changes):
            entry = dict(source, id=ident, stationId="S1", inspectionId=None, **changes)
            safety._insert(self.db, "hazards", entry)
            return entry

        with self.db:
            early = historic("early", archivedAt="2026-11-30T15:59:59Z")
            late = historic("late", archivedAt="2026-11-30T16:00:00+00:00")
            compact = historic("compact", archivedAt="2026-11-30T16:00:00+0000")
            local = historic("local", archivedAt="2026-11-30 23:59:59")
            historic("invalid", archivedAt="2026-11-31T10:00:00+08:00", foundDate="2026-02-30")
            historic("badtime", archivedAt="2026-11-30X23:59:59", foundDate="20261130")
            historic("unknown", archivedAt=None, owner=None, location=None, foundDate=None)
            opened = historic("open", status="returned", archivedAt="2026-12-01T10:00:00+08:00")
            for field in ("archivedAt", "owner", "location", "foundDate"):
                source.pop(field)
            historic("missing")
            safety.initialize(self.db)
        self.db.execute("PRAGMA query_only=ON")
        self.assertEqual(len(self.call("hazards")), 10)
        self.assertEqual(self.call("hazards?closedTo=2026-11-30"), [local, early])
        self.assertEqual(self.call("hazards?closedFrom=2026-12-01"), [compact, late])
        self.assertEqual(self.call("hazards?closedTo=2026-12-01&location=示例&owner=值班组（虚构）"),
                         [local, compact, late, early])
        self.assertEqual(self.call("hazards?foundTo=2026-03-01"), [])
        expected = [opened, local, compact, late, early, self.call("hazards/S1-H1")]
        self.assertEqual(self.call("hazards?week=2026-W45&foundFrom=2026-11-03&q=值班"), expected)
        self.assertEqual(self.call("hazards?location=示例&owner=值班组（虚构）&month=2026-11"), expected)
        self.assertEqual(self.call("hazards?q=未命中"), [])
        self.assertNotIn("archivedAt", self.call("hazards/missing"))

    def test_hazard_filter_validation_and_scope(self):
        for field in ("foundFrom", "foundTo", "closedFrom", "closedTo", "location", "owner"):
            value = "示例" if field in ("location", "owner") else "2024-02-29"
            with self.subTest(field=field):
                self.call(f"hazards?{field}={value}")
                self.rejected(400, f"hazards?{field}=+")
                self.rejected(400, f"hazards?{field}={value}&{field}={value}")
                for path in ("inspections", "stats", "export", "hazards/S1-H1"):
                    self.rejected(400, f"{path}?{field}={value}")
        for name in ("found", "closed"):
            for value in ("2026-02-29", "2026-1-01", "20261130", "2026-12-01T00:00", "0000-01-01"):
                self.rejected(400, f"hazards?{name}From={value}")
            self.rejected(400, f"hazards?{name}From=2026-12-01&{name}To=2026-11-30")
        for name in ("owner", "location"):
            self.assertEqual(self.call(f"hazards?{name}=" + "示" * 1000), [])
            self.rejected(400, f"hazards?{name}=" + "示" * 1001)
        path = "hazards?closedTo=2026-11-04&location=示例&owner=值班组（虚构）"
        self.assertEqual(self.call(path, role="manager"), [])
        self.assertEqual(self.call(path, role="manager", sid="S2")[0]["id"], "S2-H1")
        self.assertEqual(self.call(path, role="manager"), [])
        self.rejected(403, path, sid="S2")
        self.rejected(404, path + "&inspectionId=S2-I1", role="manager")

    def test_reject_bad_filters_and_paths(self):
        for path in ("stats?week=2025-W53", "stats?week=2026-W00", "stats?week=9999-W52",
                     "stats?month=2026-13", "stats?month=2026-1", "stats?month=",
                     "stats?week=2026-W45&month=2026-11", "stats?month=2026-11&month=2026-10",
                     "inspections?inspectionId=S1-I1", "hazards?status=planned",
                     "hazards?project=", "hazards?stationId=S2", "hazards?week=2026-01"):
            with self.subTest(path=path):
                self.rejected(400, path)
        for path in ("unknown", "inspections/unknown", "hazards/S1-H1/actions"):
            self.rejected(404, path)

    def test_invalid_payloads_leave_state_unchanged(self):
        for bad in (dict(unit=" "), dict(plannedDate="2026-02-29"), dict(status="executed"),
                    dict(content=["标识"]), dict(project="示" * 1001)):
            self.rejected(400, "inspections", dict(PLAN, **bad))
        standalone = dict(HAZARD, foundDate="2026-11-30")
        for bad in (dict(description="  "), dict(owner=None), dict(inspectionId=[]),
                    dict(dueDate="2026-11-29"), dict(foundDate="2026-12-01"),
                    dict(foundDate="2026-11-31"), dict(stationId="S2")):
            self.rejected(400, "hazards", dict(standalone, **bad))
        path = "hazards/S1-H1/actions"
        for bad in (dict(action=[]), dict(action="execute"), dict(version=True),
                    dict(version=1.0), dict(version="1"), dict(note=" \t"), dict(role="reviewer")):
            self.rejected(400, path, dict(SUBMIT, **bad))
        self.rejected(409, path, dict(ARCHIVE, version=1), "reviewer")
        self.assertEqual(self.call("hazards/S1-H1")["version"], 1)
        pending = self.call(path, SUBMIT)
        self.rejected(400, path, dict(RETURN, note=" "), "reviewer")
        self.rejected(409, path, dict(SUBMIT, version=2))
        self.assertEqual(self.call("hazards"), [pending])

    def test_two_reviewers_cannot_both_change_same_version(self):
        gate = Barrier(2, timeout=5)
        with tempfile.TemporaryDirectory(dir=Path(__file__).parent) as folder:
            path = Path(folder) / "review.sqlite"
            actions = ["hazards", "S1-H1", "actions"]
            with closing(sqlite3.connect(path)) as db, db:
                db.row_factory = sqlite3.Row
                safety.initialize(db)
                safety.handle(db, "POST", "S1", actions, {}, "operator", SUBMIT)

            def review(body):
                with closing(sqlite3.connect(path)) as db, db:
                    db.row_factory = sqlite3.Row
                    gate.wait()
                    db.execute("BEGIN IMMEDIATE")
                    try:
                        safety.handle(db, "POST", "S1", actions, {}, "reviewer", body)
                    except Problem as error:
                        return error.status
                    return 200

            with ThreadPoolExecutor(2) as pool:
                self.assertEqual(sorted(pool.map(review, [RETURN, ARCHIVE])), [200, 409])
            with closing(sqlite3.connect(path)) as db, db:
                db.row_factory = sqlite3.Row
                safety.initialize(db)
                result = safety.handle(db, "GET", "S1", actions[:2], {}, "manager", {})
                self.assertIn(result["status"], {"returned", "archived"})
                self.assertEqual(result["version"], 3)
                self.assertEqual(len(result["history"]), 3)
