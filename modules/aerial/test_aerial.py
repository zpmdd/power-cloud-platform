"""所有登记、遥测和身份均为临时库中的虚构样例。"""

import sqlite3
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path
from threading import Barrier
from uuid import uuid4

from domain import Problem
from modules import aerial, sites


def reading(version, seq, battery, message=None):
    return dict(version=version, sequence=seq, messageId=message or f"sample-{seq}",
                online=battery is not None, battery=battery, signal=90 if battery is not None else None)


def receipt(version, seq, status, progress):
    return dict(version=version, sequence=seq, messageId=f"task-{seq}", status=status,
                progress=progress, note="虚构任务进度")


def connect(path=":memory:"):
    db = sqlite3.connect(path)
    db.execute("PRAGMA foreign_keys=ON")
    db.row_factory = sqlite3.Row
    return db


class AerialTest(unittest.TestCase):
    def setUp(self):
        self.db = connect()
        self.addCleanup(self.db.close)
        aerial.initialize(self.db)
        self.actor = uuid4().hex

    def call(self, path="", data=None, role="operator", sid="S1", actor=None):
        with self.db:
            return aerial.handle(self.db, "GET" if data is None else "POST", sid,
                                 path.split("/") if path else [], {}, role, data or {}, actor_id=actor)

    def reject(self, status, *args, **kwargs):
        before = self.db.total_changes
        with self.assertRaises(Problem) as caught:
            self.call(*args, **kwargs)
        self.assertEqual(caught.exception.status, status)
        self.assertEqual(self.db.total_changes, before)

    def pair(self, sid="S1"):
        nest = self.call("nests", dict(code="n-1", name="虚构机巢"), sid=sid)
        drone = self.call("drones", dict(code="d-1", name="虚构无人机", nestId=nest["id"]), sid=sid)
        return nest["id"], drone["id"]

    def task(self, nest, drone, code="t-1"):
        return self.call("tasks", dict(code=code, name="虚构任务", nestId=nest, droneId=drone))

    def test_empty_roles_fields_and_codes(self):
        empty = dict(simulation=True, stationId="S1", lowBatteryThreshold=20,
                     nests=[], drones=[], tasks=[], alerts=[])
        for role in ("operator", "reviewer", "manager"):
            self.assertEqual(self.call(role=role), empty)
        self.reject(403, role="unknown")
        self.reject(403, sid="S2")
        self.reject(404, "routes")
        self.reject(404, "nests/missing")
        self.reject(404, "tasks/missing/commands", {})
        for role in ("reviewer", "manager"):
            self.reject(403, "nests", {}, role)
        body = dict(code=" n-1 ", name=" 虚构机巢 ")
        self.reject(403, "nests", body, actor="无效身份")
        for extra in (dict(latitude=1), dict(role="operator"), dict(actorId=self.actor),
                      dict(command="无效字段"), dict(name=" "), dict(code="虚构"), dict(code="a"*33),
                      dict(name="a"*61), dict(at="虚构时间"), dict(stationId="S2"), dict(simulation=False)):
            self.reject(400, "nests", {**body, **extra})
        self.assertEqual(self.call(), empty)
        first = self.call("nests", body, actor=self.actor)
        self.assertEqual((first["name"], first["code"], first["actorId"]), ("虚构机巢", "N-1", self.actor))
        self.assertEqual((first["status"], first["sequence"], first["online"]), ("unknown", 0, None))
        self.assertTrue(first["at"].endswith("+08:00"))
        self.assertTrue(first["simulation"])
        self.reject(409, "nests", dict(body, code="N-1"))
        self.assertIsNone(aerial.check_restore(self.db))

    def test_telemetry_alarm_episodes_and_old_replay(self):
        nest, drone = self.pair()
        path = f"drones/{drone}/telemetry"
        self.call(f"nests/{nest}/telemetry", reading(1, 1, 95, "nest-1"))
        readings = [20, 0, None, None, 15, 21, None, 100]
        states = ["lowBattery", "lowBattery", "offline", "offline", "lowBattery", "online", "offline", "online"]
        items = []
        for seq, (battery, status) in enumerate(zip(readings, states), 1):
            item = self.call(path, reading(seq, seq, battery), actor=self.actor)
            self.assertEqual((item["status"], item["version"], item["sequence"]), (status, seq+1, seq))
            self.assertEqual(item["actorId"], self.actor)
            items.append(item)
        self.assertEqual(items[2]["activeAlerts"], ["lowBattery", "offline"])
        self.assertEqual(items[4]["activeAlerts"], ["lowBattery"])
        self.assertEqual(items[5]["activeAlerts"], [])
        self.assertEqual(self.call(f"drones/{drone}/history", role="reviewer")[1:], items)
        alerts = self.call("alerts", role="manager")
        self.assertEqual([(a["type"], a["openedVersion"], a["recoveredVersion"]) for a in alerts],
                         [("offline", 8, 9), ("lowBattery", 2, 7), ("offline", 4, 6)])
        self.assertTrue(all(a["status"] == "recovered" and a["targetId"] == drone for a in alerts))
        self.assertEqual(len({a["id"] for a in alerts}), 3)
        original = reading(1, 1, 20)
        before = self.db.total_changes
        self.assertEqual(self.call(path, original, actor=self.actor), items[0])
        self.assertEqual(self.db.total_changes, before)
        self.reject(409, path, original, actor=uuid4().hex)
        self.reject(409, path, dict(original, battery=21), actor=self.actor)
        self.reject(409, f"nests/{nest}/telemetry", original, actor=self.actor)
        self.reject(403, path, original, role="manager", actor=self.actor)
        self.assertEqual(self.call("drones")[0], items[-1])
        self.assertEqual(self.call()["alerts"], alerts)

    def test_invalid_telemetry_missing_messages_and_versions(self):
        nest, _ = self.pair()
        path = f"nests/{nest}/telemetry"
        good = reading(1, 1, 65)
        for bad in (dict(version=True), dict(sequence=1.0), dict(sequence=0), dict(online=1),
                    dict(battery=None), dict(battery=True), dict(battery=101), dict(battery=-1),
                    dict(signal=101), dict(signal=False), dict(online=False), dict(messageId=" "),
                    dict(messageId="a"*65), dict(messageId="a/b"), dict(points=[]), dict(actorId=None)):
            with self.subTest(field=next(iter(bad))):
                self.reject(400, path, {**good, **bad})
        self.reject(409, path, dict(good, version=2))
        self.reject(409, path, dict(good, sequence=2))
        self.call(path, good)
        self.reject(409, path, reading(1, 2, 50))
        self.reject(409, path, reading(2, 1, 50, "duplicate"))
        self.reject(409, path, reading(2, 3, 50))
        self.assertEqual(self.call(path, reading(2, 2, 50))["version"], 3)

    def test_task_progress_review_and_binding_history(self):
        nest, drone = self.pair()
        other = self.call("nests", dict(code="N-2", name="虚构乙巢"))["id"]
        self.reject(409, "tasks", dict(code="t-1", name="虚构任务", nestId=other, droneId=drone))
        task = self.task(nest, drone)
        path = "tasks/" + task["id"]
        receipts = path + "/receipts"
        review = path + "/review"
        bind = f"drones/{drone}/binding"
        self.reject(409, bind, dict(nestId=other, version=1))
        self.reject(409, review, dict(version=1, note="虚构复核"), "reviewer")
        self.reject(400, receipts, receipt(1, 1, "inProgress", True))
        self.reject(400, receipts, receipt(1, 1, "completed", 99))
        self.reject(400, receipts, receipt(1, 1, "failed", 100))
        self.reject(409, receipts, receipt(1, 1, "completed", 100))
        self.reject(409, receipts, receipt(1, 2, "inProgress", 10))
        first = receipt(1, 1, "inProgress", 35)
        self.reject(403, receipts, first, "reviewer")
        running = self.call(receipts, first)
        for progress in (34, 35):
            self.reject(409, receipts, receipt(2, 2, "inProgress", progress))
        self.reject(409, receipts, receipt(2, 2, "failed", 20))
        self.reject(409, f"nests/{nest}/telemetry", reading(1, 1, 50, "task-1"))
        done = self.call(receipts, receipt(2, 2, "completed", 100))
        self.reject(409, receipts, receipt(3, 3, "failed", 90))
        note = dict(version=3, note="虚构处置说明")
        for role in ("manager", "operator"):
            self.reject(403, review, note, role)
        reviewed = self.call(review, note, "reviewer", actor=self.actor)
        self.assertEqual((reviewed["status"], reviewed["reviewNote"], reviewed["actorId"]),
                         ("completed", note["note"], self.actor))
        self.reject(409, review, dict(note, version=4), "reviewer")
        self.reject(409, bind, dict(nestId=nest, version=1))
        changed = self.call(bind, dict(nestId=other, version=1))
        self.assertEqual((changed["version"], changed["sequence"], changed["nestId"]), (2, 0, other))
        self.assertEqual(self.call(receipts, first), running)
        self.assertEqual(self.call(path + "/history"), [task, running, done, reviewed])
        self.assertEqual(self.call(path)["nestId"], nest)
        self.assertIsNone(aerial.check_restore(self.db))

    def test_failed_task_and_status_history_after_rebinding(self):
        nest, drone = self.pair()
        other = self.call("nests", dict(code="N-2", name="虚构乙巢"))["id"]
        self.call(f"drones/{drone}/telemetry", reading(1, 1, 12))
        task = self.task(nest, drone)
        route = f"tasks/{task['id']}/receipts"
        failed = self.call(route, receipt(1, 1, "failed", 0))
        self.assertEqual(failed["status"], "failed")
        self.reject(409, route, receipt(2, 2, "inProgress", 30))
        changed = self.call(f"drones/{drone}/binding", dict(version=2, nestId=other))
        self.assertEqual(changed["activeAlerts"], ["lowBattery"])
        self.assertEqual(changed["sequence"], 1)
        self.call(f"drones/{drone}/telemetry", reading(3, 2, 50))
        self.assertEqual(self.call("alerts")[0]["recoveredVersion"], 4)
        self.assertEqual(self.task(other, drone, "T-2")["nestId"], other)
        self.assertIsNone(aerial.check_restore(self.db))

    def test_two_stations_identical_codes_and_receipts_are_independent(self):
        sid = "T" + uuid4().hex[:12]
        with self.db:
            sites.initialize(self.db)
            self.db.execute("INSERT INTO trial_stations VALUES(?,?,1,?,?,?)",
                            (sid, "虚构演练站", "demo", "虚构项目", uuid4().hex))
            self.db.execute("INSERT INTO sites_versions VALUES(?,1,'','','active','operator','')", (sid,))
        nest, drone = self.pair()
        foreign, other = self.pair(sid)
        self.reject(404, f"nests/{foreign}", role="manager")
        self.reject(404, f"drones/{drone}/history", sid=sid)
        self.reject(404, "drones", dict(name="虚构错误关联", code="d-2", nestId=foreign))
        self.reject(404, "tasks", dict(name="虚构错误关联", code="t", nestId=nest, droneId=other))
        self.reject(404, f"drones/{other}/telemetry", reading(1, 1, 0))
        self.call(f"drones/{drone}/telemetry", reading(1, 1, 10))
        self.call(f"drones/{other}/telemetry", reading(1, 1, 90), sid=sid)
        self.assertEqual(len(self.call("alerts")), 1)
        self.assertEqual(self.call("alerts", sid=sid), [])
        self.assertEqual(self.call(role="manager", sid="S2")["drones"], [])
        with self.db:
            self.db.execute("UPDATE sites_versions SET status='disabled' WHERE station=?", (sid,))
        self.reject(403, role="manager", sid=sid)
        self.assertIsNone(aerial.check_restore(self.db))

    def test_caller_controls_commit_and_history_failure_rolls_back_only_one_step(self):
        db = self.db
        db.execute("BEGIN IMMEDIATE")
        nest = aerial.handle(db, "POST", "S1", ["nests"], {}, "operator", dict(code="n", name="虚构机巢"))
        db.execute("""CREATE TEMP TRIGGER refuse_event BEFORE INSERT ON aerial_history
                      WHEN NEW.version=2 BEGIN SELECT RAISE(ABORT,'虚构回滚'); END""")
        with self.assertRaises(sqlite3.IntegrityError):
            aerial.handle(db, "POST", "S1", ["nests", nest["id"], "telemetry"], {}, "operator", reading(1, 1, 5))
        self.assertTrue(db.in_transaction)
        self.assertEqual(aerial.handle(db, "GET", "S1", ["nests"], {}, "reviewer", {}), [nest])
        aerial.check_restore(db)
        db.rollback()
        self.assertFalse(self.call("nests"))

    def test_readonly_restore_detects_missing_originals_bad_references_and_modified_snapshots(self):
        nest, drone = self.pair()
        self.call(f"drones/{drone}/telemetry", reading(1, 1, 8), actor=self.actor)
        self.call(f"drones/{drone}/telemetry", reading(2, 2, 65))
        task = self.task(nest, drone)
        self.call(f"tasks/{task['id']}/receipts", receipt(1, 1, "inProgress", 60))
        self.db.execute("PRAGMA foreign_keys=OFF")
        for sql, args in (
            ("DELETE FROM aerial_history WHERE serial=3", ()),
            ("DELETE FROM aerial_history WHERE serial=6", ()),
            ("DELETE FROM aerial_records WHERE id=?", (nest,)),
            ("UPDATE aerial_records SET code='OTHER' WHERE id=?", (nest,)),
            ("UPDATE aerial_records SET digest='x' WHERE id=?", (drone,)),
            ("UPDATE aerial_history SET serial=7 WHERE serial=4", ()),
            ("UPDATE aerial_history SET stationId='S2' WHERE serial=5", ()),
            ("UPDATE aerial_history SET version=8 WHERE serial=3", ()),
            ("UPDATE aerial_history SET messageId='other' WHERE serial=3", ()),
            ("UPDATE aerial_history SET request='[]' WHERE serial=3", ()),
            ("UPDATE aerial_history SET snapshot='{' WHERE serial=3", ()),
            ("UPDATE aerial_history SET snapshot=replace(snapshot,?,?) WHERE serial=3", (self.actor, uuid4().hex)),
            ("UPDATE aerial_history SET snapshot=replace(snapshot,'lowBattery','online') WHERE serial=3", ()),
            ("UPDATE aerial_history SET request=replace(request,?,?) WHERE serial=5", (drone, uuid4().hex)),
            ("UPDATE aerial_history SET request=replace(request,'\"sequence\":1','\"sequence\":2') WHERE serial=6", ()),
            ("UPDATE aerial_history SET snapshot=replace(snapshot,'+08:00','+00:00') WHERE serial=5", ()),
            ("UPDATE aerial_history SET snapshot=replace(snapshot,'operator','manager') WHERE serial=6", ()),
        ):
            with self.subTest(sql=sql):
                self.db.execute("SAVEPOINT damaged")
                try:
                    self.assertEqual(self.db.execute(sql, args).rowcount, 1)
                    changes = self.db.total_changes
                    with self.assertRaises(Problem) as caught:
                        aerial.check_restore(self.db)
                    self.assertEqual((caught.exception.status, str(caught.exception)),
                                     (409, "航巡演练记录、关联或回执历史不一致"))
                    self.assertEqual(self.db.total_changes, changes)
                finally:
                    self.db.execute("ROLLBACK TO damaged")
                    self.db.execute("RELEASE damaged")
        self.assertIsNone(aerial.check_restore(self.db))

    def test_old_schema_restart_and_concurrent_messages(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "sample.sqlite"
            with closing(connect(path)) as db, db:
                db.execute("CREATE TABLE original(v TEXT)")
                db.execute("INSERT INTO original VALUES('虚构旧资料')")
                aerial.initialize(db)
                nest = aerial.handle(db, "POST", "S1", ["nests"], {}, "operator", dict(code="n", name="虚构机巢"))
            tail = ["nests", nest["id"], "telemetry"]
            barrier = Barrier(2, timeout=5)

            def send(body):
                with closing(connect(path)) as db, db:
                    barrier.wait()
                    try:
                        return aerial.handle(db, "POST", "S1", tail, {}, "operator", body)
                    except Problem as exc:
                        return exc.status

            with ThreadPoolExecutor(max_workers=2) as pool:
                first, second = pool.map(send, [reading(1, 1, 12)] * 2)
                self.assertEqual(first, second)
                self.assertEqual(first["version"], 2)
                results = list(pool.map(send, [reading(2, 2, 42, "two"), reading(2, 2, 83, "another")]))
                self.assertEqual(results.count(409), 1)
            with closing(connect(path)) as db, db:
                aerial.initialize(db)
                self.assertEqual(db.execute("SELECT v FROM original").fetchone()[0], "虚构旧资料")
                self.assertEqual(db.execute("PRAGMA foreign_key_check").fetchall(), [])
            before = path.read_bytes()
            with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)) as db:
                history = aerial.handle(db, "GET", "S1", tail[:2] + ["history"], {}, "manager", {})
                self.assertEqual([item["version"] for item in history], [1, 2, 3])
                self.assertEqual(history[1], first)
                self.assertIn(history[2], results)
                self.assertIsNone(aerial.check_restore(db))
            self.assertEqual(before, path.read_bytes())
