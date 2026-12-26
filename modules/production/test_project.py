"""在隔离库核对虚构项目部的派单、预审和历史记录。"""
import json
import sqlite3
import unittest
from unittest.mock import patch
from urllib.parse import urlencode, urlsplit

from domain import Problem, _snapshot_digest
from modules import production, sites
from server import route


class ProjectTest(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.row_factory = sqlite3.Row
        self.db.execute("PRAGMA foreign_keys=ON")
        self.db.execute("BEGIN IMMEDIATE")
        production.initialize(self.db)
        self.project = sites.station_project("S1")
        self.other = sites.station_project("S2")
        self.order = dict(planId="S1-PP1", planVersion=1, startDate="2026-11-01", endDate="2026-11-20")
        self.items = [self.order, dict(self.order, planId="S1-PP2")]

    def call(self, path, body=None, role="operator", *, sid="S1", method=None, stations=None):
        url = urlsplit(f"/api/stations/{sid}/production/" + path)
        return route(self.db, method or ("GET" if body is None else "POST"), url, role, body or {}, stations)

    def reject(self, status, *args, **kwargs):
        with self.assertRaises(Problem) as caught:
            self.call(*args, **kwargs)
        self.assertEqual(caught.exception.status, status)
        self.assertTrue(str(caught.exception).strip())
        return str(caught.exception)

    def test_direct_assignment_filter_and_later_actions_keep_original_project(self):
        path = "tasks?" + urlencode({"project": self.project})
        self.assertEqual(self.call(path), [])
        task = self.call("tasks", self.order)
        self.assertEqual(task["project"], self.project)
        self.assertEqual(task["history"][0]["project"], self.project)
        detail = "tasks/" + task["id"]
        with patch.object(sites, "station_project", return_value="变更后项目部（虚构）"):
            self.call("tasks", self.order)
            self.assertEqual(self.call(path, role="manager"), [task])
            self.assertEqual(self.call(path + "&status=assigned&month=2026-11&planId=S1-PP1"), [task])
            self.assertEqual(self.call(path + "&status=archived"), [])
            self.assertEqual(self.call("tasks?" + urlencode({"project": self.project[:-1]})), [])
            self.assertEqual(self.call(path, role="manager", sid="S2"), [])
            self.reject(403, path, role="manager", stations=["S2"])
            self.reject(400, path + "&project=other")
            self.reject(400, "tasks?project=")
            self.reject(409, detail, dict(version=2, startDate="2026-11-02", endDate="2026-11-21",
                                          reason="虚构调期"), method="PUT")
            self.call(detail, dict(version=1, startDate="2026-11-02", endDate="2026-11-21",
                                   reason="虚构调期"), method="PUT")
            self.call(detail + "/actions", dict(action="submit", version=2, note="虚构结果"))
            done = self.call(detail + "/actions", dict(action="archive", version=3), "reviewer")
            self.assertEqual(done["project"], self.project)
            self.assertEqual(done["history"][0], task["history"][0])
            self.assertEqual(self.call(path + "&status=archived"), [done])
            self.assertEqual(self.call(detail), done)

    def test_project_is_a_check_not_an_assignment_or_station_grant(self):
        proposal = dict(self.order, note="虚构申请", requestId="sample")
        for value in (None, "", 1, [], "自填（虚构）", self.project + " ", self.other):
            self.reject(400, "tasks", dict(self.order, project=value))
            self.reject(400, "requests", dict(proposal, project=value))
            self.reject(400, "dispatch", dict(items=self.items, project=value, preview=True))
        bad = [self.order, dict(self.items[1], project=self.other)]
        for preview in (True, False):
            error = self.reject(400, "dispatch", dict(items=bad, project=self.project, preview=preview))
            self.assertIn("第 2 项", error)
        self.reject(403, "tasks", dict(self.order, project=self.project), "reviewer")
        self.reject(403, "tasks", dict(self.order, project=self.other), sid="S2")
        self.reject(403, "requests", proposal, stations=[])
        self.assertEqual(self.call("tasks"), [])
        self.assertEqual(self.call("requests"), [])

    def test_single_batch_and_file_replays_do_not_read_current_profile(self):
        csv = self.call("dispatch/import")[2]
        check_file = dict(csv=csv, preview=True)
        report = self.call("dispatch/import", check_file)
        self.assertNotIn("tasks", report)
        self.assertEqual(report["project"], self.project)
        self.reject(400, "dispatch/import", dict(check_file, project=self.other))
        confirm = dict(csv=csv, preview=False, previewId=report["previewId"], requestId="file")
        self.reject(400, "dispatch/import", dict(confirm, project=self.other))
        rows = [self.order, dict(self.items[1], project=self.project)]
        batch = dict(items=rows, preview=True, project=self.project)
        with patch.object(sites, "station_project", wraps=sites.station_project) as profile:
            draft = self.call("dispatch", batch)
            profile.assert_called_once_with("S1")
        self.assertEqual([row["project"] for row in draft["tasks"]], [self.project] * 2)
        self.assertEqual(self.call("tasks"), [])
        for path, body in (("tasks", dict(self.order, requestId="single", project=self.project)),
                           ("dispatch", dict(batch, preview=False, requestId="batch")),
                           ("dispatch/import", dict(confirm, project=self.project))):
            result = self.call(path, body)
            for task in result.get("tasks", [result]):
                self.assertEqual(task["project"], self.project)
                self.assertEqual(task["history"][0]["project"], self.project)
            changes = self.db.total_changes
            with patch.object(sites, "station_project", side_effect=AssertionError("重试不读当前档案")):
                self.assertEqual(self.call(path, body), result)
                self.reject(409, path, dict(body, project=self.other))
            self.assertEqual(self.db.total_changes, changes)
        self.assertEqual(len(self.call("tasks")), 5)

    def test_preapproval_tracks_each_submission_separately_from_issue(self):
        fields = dict(self.order, requestId="sample-proposal", note="虚构首次申请")
        initial = self.call("requests", fields)
        path = "requests/" + initial["id"] + "/actions"
        self.assertEqual(initial["project"], self.project)
        updated, issued = "调整后项目部（虚构）", "派单时项目部（虚构）"
        with patch.object(sites, "station_project", return_value=updated):
            back = self.call(path, dict(action="return", version=1, note="请核对"), "reviewer")
            self.assertEqual(back["project"], self.project)
            renewal = dict(self.order, action="resubmit", version=2, note="虚构重提")
            self.reject(400, path, dict(renewal, project=self.project))
            self.reject(409, path, dict(renewal, version=1))
            current = self.call(path, dict(renewal, project=updated))
            self.assertEqual(current["project"], updated)
            self.assertEqual(self.call("requests", fields), current)
            self.reject(409, "requests", dict(fields, project=updated))
        decision = dict(action="approve", version=3, note="同意")
        with patch.object(sites, "station_project", return_value=issued):
            self.reject(400, path, dict(decision, project=issued), "reviewer")
            approved = self.call(path, decision, "reviewer")
        self.assertEqual(approved["project"], updated)
        self.assertEqual([e["project"] for e in approved["history"]],
                         [self.project, self.project, updated, updated])
        self.assertEqual(self.call(path, decision, "reviewer"), approved)
        task, = self.call("tasks")
        self.assertEqual((task["id"], task["project"]), (approved["taskId"], issued))
        self.assertEqual(task["history"][0]["project"], issued)
        self.assertEqual(self.call("requests"), [approved])

    def test_old_task_and_request_receipt_are_never_enriched(self):
        body = dict(self.order, requestId="previous-order")
        old = self.call("tasks", body)
        revision = old.pop("taskRevision")
        self.assertEqual(revision, _snapshot_digest(old))
        old.pop("project")
        old["history"][0].pop("project")
        self.db.execute("UPDATE production_tasks SET history=? WHERE id=?",
                        (json.dumps(old["history"]), old["id"]))
        payload = json.dumps([False, [self.order]], sort_keys=True, separators=(",", ":"))
        self.db.execute("UPDATE production_dispatch_requests SET payload=?,response=? WHERE requestId=?",
                        (payload, json.dumps(old), body["requestId"]))
        previous = list(self.db.iterdump())
        old["taskRevision"] = _snapshot_digest(old)
        self.assertNotEqual(old["taskRevision"], revision)
        production.initialize(self.db)
        with patch.object(sites, "station_project", side_effect=AssertionError("旧单不查档案")):
            self.assertEqual(self.call("tasks", body), old)
            self.assertEqual(self.call("tasks/" + old["id"]), old)
            self.assertEqual(self.call("tasks"), [old])
            self.assertEqual(self.call("tasks?" + urlencode({"project": self.project})), [])
        self.assertEqual(list(self.db.iterdump()), previous)

    def test_unrecorded_application_stays_unrecorded_until_resubmission(self):
        for retry in (False, True):
            body = dict(self.order, requestId=f"old-{retry}", note="虚构历史申请")
            first = self.call("requests", body)
            path = "requests/" + first["id"]
            # 还原未记录项目部的历史申请，核对升级不追填旧事件。
            first.pop("project")
            first["history"][0].pop("project")
            self.db.execute("UPDATE production_approval_requests SET history=? WHERE id=?",
                            (json.dumps(first["history"]), first["id"]))
            production.initialize(self.db)
            self.assertEqual(self.call(path), first)
            self.assertEqual(self.call("requests", body), first)
            if retry:
                back = self.call(path + "/actions", dict(action="return", version=1, note="重提"), "reviewer")
                self.assertNotIn("project", back)
                self.assertTrue(all("project" not in e for e in back["history"]))
                resent = self.call(path + "/actions", dict(self.order, action="resubmit", version=2, note="已改"))
                self.assertEqual(resent["project"], self.project)
                self.assertEqual(resent["history"][:2], back["history"])
            else:
                done = self.call(path + "/actions", dict(action="approve", version=1, note=""), "reviewer")
                self.assertNotIn("project", done)
                self.assertTrue(all("project" not in e for e in done["history"]))
                self.assertEqual(self.call("tasks/" + done["taskId"])["project"], self.project)
