"""仅使用隔离临时库与虚构样例。"""
import json
import unittest
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from threading import Barrier
from unittest.mock import patch
from uuid import uuid4

import database
import testkit
import domain
from modules import defects, exchange, sites


SAMPLE = dict(source="meter-a", messageNo="demo-001", deviceId="S1-D1",
              date="2026-11-01", dailyVersion=1, kwh=72)
SUB = dict(source="meter-a", subscriber="local-ops")


def skip_insert(db, table):
    # 模拟驱动成功返回但没有落行，其余语句仍在同一原生事务执行。
    run = db.run

    def execute(result, sql, params):
        if sql.startswith("INSERT INTO " + table):
            return result
        return run(result, sql, params)

    return patch.object(db, "run", execute)


def setup(db):
    domain.initialize(db)
    sites.initialize(db)
    defects.initialize(db)
    exchange.initialize(db)
    db.commit()


def call(db, path="", body=None, *, sid="S1", role="operator", actor=None, query=None, method=None):
    method = method or ("GET" if body is None else "POST")
    with testkit.transaction(db, write=method != "GET"):
        return exchange.handle(db, method, sid, path.split("/") if path else [], query or {},
                               role, {} if body is None else body, actor_id=actor)


class ExchangeTest(unittest.TestCase):
    def setUp(self):
        self.db = testkit.module_db(self)
        setup(self.db)

    def call(self, *args, **kwargs):
        result = call(self.db, *args, **kwargs)
        self.assertEqual(result, json.loads(json.dumps(result, allow_nan=False)))
        return result

    def reject(self, status, *args, **kwargs):
        changes = self.db.total_changes
        with self.assertRaises(domain.Problem) as caught:
            self.call(*args, **kwargs)
        self.assertEqual(caught.exception.status, status, str(caught.exception))
        self.assertEqual(changes, self.db.total_changes)

    def publish(self, fail=True):
        message = self.call("messages", SAMPLE)
        sub = self.call("subscriptions", SUB)
        data = dict(messageId=message["id"], subscriptionId=sub["id"], simulateFailure=fail)
        return self.call("publications", data), data

    def test_overview_roles_and_input_boundary(self):
        for role in ("operator", "reviewer", "manager"):
            view = self.call(role=role)
            self.assertTrue(view["simulation"])
            self.assertEqual(view["maxRetries"], 2)
            self.assertEqual(view["devices"][0], dict(id="S1-D1", name="逆变器 01"))
            self.assertIn(dict(date=SAMPLE["date"], version=1, kwh=245184), view["days"])
            for collection in ("messages", "subscriptions", "publications", "inbox", "alerts"):
                self.assertEqual(view[collection], self.call(collection, role=role))
                self.assertEqual(view[collection], [])
        self.assertEqual(self.call(role="manager", sid="S2")["devices"][0]["id"], "S2-D1")
        for role in ("reviewer", "manager"):
            for path in ("messages", "subscriptions", "publications", "publications/x/retry"):
                self.reject(403, path, SAMPLE, role=role)
        self.reject(403, role="unknown")
        self.reject(403, "messages", SAMPLE, sid="S2")
        self.reject(403, "messages", SAMPLE, actor="invalid")
        self.reject(403, sid="S2", role="reviewer")
        self.reject(400, query={"stationId": ["S2"]})
        self.reject(405, "messages", SAMPLE, method="PUT")
        self.reject(405, "inbox", {})
        self.reject(405, "publications/x/retry")
        self.reject(404, "messages/extra")
        for extra in (dict(stationId="S2"), dict(actorId=uuid4().hex), dict(at=domain.now()),
                      dict(role="operator"), dict(source="unknown"), dict(dailyVersion=True),
                      dict(messageNo="x/y"), dict(deviceId=[]), dict(taskId={}), dict(date="2026-02-29")):
            self.reject(400, "messages", dict(SAMPLE, **extra))
        self.reject(400, "subscriptions", dict(SUB, subscriber="remote"))
        self.reject(400, "subscriptions", dict(SUB, role="manager"))
        self.assertEqual(self.call("messages"), [])

    def test_actual_references_and_no_daily_writes(self):
        with testkit.transaction(self.db):
            task = domain.change_task(self.db, "S1", None, "operator", {"planId": "S1-P1"})
            other = domain.change_task(self.db, "S2", None, "operator", {"planId": "S2-P1"})
        self.assertEqual(self.call()["tasks"], [{"id": task["id"]}])
        sample = dict(SAMPLE, deviceId="S1-D3", defectId="demo-S1-D3", taskId=task["id"])
        before = list(self.db.execute("SELECT * FROM daily ORDER BY station,day"))
        for change in (dict(deviceId="S1-D1"), dict(defectId="demo-S2-D5"), dict(taskId=other["id"]),
                       dict(deviceId="S2-D5"), dict(date="2027-01-01")):
            self.reject(404, "messages", dict(sample, **change))
        self.reject(409, "messages", dict(sample, dailyVersion=2))
        actor = uuid4().hex
        result = self.call("messages", sample, actor=actor)
        self.assertEqual((result["status"], result["version"], result["dailyKwh"], result["kwh"]),
                         ("accepted", 1, 245184, 72))
        self.assertEqual((result["role"], result["actorId"]), ("operator", actor))
        self.assertTrue(datetime.fromisoformat(result["at"]).tzinfo)
        self.assertEqual(before, list(self.db.execute("SELECT * FROM daily ORDER BY station,day")))
        self.assertFalse(self.db.execute("SELECT 1 FROM revisions").fetchone())
        exchange.check_restore(self.db)
        with testkit.transaction(self.db):
            self.db.execute("UPDATE tasks SET data='{}' WHERE station='S1'")
        self.reject(409, "messages", dict(sample, messageNo="next"))
        self.invalid_restore()

    def test_same_number_replay_conflict_and_daily_revision(self):
        one = self.call("messages", SAMPLE)
        self.assertFalse(one["replayed"])
        with testkit.transaction(self.db):
            for version in (1, 2):
                domain.revise(self.db, "S1", SAMPLE["date"], "operator",
                              dict(kwh=version, version=version, reason="虚构修订"))
        before = self.db.total_changes
        replay = self.call("messages", dict(SAMPLE, defectId=None), actor=uuid4().hex)
        self.assertEqual(replay, dict(one, replayed=True))
        self.assertEqual(before, self.db.total_changes)
        for change in (dict(deviceId="S1-D2"), dict(kwh=73), dict(dailyVersion=3), dict(kwh=72.0)):
            self.reject(409, "messages", dict(SAMPLE, **change))
        self.reject(409, "messages", dict(SAMPLE, messageNo="other"))
        two = self.call("messages", dict(SAMPLE, source="meter-b", dailyVersion=3, kwh=0))
        self.assertEqual((two["dailyKwh"], two["kwh"]), (2, 0))
        self.assertNotEqual(one["id"], two["id"])
        exchange.check_restore(self.db)
        with testkit.transaction(self.db):
            self.db.execute("DELETE FROM revisions WHERE version=2")
        self.invalid_restore()
        self.reject(409, "messages", SAMPLE)

    def test_redaction_replay_and_explicit_correction(self):
        raw = "虚构坏值不可回显"
        body = dict(SAMPLE, kwh={"sample": raw})
        bad = self.call("messages", body)
        self.assertEqual((bad["status"], bad["kwh"]), ("rejected", None))
        self.assertIn("kWh", bad["reason"])
        self.assertNotIn(raw, repr(testkit.contents(self.db)))
        self.assertNotIn(raw, json.dumps(self.call(), ensure_ascii=False))
        self.assertNotIn("Hash", json.dumps(self.call()))
        self.assertEqual(self.call("messages", body), dict(bad, replayed=True))
        self.reject(409, "messages", dict(SAMPLE, kwh=-1))
        self.reject(409, "messages", SAMPLE)
        self.assertEqual(self.call("alerts")[0]["status"], "open")
        sub = self.call("subscriptions", SUB)
        self.reject(409, "publications", dict(messageId=bad["id"], subscriptionId=sub["id"], simulateFailure=False))
        corrected = dict(SAMPLE, messageNo="fixed", correctsId=bad["id"])
        for delta in (dict(source="meter-b"), dict(deviceId="S1-D2"), dict(date="2026-11-02")):
            self.reject(404, "messages", dict(corrected, **delta))
        self.reject(400, "messages", dict(corrected, kwh=-2))
        fresh = self.call("messages", corrected)
        self.assertEqual(self.call("messages", corrected), dict(fresh, replayed=True))
        self.reject(409, "messages", dict(corrected, messageNo="fixed-again"))
        self.assertEqual(self.call("alerts"), [dict(stationId="S1", kind="message", subjectId=bad["id"],
                         status="recovered", at=bad["at"], recoveredAt=fresh["at"], recoveryId=fresh["id"],
                         reason=bad["reason"])])
        exchange.check_restore(self.db)

    def test_invalid_readings_never_become_pending_publications(self):
        for i, value in enumerate((-1, 10**9 + 1, True, False, 3.5, "72", [], None)):
            row = self.call("messages", dict(SAMPLE, messageNo=str(i), kwh=value))
            self.assertEqual((row["status"], row["kwh"]), ("rejected", None))
        self.assertEqual(len(self.call("alerts")), 8)
        self.assertEqual(self.call("publications"), [])
        self.reject(400, "messages", dict(SAMPLE, kwh=float("nan")))
        self.assertEqual(self.call("messages", dict(SAMPLE, kwh=10**9))["status"], "accepted")
        exchange.check_restore(self.db)

    def test_direct_delivery_duplicate_and_second_subscriber(self):
        result, data = self.publish(False)
        self.assertEqual((result["version"], result["status"], result["retriesLeft"]), (1, "delivered", 0))
        before = self.db.total_changes
        self.assertTrue(self.call("subscriptions", SUB)["replayed"])
        self.assertEqual(self.call("publications", data), dict(result, replayed=True))
        self.assertEqual(before, self.db.total_changes)
        self.reject(409, "publications", dict(data, simulateFailure=True))
        self.reject(409, "publications/" + result["id"] + "/retry", dict(version=1, simulateFailure=False))
        self.reject(400, "publications", dict(data, simulateFailure=1))
        wrong = self.call("subscriptions", dict(SUB, source="meter-b"))
        self.reject(409, "publications", dict(data, subscriptionId=wrong["id"]))
        other = self.call("subscriptions", dict(SUB, subscriber="local-review"))
        second = self.call("publications", dict(data, subscriptionId=other["id"]))
        self.assertEqual({row["id"] for row in self.call("inbox")}, {result["id"], second["id"]})
        self.assertEqual(self.call("alerts"), [])
        exchange.check_restore(self.db)

    def test_retry_recovery_and_attempt_actors(self):
        publication, data = self.publish()
        path = "publications/" + publication["id"] + "/retry"
        self.assertFalse(self.call("inbox"))
        self.assertEqual(self.call("alerts")[0]["status"], "open")
        self.reject(400, path, dict(version=True, simulateFailure=True))
        self.reject(400, path, dict(version=1, simulateFailure=True, actorId=uuid4().hex))
        first, last = uuid4().hex, uuid4().hex
        failure = self.call(path, dict(version=1, simulateFailure=True), actor=first)
        self.assertEqual(failure["retriesLeft"], 1)
        self.reject(409, path, dict(version=1, simulateFailure=False))
        delivered = self.call(path, dict(version=2, simulateFailure=False), actor=last)
        self.assertEqual([a["actorId"] for a in delivered["history"]], [None, first, last])
        self.assertEqual([a["version"] for a in delivered["history"]], [1, 2, 3])
        self.assertEqual([a["status"] for a in delivered["history"]], ["failed", "failed", "delivered"])
        self.assertEqual(self.call("publications", data), dict(delivered, replayed=True))
        self.assertEqual(len(self.call("inbox")), 1)
        self.assertEqual(self.call("inbox"), self.call("publications"))
        self.assertEqual(self.call()["inbox"], self.call("inbox", role="reviewer"))
        self.assertEqual(self.call("alerts")[0]["recoveryId"], publication["id"])
        self.assertEqual(self.call("alerts")[0]["recoveredAt"], delivered["at"])
        exchange.check_restore(self.db)

    def test_retry_budget_is_per_publication(self):
        pub, _ = self.publish()
        path = "publications/" + pub["id"] + "/retry"
        for version in (1, 2):
            result = self.call(path, dict(version=version, simulateFailure=True))
            self.assertEqual(result["retriesLeft"], 2 - version)
        self.reject(409, path, dict(version=3, simulateFailure=False))
        self.assertEqual(self.call("inbox"), [])
        self.assertEqual(self.call("alerts")[0]["status"], "open")
        self.assertIsNone(self.call("alerts")[0]["recoveredAt"])
        exchange.check_restore(self.db)

    def test_station_scope_including_empty_then_inactive_trial(self):
        sid = "T" + uuid4().hex[:12]
        with testkit.transaction(self.db):
            self.db.execute("INSERT INTO trial_stations VALUES(?,?,1,?,?,?)",
                            (sid, "虚构样站", "sample", "虚构项目", uuid4().hex))
            self.db.execute("INSERT INTO sites_versions VALUES(?,1,'','','active','operator',?)", (sid, domain.now()))
        existing, data = self.publish()
        self.assertEqual(self.call(sid=sid)["days"], [])
        self.assertFalse(self.call("messages", sid=sid))
        trial = dict(SAMPLE, deviceId=sid + "-D1")
        self.reject(404, "messages", trial, sid=sid)
        with testkit.transaction(self.db):
            self.db.execute("INSERT INTO daily VALUES(?,?,0,1)", (sid, SAMPLE["date"]))
        msg = self.call("messages", trial, sid=sid)
        sub = self.call("subscriptions", SUB, sid=sid)
        self.reject(404, "publications", dict(data, messageId=msg["id"]), sid=sid)
        self.reject(404, "publications", dict(data, subscriptionId=sub["id"]), sid=sid)
        self.reject(404, "publications/" + existing["id"] + "/retry", dict(version=1, simulateFailure=False), sid=sid)
        self.call("publications", dict(messageId=msg["id"], subscriptionId=sub["id"], simulateFailure=False), sid=sid)
        self.assertEqual(len(self.call("inbox", sid=sid)), 1)
        self.assertFalse(self.call("inbox"))
        self.assertFalse(self.call("publications", role="manager", sid="S2"))
        with testkit.transaction(self.db):
            self.db.execute("INSERT INTO sites_versions VALUES(?,2,'','','inactive','operator',?)", (sid, domain.now()))
        self.reject(403, sid=sid)
        exchange.check_restore(self.db)
        with testkit.transaction(self.db):
            self.db.execute("DELETE FROM trial_stations WHERE station=?", (sid,))
        self.invalid_restore()

    def test_idempotent_init_and_rollback(self):
        pub, _ = self.publish()
        self.db.begin_write()
        exchange.initialize(self.db)
        exchange.handle(self.db, "POST", "S1", ["publications", pub["id"], "retry"], {}, "operator",
                        dict(version=1, simulateFailure=False))
        self.assertTrue(self.db.in_transaction)
        self.db.rollback()
        self.assertEqual(self.call("publications")[0]["version"], 1)
        self.assertEqual(self.call("inbox"), [])
        exchange.check_restore(self.db)

    def test_skipped_history_insert_rolls_back_current_state(self):
        pub, _ = self.publish()
        with skip_insert(self.db, "exchange_attempts"), self.assertRaises(domain.Problem) as caught:
            self.call("publications/" + pub["id"] + "/retry", dict(version=1, simulateFailure=False))
        self.assertEqual(caught.exception.status, 409)
        self.assertEqual(self.call("publications")[0]["version"], 1)
        self.assertFalse(self.call("inbox"))
        self.assertEqual(self.call("alerts")[0]["status"], "open")
        exchange.check_restore(self.db)

    def test_optional_reference_is_rechecked_even_after_publish(self):
        item = self.call("messages", dict(SAMPLE, deviceId="S1-D3", defectId="demo-S1-D3"))
        sub = self.call("subscriptions", SUB)
        self.call("publications", dict(messageId=item["id"], subscriptionId=sub["id"], simulateFailure=False))
        with testkit.transaction(self.db):
            self.db.execute("UPDATE defects_records SET deviceId='S1-D1' WHERE id='demo-S1-D3'")
        self.invalid_restore()
        self.reject(409, "inbox")

    def invalid_restore(self):
        with self.assertRaises(domain.Problem) as caught:
            exchange.check_restore(self.db)
        self.assertEqual(caught.exception.status, 409)
        self.assertNotIn(SAMPLE["messageNo"], str(caught.exception))
        self.assertNotIn(SAMPLE["date"], str(caught.exception))

    def test_restore_rejects_corruption_or_missing_history(self):
        pub, _ = self.publish()
        path = "publications/" + pub["id"] + "/retry"
        self.call(path, dict(version=1, simulateFailure=True))
        self.call(path, dict(version=2, simulateFailure=False))
        self.db._query("SET FOREIGN_KEY_CHECKS=0")
        for sql in (
                "UPDATE exchange_messages SET kwh=3",
                "UPDATE exchange_messages SET dailyVersion=2",
                "UPDATE exchange_messages SET actorId='invalid'",
                "UPDATE exchange_subscriptions SET subscriber='local-review'",
                "UPDATE exchange_subscriptions SET stationId='unknown'",
                "UPDATE exchange_publications SET status='failed'",
                "UPDATE exchange_publications SET version=1",
                "UPDATE exchange_publications SET messageId='missing'",
                "UPDATE exchange_attempts SET status='delivered' WHERE version=2",
                "UPDATE exchange_attempts SET role='manager'",
                "UPDATE exchange_attempts SET at='invalid'",
                "DELETE FROM exchange_attempts WHERE version=2",
                "DELETE FROM exchange_attempts WHERE version=3",
                "DELETE FROM exchange_subscriptions",
                "DELETE FROM exchange_publications",
                "DELETE FROM exchange_messages",
                "DELETE FROM daily WHERE station='S1'"):
            with self.subTest(sql=sql):
                self.db.begin_write()
                self.db.execute(sql)
                self.invalid_restore()
                self.db.rollback()
        exchange.check_restore(self.db)
        copy = testkit.module_db(self, testkit.clone(self, self.db.config))
        testkit.drop_table(copy, "exchange_attempts")
        with patch.object(self, "db", copy):
            self.invalid_restore()
        with testkit.transaction(self.db):
            self.db.execute("DELETE FROM exchange_attempts WHERE version=2")
        self.reject(409, "inbox")
        self.reject(409, path, dict(version=3, simulateFailure=False))

    def test_two_writers_receive_once_and_retry_once(self):
        storage = testkit.fresh(self)
        with database.session(storage, "demo", prepare=True) as db:
            setup(db)
            gate = Barrier(2)

            def concurrent(route, body):
                gate.wait(timeout=5)
                with database.session(storage, "demo", prepare=True) as conn:
                    try:
                        return call(conn, route, body)
                    except domain.Problem as error:
                        return error.status

            with ThreadPoolExecutor(max_workers=2) as pool:
                both = list(pool.map(concurrent, ["messages"] * 2, [SAMPLE] * 2))
                self.assertEqual(both[0]["id"], both[1]["id"])
                self.assertEqual({item["replayed"] for item in both}, {True, False})
                sub = call(db, "subscriptions", SUB)
                pub = call(db, "publications", dict(messageId=both[0]["id"], subscriptionId=sub["id"],
                                                   simulateFailure=True))
                route = "publications/" + pub["id"] + "/retry"
                results = list(pool.map(concurrent, [route] * 2, [dict(version=1, simulateFailure=False)] * 2))
                self.assertEqual(results.count(409), 1)
                self.assertEqual(len(call(db, "inbox")), 1)
                self.assertEqual(len(call(db, "inbox")[0]["history"]), 2)
                exchange.check_restore(db)
