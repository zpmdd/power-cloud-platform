"""仅使用隔离库和虚构的设备、身份、演练主题。"""
import unittest
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from unittest.mock import patch
from uuid import uuid4

import database
import testkit
from domain import Problem
from modules import permit_drills as drills, sites, tickets
from modules.safety.overview import overview


def form(**changes):
    body = dict(type="work", title="资料核对（虚构）", deviceId="S1-D1", requestId=uuid4().hex)
    return {**body, **changes}


def step(row, action, **changes):
    body = dict(version=row["version"], action=action, requestId=uuid4().hex)
    return {**body, **changes}


def actions(row):
    return [row["id"], "actions"]


class PermitDrillTest(unittest.TestCase):
    def setUp(self):
        self.db = testkit.module_db(self)
        drills.initialize(self.db)

    def call(self, body=None, role="operator", tail=(), actor=None, sid="S1", method=None, query=None):
        return drills.handle(self.db, method or ("GET" if body is None else "POST"), sid, list(tail),
                             query or {}, role, body or {}, actor_id=actor)

    def reject(self, code, *args, **kwargs):
        before = self.db.total_changes
        with self.assertRaises(Problem) as error:
            self.call(*args, **kwargs)
        self.assertEqual(error.exception.status, code)
        self.assertTrue(str(error.exception).strip())
        self.assertEqual(self.db.total_changes, before)

    def test_both_types_return_correction_and_full_receipts(self):
        tickets.initialize(self.db)

        def archive():
            return (tickets.archived_between(self.db, "S1", "2000-01-01", "2099-12-31"),
                    overview(self.db, "S1", "2000-01-01", "2099-12-31", include_ticket_details=True))

        before = archive()
        self.assertTrue(before[0])
        self.assertEqual(self.call(), dict(stationId="S1", items=[], notice=drills.NOTICE))
        for kind in ("work", "operation"):
            for signed in (False, True):
                actors = {role: uuid4().hex if signed else None for role in ("operator", "reviewer")}
                row = self.call(form(type=kind), actor=actors["operator"])
                self.assertEqual(row["status"], "pending")
                self.assertEqual(row["type"], kind)
                self.assertEqual(row["allowedActions"], [])
                self.assertIn("虚构", row["notice"])
                self.assertEqual(row["createdAt"], row["history"][0]["at"])
                self.assertEqual(row["history"][0]["actorId"], actors["operator"])
                for action, role, status in (
                    ("return", "reviewer", "returned"), ("resubmit", "operator", "pending"),
                    ("approve", "reviewer", "approved"), ("issue", "reviewer", "issued"),
                    ("permit", "reviewer", "permitted"), ("execute", "operator", "executed"),
                    ("finish", "operator", "finished"), ("archive", "reviewer", "archived"),
                ):
                    target = [row["id"]]
                    actor = actors[role]
                    self.assertIn(action, self.call(role=role, tail=target, actor=actor)["allowedActions"])
                    self.assertEqual(self.call(role="manager", tail=target)["allowedActions"], [])
                    payload = step(row, action)
                    if action == "return":
                        payload["note"] = "请更正虚构示例"
                    if action == "resubmit":
                        payload.update(deviceId="S1-D2", title="虚构新主题")
                    result = self.call(payload, role, actions(row), actor)
                    self.assertEqual(result["history"][:-1], row["history"])
                    self.assertEqual(result["version"], row["version"] + 1)
                    self.assertEqual(result["status"], status)
                    event = result["history"][-1]
                    self.assertEqual((event["action"], event["role"], event["actorId"], event["requestId"]),
                                     (action, role, actor, payload["requestId"]))
                    self.assertEqual(result["updatedAt"], event["at"])
                    self.assertEqual(result["version"], event["version"])
                    self.assertTrue(event["at"].endswith("+08:00"))
                    self.assertEqual(result, self.call(role=role, tail=target, actor=actor))
                    count = self.db.total_changes
                    self.assertEqual(self.call(payload, role, actions(row), actor), result)
                    self.assertEqual(self.db.total_changes, count)
                    drills.check_restore(self.db)
                    row = result
                self.assertEqual(row["version"], 9)
                self.assertEqual(row["allowedActions"], [])
                self.assertEqual(row["history"][1]["deviceId"], "S1-D1")
                self.assertEqual(row["history"][1]["note"], "请更正虚构示例")
                self.assertEqual((row["title"], row["deviceId"]), ("虚构新主题", "S1-D2"))
                self.reject(409, step(row, "archive"), "reviewer", actions(row), actors["reviewer"])
                self.assertEqual(self.call(role="manager")["items"][0]["id"], row["id"])
        self.assertEqual(len(self.call()["items"]), 4)
        self.assertEqual(archive(), before)

    def test_role_change_and_identity_mode_cannot_cross_sides(self):
        a, b, c = (uuid4().hex for _ in range(3))
        row = self.call(form(), actor=a)
        approval = step(row, "approve")
        self.reject(403, approval, "operator", actions(row), b)
        self.reject(403, approval, "manager", actions(row), b)
        for actor in (a, None, "", "bad"):
            self.reject(403, approval, "reviewer", actions(row), actor)
        self.assertEqual(self.call(role="reviewer", tail=[row["id"]], actor=a)["allowedActions"], [])
        returned = self.call(step(row, "return", note="虚构更正"), "reviewer", actions(row), b)
        correction = step(returned, "resubmit", title="更正（虚构）", deviceId="S1-D2")
        self.reject(403, correction, "operator", actions(row), b)
        self.reject(404, dict(correction, deviceId="S2-D1"), "operator", actions(row), a)
        pending = self.call(correction, "operator", actions(row), c)
        self.reject(403, step(pending, "approve"), "reviewer", actions(row), a)
        self.reject(403, step(pending, "approve"), "reviewer", actions(row), c)
        self.assertEqual(self.call(step(pending, "approve"), "reviewer", actions(row), b)["version"], 4)
        demo = self.call(form())
        self.reject(403, step(demo, "approve"), "reviewer", actions(demo), b)
        drills.check_restore(self.db)

    def test_station_access_and_strict_input(self):
        row = self.call(form())
        for role in ("manager", "reviewer"):
            self.reject(403, form(), role)
        self.reject(403, role="unknown")
        self.reject(403, sid="S2")
        self.reject(403, form(deviceId="S2-D1"), sid="S2")
        self.assertEqual(self.call(role="manager", sid="S2")["items"], [])
        self.reject(404, role="manager", sid="S2", tail=[row["id"]])
        self.reject(404, step(row, "approve"), "reviewer", ["missing", "actions"])
        self.reject(404, form(deviceId="S2-D1"))
        self.reject(400, query={"role": ["operator"]})
        self.reject(405, method="PUT")
        for key, value in (("actorId", uuid4().hex), ("role", "reviewer"), ("version", 1),
                           ("stationId", "S2"), ("signature", "虚构"), ("title", "  "), ("title", "字"*101),
                           ("title", "\ud800"), ("type", "invalid"), ("deviceId", []), ("note", "\x00"),
                           ("requestId", " "), ("requestId", "x"*129), ("note", "字"*501)):
            self.reject(400, form(**{key: value}))
        for changes in (dict(version=True), dict(version="1"), dict(actorId=None), dict(type="operation"),
                        dict(status="approved"), dict(at=""), dict(deviceId="S1-D2"), dict(note=[])):
            self.reject(400, step(row, "approve", **changes), "reviewer", actions(row))
        self.reject(400, step(row, "return", note=" "), "reviewer", actions(row))
        self.reject(400, step(row, []), "reviewer", actions(row))
        self.reject(400, step(row, "fill"), "operator", actions(row))
        for action in ("issue", "permit", "archive"):
            self.reject(409, step(row, action), "reviewer", actions(row))
        for action in ("execute", "finish"):
            self.reject(409, step(row, action), "operator", actions(row))
        self.assertEqual(self.call(tail=[row["id"]]), row)

    def test_replay_after_progress_cannot_target_another_record_or_version(self):
        a, b = uuid4().hex, uuid4().hex
        create = form()
        row = self.call(create, actor=a)
        adjacent = self.call(form(), actor=a)
        self.reject(409, dict(create, type="operation"), actor=a)
        self.reject(403, create, actor=b)
        approval = step(row, "approve")
        approved = self.call(approval, "reviewer", actions(row), b)
        self.reject(409, approval, "reviewer", actions(adjacent), b)
        self.reject(409, dict(approval, note="新内容"), "reviewer", actions(row), b)
        self.reject(409, dict(approval, version=2), "reviewer", actions(row), b)
        self.reject(409, step(row, "issue"), "reviewer", actions(row), b)
        issued = self.call(step(approved, "issue"), "reviewer", actions(row), b)
        changes = self.db.total_changes
        self.assertEqual(self.call(approval, "reviewer", actions(row), b), issued)
        self.assertEqual(self.call(create, actor=a), self.call(tail=[row["id"]], actor=a))
        self.assertEqual(self.db.total_changes, changes)
        self.assertEqual(self.call(tail=[adjacent["id"]], actor=a), adjacent)

    def test_test_station_retains_receipts_after_disable(self):
        sites.initialize(self.db)
        sid = "T" + uuid4().hex[:12]
        self.reject(403, sid=sid)
        self.db.execute("INSERT INTO trial_stations VALUES(?,?,?,?,?,?)",
                        (sid, "虚构演练站", 1, "example", "虚构项目部", uuid4().hex))
        self.db.execute("INSERT INTO sites_versions VALUES(?,1,'虚构','虚构','active','operator',?)",
                        (sid, drills.now()))
        create = form()
        first = self.call(create)
        other = self.call(dict(create, deviceId=sid + "-D1"), sid=sid)
        self.assertNotEqual(other["id"], first["id"])
        self.reject(404, role="reviewer", sid=sid, tail=[first["id"]])
        self.reject(404, step(first, "approve"), "reviewer", actions(first), sid=sid)
        self.reject(404, form(), sid=sid)
        self.assertEqual(len(self.call(sid=sid)["items"]), 1)
        self.db.execute("UPDATE sites_versions SET status='inactive' WHERE station=?", (sid,))
        self.reject(403, role="manager", sid=sid)
        drills.check_restore(self.db)
        self.db.execute("DELETE FROM trial_stations WHERE station=?", (sid,))
        self.restore_error()

    def restore_error(self):
        with self.assertRaises(Problem) as caught:
            drills.check_restore(self.db)
        self.assertEqual(caught.exception.status, 409)
        self.assertEqual(str(caught.exception), drills._DAMAGED)

    def test_restore_rejects_gaps_invalid_steps_and_orphans(self):
        a, b = uuid4().hex, uuid4().hex
        create = form()
        row = self.call(create, actor=a)
        approved = self.call(step(row, "approve"), "reviewer", actions(row), b)
        issued = self.call(step(approved, "issue"), "reviewer", actions(row), b)
        self.db.commit()
        self.db._query("SET FOREIGN_KEY_CHECKS=0")
        for sql in (
            "DELETE FROM permit_drill_records",
            "DELETE FROM permit_drill_steps",
            "DELETE FROM permit_drill_steps WHERE version=2",
            "DELETE FROM permit_drill_steps WHERE version=3",
            "UPDATE permit_drill_records SET version=1",
            "UPDATE permit_drill_records SET status='archived'",
            "UPDATE permit_drill_records SET type='operation'",
            "UPDATE permit_drill_records SET stationId='unknown'",
            "UPDATE permit_drill_steps SET status='returned' WHERE version=2",
            "UPDATE permit_drill_steps SET action='archive' WHERE version=2",
            "UPDATE permit_drill_steps SET deviceId='S2-D1' WHERE version=1",
            "UPDATE permit_drill_steps SET role='operator' WHERE version=2",
            "UPDATE permit_drill_steps SET actorId=NULL WHERE version=2",
            "UPDATE permit_drill_steps s JOIN permit_drill_steps first_step ON s.drillId=first_step.drillId "
            "SET s.actorId=first_step.actorId WHERE first_step.version=1",
            "UPDATE permit_drill_steps SET at='2026-02-31T00:00:00+08:00'",
            "UPDATE permit_drill_steps SET at='2000-01-01T00:00:00+08:00' WHERE version=2",
            "UPDATE permit_drill_steps SET note='虚构变更内容'",
            "UPDATE permit_drill_steps SET requestId=' ' WHERE version=1",
            "UPDATE permit_drill_records SET snapshot='损坏'",
        ):
            with self.subTest(sql=sql):
                self.db.begin_write()
                self.db.execute(sql)
                self.restore_error()
                self.db.rollback()
        # MySQL 文本列拒绝非法字节，在独立副本中改用二进制列模拟原始资料损坏。
        copy = testkit.module_db(self, testkit.clone(self, self.db.config))
        with patch.object(self, "db", copy):
            copy._query("ALTER TABLE permit_drill_steps MODIFY title BLOB NOT NULL")
            copy.execute("UPDATE permit_drill_steps SET title=? WHERE version=2", (b"\xff",))
            self.restore_error()
            testkit.drop_table(copy, "permit_drill_steps")
            self.restore_error()
        self.db.execute("DELETE FROM permit_drill_steps WHERE version=2")
        self.reject(409, role="manager")
        self.reject(409, tail=[row["id"]])
        self.reject(409, step(issued, "permit"), "reviewer", actions(issued), b)
        self.reject(409, create, actor=a)
        self.db.rollback()
        changes = self.db.total_changes
        drills.initialize(self.db)
        drills.check_restore(self.db)
        self.assertEqual(self.call(role="reviewer", tail=[row["id"]], actor=b), issued)
        self.assertEqual(self.db.total_changes, changes)

    def test_partial_write_rolls_back_without_committing_the_callers_transaction(self):
        testkit.reject_write(self.db, "fail_step", "permit_drill_steps", "@reject_step = 1")
        self.db.begin_write()
        row = self.call(form())
        self.db._query("SET @reject_step=1")
        with self.assertRaises(database.IntegrityError):
            self.call(step(row, "approve"), "reviewer", actions(row))
        with self.assertRaises(database.IntegrityError):
            self.call(form())
        self.assertEqual(self.call()["items"], [row])
        self.assertTrue(self.db.in_transaction)
        drills.check_restore(self.db)
        self.db.rollback()
        self.assertEqual(self.call()["items"], [])

    def test_concurrent_retry_and_competing_actions_survive_reopen(self):
        storage = testkit.fresh(self)
        with database.session(storage, "demo", prepare=True) as db:
            drills.initialize(db)

        def race(role, tail, payloads):
            ready = Barrier(2, timeout=5)

            def write(payload):
                ready.wait()
                with database.session(storage, "demo", prepare=True) as conn:
                    try:
                        return drills.handle(conn, "POST", "S1", tail, {}, role, payload)
                    except Problem as error:
                        return error.status

            with ThreadPoolExecutor(max_workers=2) as pool:
                return list(pool.map(write, payloads))

        first, second = race("operator", [], [form()] * 2)
        self.assertEqual(first, second)
        results = race("reviewer", actions(first), [step(first, "approve"), step(first, "return", note="虚构")])
        self.assertEqual(results.count(409), 1)
        with database.session(storage, "demo", prepare=True) as db:
            drills.initialize(db)
            testkit.read_only(db)
            drills.check_restore(db)
            saved, = drills.handle(db, "GET", "S1", [], {}, "reviewer", {})["items"]
            self.assertIn(saved, results)
            self.assertEqual(saved["version"], 2)

    def test_clock_regression_is_not_recorded(self):
        row = self.call(form())
        with patch.object(drills, "now", return_value="2000-01-01T00:00:00+08:00"):
            self.reject(409, step(row, "approve"), "reviewer", actions(row))
        self.assertEqual(self.call(tail=[row["id"]]), row)
