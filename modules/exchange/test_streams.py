"""五类虚构样例只在隔离库演练。"""
import json
import sqlite3
import unittest
from unittest.mock import patch
from uuid import uuid4

import domain
from modules import assets, defects, exchange, sites
from modules.exchange.test_exchange import SAMPLE, SUB, call, setup

NOW = "2026-11-01T12:00:00+08:00"
LATE = "2026-11-01T11:54:59+08:00"
LIMIT = "2026-11-01T11:55:00+08:00"
FUTURE = "2026-11-01T12:00:01+08:00"


class StreamTest(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        setup(self.db)
        with self.db:
            assets.initialize(self.db)
            self.task = domain.change_task(self.db, "S1", None, "operator", {"planId": "S1-P1"})
        clock = patch.object(exchange, "now", return_value=NOW)
        self.clock = clock.start()
        self.addCleanup(clock.stop)
        self.samples = {}
        for candidate in call(self.db, "overview")["candidates"]:
            kind = candidate["kind"]
            self.samples.setdefault(kind, dict(candidate, source="meter-a", messageNo=kind, occurredAt=NOW))
        self.samples["energy"] = dict(SAMPLE, kind="energy", occurredAt=NOW)

    def push(self, body, **kwargs):
        return call(self.db, "messages", body, **kwargs)

    def reject(self, status, body, **kwargs):
        changes = self.db.total_changes
        with self.assertRaises(domain.Problem) as caught:
            self.push(body, **kwargs)
        self.assertEqual(caught.exception.status, status, str(caught.exception))
        self.assertEqual(self.db.total_changes, changes)

    def test_five_types_one_inbox_original_data_unchanged(self):
        self.assertEqual(set(self.samples), {"station", "device", "defect", "inspection", "energy"})

        def originals():
            return [tuple(row) for table in ("daily", "revisions", "tasks", "sites_versions", "assets_bindings",
                                             "defects_records", "defects_history")
                    for row in self.db.execute(f"SELECT * FROM {table} ORDER BY rowid")]

        before = originals()
        sub = call(self.db, "subscriptions", SUB)
        actor = uuid4().hex
        for sequence, (kind, body) in enumerate(self.samples.items(), 1):
            receipt = self.push(body, actor=actor)
            self.assertEqual((receipt["kind"], receipt["sequence"], receipt["actorId"]), (kind, sequence, actor))
            self.assertEqual((receipt["status"], receipt["receivedAt"], receipt["delaySeconds"]),
                             ("accepted", NOW, 0))
            if kind != "energy":
                self.assertEqual(receipt["expectedValue"], body["value"])
                self.assertNotIn("dailyKwh", receipt)
            data = dict(messageId=receipt["id"], subscriptionId=sub["id"], simulateFailure=True)
            pub = call(self.db, "publications", data)
            result = call(self.db, "publications/" + pub["id"] + "/retry", dict(version=1, simulateFailure=False))
            self.assertEqual((result["version"], result["status"]), (2, "delivered"))
            self.assertEqual(call(self.db, "publications", data), dict(result, replayed=True))
        view = call(self.db, "overview", role="reviewer")
        self.assertEqual(originals(), before)
        self.assertEqual(view["serverTime"], NOW)
        self.assertEqual(view["delayThresholdSeconds"], 300)
        self.assertEqual(len(view["inbox"]), 5)
        self.assertEqual(len(view["alerts"]), 5)
        self.assertTrue(all(a["status"] == "recovered" for a in view["alerts"]))
        for key in ("messages", "subscriptions", "publications", "inbox", "alerts"):
            self.assertEqual(call(self.db, "overview/" + key, role="manager"), view[key])
        self.assertEqual([m["sequence"] for m in view["messages"]], [5, 4, 3, 2, 1])
        exchange.check_restore(self.db)

    def test_correction_after_binding_change_keeps_rejected_snapshot(self):
        body = dict(self.samples["device"], value="bad")
        bad = self.push(body)
        with self.db:
            assets.handle(self.db, "PUT", "S1", ["S1-D1", "binding"], {}, "operator",
                          dict(version=1, modelClassId="S1-MC-INV-B", reason="虚构变更"))
        old = dict(self.samples["device"], messageNo="fix", correctsId=bad["id"])
        self.reject(409, old)
        self.reject(404, dict(old, recordId="S1-D2"))
        fixed = self.push(dict(old, recordVersion=2, value="S1-MC-INV-B"))
        self.assertEqual(self.push(body), dict(bad, replayed=True))
        self.assertEqual(bad["expectedValue"], "S1-MC-INV-A")
        self.assertEqual(call(self.db, "overview/alerts")[0]["recoveryId"], fixed["id"])
        exchange.check_restore(self.db)

    def test_rejection_redaction_duplicate_correction_and_scope(self):
        bad_value = "虚构不应回显内容"
        sub = call(self.db, "subscriptions", SUB)
        for kind, body in self.samples.items():
            field = "kwh" if kind == "energy" else "value"
            wrong = dict(body, **{field: bad_value})
            bad = self.push(wrong)
            self.assertEqual((bad["status"], bad[field]), ("rejected", None))
            self.assertEqual(self.push(wrong), dict(bad, replayed=True))
            self.reject(409, body)
            self.reject(409, dict(wrong, occurredAt=LATE))
            self.reject(409, dict(wrong, **{field: -1}))
            self.reject(409, dict(self.samples["device" if kind == "station" else "station"],
                                  messageNo=body["messageNo"]))
            with self.assertRaises(domain.Problem) as error:
                call(self.db, "publications", dict(messageId=bad["id"], subscriptionId=sub["id"],
                                                   simulateFailure=False))
            self.assertEqual(error.exception.status, 409)
            fix = dict(body, messageNo=kind + "-fixed", correctsId=bad["id"])
            self.reject(404, dict(fix, source="meter-b"))
            self.reject(400, dict(fix, **{field: None}))
            fixed = self.push(fix)
            self.assertEqual(self.push(fix), dict(fixed, replayed=True))
            self.reject(409, dict(fix, messageNo=kind + "-extra"))
        view = call(self.db, "overview")
        self.assertNotIn(bad_value, json.dumps(view, ensure_ascii=False))
        self.assertNotIn(bad_value, "\n".join(self.db.iterdump()))
        self.assertEqual(len(view["alerts"]), 5)
        self.assertTrue(all(a["status"] == "recovered" and a["kind"] == "message" for a in view["alerts"]))
        exchange.check_restore(self.db)

    def test_replay_after_all_source_versions_advance(self):
        old = {kind: self.push(body) for kind, body in self.samples.items()}
        with self.db:
            sites.handle(self.db, "PUT", "S1", [], {}, "operator",
                         dict(version=1, ownerAlias="虚构样例", description="虚构变更", status="inactive"))
            assets.handle(self.db, "PUT", "S1", ["S1-D1", "binding"], {}, "operator",
                          dict(version=1, modelClassId="S1-MC-INV-B", reason="虚构变更"))
            defects.handle(self.db, "POST", "S1", ["demo-S1-D3", "actions"], {}, "operator",
                           dict(version=1, action="submit", note="虚构消缺"))
            domain.change_task(self.db, "S1", self.task["id"], "operator",
                               dict(version=1, action="submit", note="虚构巡检"))
            domain.revise(self.db, "S1", SAMPLE["date"], "operator", dict(version=1, kwh=1, reason="虚构修订"))
        view = call(self.db, "overview")
        for kind, body in self.samples.items():
            self.assertEqual(self.push(body), dict(old[kind], replayed=True))
            fresh = dict(body, messageNo=kind + "-new")
            self.reject(409, fresh)
            if kind == "energy":
                self.assertEqual(self.push(dict(fresh, dailyVersion=2))["dailyKwh"], 1)
            else:
                current = next(c for c in view["candidates"] if c["recordId"] == body["recordId"])
                self.assertEqual(current["recordVersion"], 2)
                self.assertNotEqual(current["value"], old[kind]["value"])
                self.assertEqual(self.push(dict(fresh, **current))["status"], "accepted")
        exchange.check_restore(self.db)

    def test_time_alarms_use_serial_order_and_only_same_stream_success(self):
        body = self.samples["station"]
        first = self.push(dict(body, occurredAt=LATE))
        self.assertEqual((first["delayed"], first["delaySeconds"]), (True, 301))
        second = self.push(dict(body, occurredAt=LATE, messageNo="same-second"))
        self.push(dict(body, source="meter-b"))
        self.push(self.samples["device"])
        self.push(dict(body, messageNo="invalid", value=False))
        self.assertEqual(self.push(dict(body, occurredAt=LATE)), dict(first, replayed=True))

        def delays():
            return [a for a in call(self.db, "overview/alerts") if a["kind"] == "delay"]

        self.assertEqual({a["subjectId"] for a in delays()}, {first["id"], second["id"]})
        self.assertTrue(all(a["status"] == "open" for a in delays()))
        recovery = self.push(dict(body, messageNo="exact-limit", occurredAt=LIMIT))
        self.assertEqual((recovery["delayed"], recovery["delaySeconds"]), (False, 300))
        self.push(dict(body, messageNo="later"))
        self.assertTrue(all(a["recoveryId"] == recovery["id"] and a["status"] == "recovered" for a in delays()))
        last = self.push(dict(body, messageNo="late-again", occurredAt=LATE))
        self.push(dict(body, messageNo="later"))
        self.assertEqual([a["subjectId"] for a in delays() if a["status"] == "open"], [last["id"]])
        exchange.check_restore(self.db)

    def test_boundary_permissions_and_future_time(self):
        for kind, body in self.samples.items():
            for invalid in (FUTURE, "2026-02-29T00:00:00+08:00", NOW[:-6], NOW.replace("+08", "+07"),
                            None, 1, True, [], {}, NOW.replace("T", " ")):
                self.reject(400, dict(body, occurredAt=invalid))
            for extra in (dict(at=NOW), dict(receivedAt=NOW), dict(delaySeconds=0), dict(actorId=uuid4().hex),
                          dict(stationId="S1"), dict(payload={}), dict(kind="unlisted")):
                self.reject(400, dict(body, **extra))
            self.reject(403, body, role="manager")
            self.reject(403, body, role="reviewer")
            self.reject(403, body, sid="S2")
            if kind != "energy":
                self.reject(400, dict(body, recordVersion=True))
                self.reject(404, dict(body, recordId="S2-D1" if kind == "device" else "S2"))
                self.reject(400, dict(body, kwh=70))
        self.assertFalse(call(self.db, "overview/messages"))

    def test_legacy_upgrade_unchanged_rows_no_inferred_time(self):
        old = self.push(SAMPLE)
        sub = call(self.db, "subscriptions", SUB)
        call(self.db, "publications", dict(messageId=old["id"], subscriptionId=sub["id"], simulateFailure=False))
        legacy = call(self.db)
        with self.db:
            self.db.execute("DROP TABLE exchange_events")
            before = list(self.db.execute("SELECT * FROM exchange_messages"))
            exchange.initialize(self.db)
            exchange.initialize(self.db)
            self.assertEqual(before, list(self.db.execute("SELECT * FROM exchange_messages")))
        self.assertEqual(self.push(SAMPLE), dict(old, replayed=True))
        self.reject(409, self.samples["energy"])
        msg = self.push(dict(self.samples["energy"], messageNo="delayed", occurredAt=LATE))
        self.push(dict(SAMPLE, messageNo="untimed"))
        self.assertEqual(call(self.db, "overview/alerts")[0]["status"], "open")
        required = call(self.db)
        self.push(self.samples["device"])
        call(self.db, "publications", dict(messageId=msg["id"], subscriptionId=sub["id"], simulateFailure=False))
        self.assertEqual(call(self.db), required)
        self.assertEqual(call(self.db, "inbox"), legacy["inbox"])
        view = call(self.db, "overview")
        self.assertEqual(len(view["inbox"]), 2)
        prior = next(m for m in view["messages"] if m["id"] == old["id"])
        self.assertEqual(prior["receivedAt"], old["at"])
        for field in ("occurredAt", "delayed", "delaySeconds", "sequence"):
            self.assertIsNone(prior[field])
        exchange.check_restore(self.db)

    def test_new_station_without_daily_and_separate_alarm(self):
        sid = "T" + uuid4().hex[:12]
        with self.db:
            self.db.execute("INSERT INTO trial_stations VALUES(?,?,1,?,?,?)",
                            (sid, "虚构样站", "sample", "虚构项目", uuid4().hex))
            self.db.execute("INSERT INTO sites_versions VALUES(?,1,'','','active','operator',?)", (sid, NOW))
            assets.seed_stations(self.db, [dict(id=sid)])
        old = dict(self.samples["station"], occurredAt=LATE)
        original = self.push(old)
        self.reject(404, old, sid=sid)
        self.assertEqual(call(self.db, "overview", sid=sid)["days"], [])
        trial = self.push(dict(old, recordId=sid, occurredAt=NOW), sid=sid)
        self.assertEqual((original["sequence"], trial["sequence"]), (1, 1))
        self.assertEqual(call(self.db, "overview/alerts")[0]["status"], "open")
        self.assertEqual(call(self.db, "overview/alerts", sid=sid), [])
        self.assertEqual(call(self.db, "overview/messages", role="manager", sid="S2"), [])
        with self.db:
            self.db.execute("INSERT INTO sites_versions VALUES(?,2,'','','inactive','operator',?)", (sid, NOW))
        self.reject(403, old, sid=sid)
        exchange.check_restore(self.db)

    def test_restore_detects_changed_event_missing_snapshot_or_reference(self):
        for body in self.samples.values():
            self.push(body)
        self.db.execute("PRAGMA foreign_keys=OFF")
        for sql in ("DELETE FROM exchange_events WHERE sequence=5",
                    "DELETE FROM exchange_messages WHERE messageNo='station'",
                    "UPDATE exchange_events SET sequence=9 WHERE sequence=3",
                    "UPDATE exchange_events SET expectedValue='inactive' WHERE kind='station'",
                    "UPDATE exchange_events SET delaySeconds=-1",
                    "UPDATE exchange_events SET occurredAt='2099-01-01T00:00:00+08:00'",
                    "UPDATE exchange_events SET stationId='unknown'",
                    "DELETE FROM sites_versions WHERE station='S1'",
                    "DELETE FROM assets_bindings WHERE device='S1-D1'",
                    "DELETE FROM defects_history WHERE stationId='S1'",
                    "UPDATE tasks SET data='{}'"):
            with self.subTest(sql=sql):
                self.db.execute("BEGIN")
                self.db.execute(sql)
                with self.assertRaises(domain.Problem) as caught:
                    exchange.check_restore(self.db)
                self.assertEqual(caught.exception.status, 409)
                self.assertNotIn("S1", str(caught.exception))
                self.db.rollback()
        exchange.check_restore(self.db)

    def test_event_write_failure_rolls_back_message(self):
        self.db.execute("""CREATE TEMP TRIGGER skip_event BEFORE INSERT ON exchange_events
                           BEGIN SELECT RAISE(IGNORE); END""")
        with self.assertRaises(domain.Problem) as caught:
            self.push(self.samples["station"])
        self.assertEqual(caught.exception.status, 409)
        self.assertEqual(call(self.db, "overview/messages"), [])
        exchange.check_restore(self.db)
