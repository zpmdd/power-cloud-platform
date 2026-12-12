"""站内操作记录。测试仅使用临时虚构业务数据。"""
import sqlite3
import unittest
from contextlib import closing
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit
from uuid import uuid4

import domain
import server
from modules import activity


class ActivityTest(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.row_factory = sqlite3.Row
        activity.initialize(self.db)

    def read(self, query="", sid="S1", role="manager", method="GET", tail=()):
        return activity.handle(self.db, method, sid, tail, parse_qs(query, keep_blank_values=True), role, {})

    def reject(self, status, function, *args, **kwargs):
        with self.assertRaises(domain.Problem) as caught:
            function(*args, **kwargs)
        self.assertEqual(caught.exception.status, status)
        self.assertTrue(str(caught.exception).strip())

    def test_legacy_database_initialization_does_not_commit_or_infer_history(self):
        with closing(sqlite3.connect(":memory:")) as old:
            domain.initialize(old)
            old.commit()
            original = list(old.iterdump())
            old.execute("BEGIN IMMEDIATE")
            activity.initialize(old)
            self.assertEqual(activity.handle(old, "GET", "S1", [], {}, "manager", {}),
                             {"items": [], "nextBefore": None})
            activity.append(old, "S1", "operator", None, "plan", "调整发电计划", "2026-11", 2)
            activity.initialize(old)
            self.assertEqual(old.execute("SELECT COUNT(*) FROM activity_records").fetchone()[0], 1)
            old.rollback()
            self.assertEqual(list(old.iterdump()), original)

    def test_event_and_revision_share_commit_rollback_and_version_conflict(self):
        domain.initialize(self.db)
        self.db.commit()
        day = "2026-11-02"

        def revise():
            domain.revise(self.db, "S1", day, "operator", dict(kwh=5, version=1, reason="虚构修订说明"))
            activity.append(self.db, "S1", "operator", None, "energy", "修订日报", day, 2)

        def batch():
            with self.db:
                revise()
                revise()  # 第二次沿用旧版本，整笔事务回滚。

        self.reject(409, batch)
        self.assertEqual(self.read()["items"], [])
        with self.db:
            revise()
        self.reject(409, revise)
        rows = self.read()["items"]
        self.assertEqual([(r["subjectId"], r["version"]) for r in rows], [(day, 2)])
        self.assertNotIn("虚构修订说明", str(rows))
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM revisions").fetchone()[0], 1)

    def test_demo_and_distinct_public_actors_only_expose_event_fields(self):
        one, two = uuid4().hex, uuid4().hex
        demo = activity.append(self.db, "S1", "operator", None, "request", "提请预审", "req-1")
        activity.append(self.db, "S1", "reviewer", one, "request", "退回预审", "req-1", 2)
        activity.append(self.db, "S1", "operator", None, "request", "重新送审", "req-1", 3)
        last = activity.append(self.db, "S1", "reviewer", two, "request", "通过预审", "req-1", 4)
        changes = self.db.total_changes
        rows = self.read()["items"]
        self.assertEqual(self.db.total_changes, changes)
        self.assertEqual([r["actorId"] for r in rows], [two, None, one, None])
        self.assertTrue(all(r["at"].endswith("+08:00") for r in rows))
        self.assertEqual(rows[0], dict(id=last, stationId="S1", at=rows[0]["at"], role="reviewer",
                                       actorId=two, resource="request", action="通过预审",
                                       subjectId="req-1", version=4))
        self.assertEqual(rows[-1], dict(id=demo, stationId="S1", at=rows[-1]["at"], role="operator",
                                        actorId=None, resource="request", action="提请预审",
                                        subjectId="req-1", version=None))

    def test_only_authorized_station_managers_can_read(self):
        activity.append(self.db, "S1", "operator", None, "task", "下达巡检", "t-1")
        activity.append(self.db, "S2", "manager", None, "site", "更新档案", "S2")
        for role in ("operator", "reviewer", "unknown"):
            self.reject(403, self.read, role=role)
        self.reject(403, self.read, sid="unknown")
        self.reject(404, self.read, tail=["1"])
        for method in ("POST", "PUT", "DELETE"):
            self.reject(405, self.read, method=method)
        with patch.dict(server.REGISTRY, activity=activity):
            url = urlsplit("/api/stations/S1/activity?resource=task")
            for role in ("operator", "reviewer"):
                self.reject(403, server.route, self.db, "GET", url, role, {})
            self.reject(403, server.route, self.db, "GET", url, "manager", {}, ["S2"])
            for stations in (None, ["S1"]):
                result = server.route(self.db, "GET", url, "manager", {}, stations)
                self.assertEqual(result, self.read())
        self.assertEqual([r["stationId"] for r in self.read()["items"]], ["S1"])
        self.assertEqual([r["stationId"] for r in self.read(sid="S2")["items"]], ["S2"])

    @patch.object(activity, "now", return_value="2026-11-10T10:00:00+08:00")
    def test_exclusive_cursor_with_ties_other_stations_and_new_writes(self, _):
        def site(sid):
            return activity.append(self.db, sid, "manager", None, "site", "更新站点档案", sid)

        site("S2")
        activity.append(self.db, "S1", "operator", None, "task", "下达巡检", "t-1")
        first = site("S1")
        site("S2")
        middle = site("S1")
        activity.append(self.db, "S1", "operator", None, "task", "提交巡检", "t-1")
        last = site("S1")
        page = self.read("resource=site&limit=2")
        self.assertEqual([r["id"] for r in page["items"]], [last, middle])
        self.assertEqual(page["nextBefore"], middle)
        newest = site("S1")
        older = self.read(f"resource=site&limit=1&before={middle}")
        self.assertEqual([r["id"] for r in older["items"]], [first])
        self.assertIsNone(older["nextBefore"])
        self.assertEqual(self.read(f"resource=site&before={first}"), dict(items=[], nextBefore=None))
        self.assertEqual(self.read("limit=1")["items"][0]["id"], newest)
        self.assertEqual(self.read("before=1"), dict(items=[], nextBefore=None))

    def test_default_and_maximum_page_sizes(self):
        ids = [activity.append(self.db, "S1", "operator", None, "task", "下达巡检", f"t-{i}")
               for i in range(101)]
        page = self.read()
        self.assertEqual([r["id"] for r in page["items"]], ids[::-1][:50])
        self.assertEqual(page["nextBefore"], ids[-50])
        hundred = self.read("limit=100")
        self.assertEqual(len(hundred["items"]), 100)
        self.assertEqual(hundred["nextBefore"], ids[1])
        exact = self.read(f"before={ids[-1]}&limit=100")
        self.assertEqual(len(exact["items"]), 100)
        self.assertIsNone(exact["nextBefore"])

    def test_each_category_filters_on_its_own(self):
        for resource, subject in (("task", "t-1"), ("production", "prod-1"), ("request", "req-1"),
                                  ("energy", "2026-11-10"), ("plan", "2026-11"), ("asset", "S1-D1"),
                                  ("organization", "S1-U02"), ("site", "S1"), ("defect", "d-1"),
                                  ("safety", "check-1"), ("hazard", "hazard-1"),
                                  ("event", "event-1"), ("tool", "tool-1"),
                                  ("inspectionPlan", "S1-P1"), ("standard", "S1-STD1"),
                                  ("gridPlan", "2026-11"), ("reading", "2026-11-01"),
                                  ("terminal", "T-1"), ("assessment", "A-1"), ("share", "case-1"),
                                  ("checkCategory", "category-1"), ("checkItem", "item-1"),
                                  ("monthlyCheck", "report-1"), ("training", "training-1"),
                                  ("certificate", "cert-1")):
            with self.subTest(resource=resource):
                self.assertEqual(self.read("resource=" + resource), dict(items=[], nextBefore=None))
                event = activity.append(self.db, "S1", "operator", None, resource, "保存", subject, 1)
                page = self.read("resource=" + resource)
                self.assertEqual([r["id"] for r in page["items"]], [event])
                self.assertIsNone(page["nextBefore"])

    def test_invalid_filters_rejected_even_on_empty_station(self):
        for query in ("limit=", "limit=-1", "limit=0", "limit=101", "limit=1.5", "limit=1&limit=1",
                      "before=", "before=0", "before=-2", "before=1&before=2", "before=１２",
                      "before=9223372036854775808", "before=" + "9" * 5000, "resource=", "resource=all",
                      "resource=task&resource=site", "stationId=S2", "role=operator", "offset=0"):
            with self.subTest(query=query[:48]):
                self.reject(400, self.read, query)

    def test_invalid_event_metadata_never_appended(self):
        record = dict(sid="S1", role="operator", actor_id=None, resource="task", action="提交巡检",
                      subject_id="t-1", version=1)
        for name, values in {
            "actor_id": ("", "A" * 32, "a" * 31, "a" * 33, "g" * 32, 0),
            "resource": ("", None, "other"),
            "action": ("", " ", "登录\n", "abc", "虚构附件.jpg", "变" * 41, None),
            "subject_id": ("", " ", "虚构说明", "sample.jpg", "A" * 81, {}, 1),
            "version": (False, 1.0, -1, "1", 2**63),
            "role": ("other", None),
            "sid": ("", "unknown"),
        }.items():
            for value in values:
                with self.subTest(field=name, value=value):
                    status = 403 if name in ("role", "sid") else 400
                    self.reject(status, activity.append, self.db, **{**record, name: value})
        self.assertEqual(self.read(), dict(items=[], nextBefore=None))
        activity.append(self.db, **dict(record, action="变" * 40, subject_id="A" * 80))
        self.assertEqual(len(self.read()["items"]), 1)
