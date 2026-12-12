"""使用独立内存库验证虚构数据、日期边界、角色和持久化契约。"""
import json
import sqlite3
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs

from domain import Problem
from modules import equipment


EVENT = dict(project="演示组（虚构）", type="nearMiss", occurredAt="2026-12-01T14:23",
             description="编号标签缺失（虚构）")
TOOL = dict(project="演示组（虚构）", name="防护用品（虚构）", code="Test-123", model="A（虚构）",
            location="演示柜（虚构）", serialNumber="DEMO-X", remarks="示例（虚构）",
            status="stored", cycleMonths=1, lastCheckDate="2024-01-31")


class EquipmentTests(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.db.row_factory = sqlite3.Row
        self.addCleanup(self.db.close)
        clock = patch.object(equipment, "now", return_value="2026-12-12T12:00:00+08:00")
        self.now = clock.start()
        self.addCleanup(clock.stop)
        equipment.initialize(self.db)

    def call(self, path="", method="GET", body=None, role="operator", sid="S1"):
        uri, _, query = path.partition("?")
        result = equipment.handle(self.db, method, sid, uri.split("/") if uri else [],
                                  parse_qs(query, keep_blank_values=True), role,
                                  {} if body is None else body)
        return json.loads(json.dumps(result, allow_nan=False))

    def denied(self, status, *args, **kwargs):
        with self.assertRaises(Problem) as issue:
            self.call(*args, **kwargs)
        self.assertEqual(issue.exception.status, status, str(issue.exception))

    def test_seed_is_idempotent_and_respects_transaction(self):
        original = self.call()
        self.assertEqual(len(original["events"]), 3)
        self.assertEqual({t["dueStatus"] for t in original["tools"]},
                         {"missing", "soon", "later", "overdue"})
        self.assertTrue(self.db.in_transaction)
        self.db.execute("SAVEPOINT reinit")
        self.call("tools/S1-T1", "PUT", dict(version=1, code="NEW"))
        equipment.initialize(self.db)
        self.assertEqual(self.call("tools/S1-T1")["code"], "NEW")
        self.db.execute("ROLLBACK TO reinit")
        self.assertEqual(original, self.call())
        self.assertEqual({r[0] for r in self.db.execute(
            "SELECT name FROM sqlite_master WHERE type='table'")}, {"equipment_records"})

    def test_station_and_role_boundaries(self):
        other = self.call(role="manager", sid="S2")
        self.assertTrue(other["events"] and other["tools"])
        for row in other["events"] + other["tools"]:
            self.assertEqual(row["stationId"], "S2")
        for role in ("operator", "reviewer"):
            self.denied(403, sid="S2", role=role)
        self.denied(403, role="unknown")
        self.denied(404, "tools/S2-T1")
        self.denied(404, "events/S2-E1", role="manager")
        self.denied(404, "tools/S2-T1", "PUT", dict(version=1, name="虚构"))
        self.denied(404, "events/S2-E2/actions", "POST",
                    dict(version=5, action="evaluate", note="虚构"), role="reviewer")
        for role in ("manager", "reviewer"):
            self.denied(403, "events", "POST", EVENT, role)
            self.denied(403, "tools", "POST", TOOL, role)
            self.denied(403, "tools/S1-T1", "PUT", dict(version=1, code="NEW"), role)
        self.denied(403, "events/S1-E1/actions", "POST",
                    dict(action="analyze", version=1, note="虚构"), "manager")
        self.assertEqual(other, self.call(role="manager", sid="S2"))

    def test_event_tracking_with_return_resubmission_and_closure(self):
        event = self.call("events", "POST", dict(EVENT, foundAt="2026-12-02T00:00:01+08:00"))
        path = "events/" + event["id"]
        self.assertEqual(event["occurredAt"], "2026-12-01T14:23:00+08:00")
        self.assertIsNone(event["completedAt"])
        actions = ("analyze", "investigate", "plan", "submit", "return",
                   "submit", "evaluate", "close")
        statuses = ("analyzed", "investigated", "planned", "submitted", "returned",
                    "submitted", "evaluated", "closed")
        for version, (action, status) in enumerate(zip(actions, statuses), 1):
            role = "reviewer" if action in ("return", "evaluate", "close") else "operator"
            self.assertIn(action, self.call(path, role=role)["actions"])
            self.assertEqual(self.call(path, role="manager")["actions"], [])
            note = f" 虚构记录 {version} "
            body = dict(action=action, version=version, note=note)
            event = self.call(path + "/actions", "POST", body, role)
            self.assertEqual((event["status"], event["version"]), (status, version + 1))
            self.assertEqual(event["history"][-1]["note"], note.strip())
            self.assertEqual(event["foundAt"], "2026-12-02T00:00:01+08:00")
            self.assertEqual(event["completedAt"], self.now.return_value if status == "closed" else None)
            self.denied(409, path + "/actions", "POST", body, role)
        self.assertEqual([h["action"] for h in self.call(path)["history"]], ["report", *actions])
        self.denied(409, path + "/actions", "POST", dict(action="analyze", version=9, note="虚构"))
        self.assertEqual(self.call(path, role="reviewer"), event)

    def test_corrections_keep_complete_revisions_and_registration(self):
        path = "events/S1-E1"
        original = self.call(path)
        self.assertNotIn("foundAt", original)
        self.db.commit()
        self.now.return_value = "2026-12-12T12:34:56+08:00"

        def snapshot(item):
            fields = {k: v for k, v in item.items() if k not in ("actions", "history")}
            return dict(fields, registeredAt=original["history"][0]["at"])

        changes = [
            dict(project=" 虚构组乙 ", type="other", description=" 登记描述补充（虚构） ",
                 occurredAt="2026-11-29T23:59:59", foundAt="2026-12-01T00:00"),
            dict(description="虚构描述修订\n第二行"),
            dict(foundAt=None),
        ]
        previous = original
        for version, updates in enumerate(changes, 1):
            body = dict(version=version, reason="  核对虚构原始登记  ", **updates)
            current = self.call(path, "PUT", body)
            self.assertEqual(current["history"][:-1], previous["history"])
            self.assertEqual(current["history"][-1], dict(
                action="correct", role="operator", version=version + 1, at=self.now.return_value,
                status="reported", note=body["reason"].strip(), before=snapshot(previous), after=snapshot(current)))
            self.assertEqual((current["id"], current["stationId"], current["version"], current["status"],
                              current["completedAt"], current["actions"]),
                             (original["id"], "S1", version + 1, "reported", None, ["analyze"]))
            self.assertEqual(current["project"], "虚构组乙")
            self.assertEqual(current["type"], "other")
            self.assertEqual(current["occurredAt"], "2026-11-29T23:59:59+08:00")
            self.assertEqual(current["description"], changes[min(version - 1, 1)]["description"].strip())
            if version < 3:
                self.assertEqual(current["foundAt"], "2026-12-01T00:00:00+08:00")
            else:
                self.assertNotIn("foundAt", current)
            rows = self.call("events?month=2026-11&foundFrom=2026-12-01&type=other")["items"]
            self.assertEqual([r["id"] for r in rows], [current["id"]] if version < 3 else [])
            self.denied(409, path, "PUT", body)
            previous = current
        self.db.commit()
        equipment.initialize(self.db)
        self.assertEqual(self.call(path), previous)
        self.assertEqual(self.call(path, role="reviewer"), dict(previous, actions=[]))
        self.assertEqual(self.call(path, role="manager"), dict(previous, actions=[]))
        self.assertNotIn("history", self.call("events?type=other")["items"][0])

    def test_correction_validation_and_role_boundaries_are_atomic(self):
        event = self.call("events", "POST", dict(EVENT, foundAt="2026-12-02T00:00"))
        path = "events/" + event["id"]
        body = dict(version=1, reason="虚构登记修订", description="新描述（虚构）")
        start = self.db.total_changes
        for invalid in (dict(version=1, description="未说明原因（虚构）"), dict(reason="虚构"),
                        dict(version=1, reason="虚构"), dict(body, version=True), dict(body, version="1"),
                        dict(body, reason=" \n"), dict(body, reason=None), dict(body, reason="字" * 1001),
                        dict(body, description=" " + EVENT["description"]), dict(body, description=" "),
                        dict(body, project=None), dict(body, type="unknown"), dict(body, foundAt=""),
                        dict(body, occurredAt="2026-12-02T00:00:01"), dict(body, foundAt="2026-12-01T14:22:59"),
                        dict(body, foundAt="2026-12-12T12:00:01"), dict(body, occurredAt="2026-11-30T16:00Z"),
                        dict(body, occurredAt="2026-02-29T00:00")):
            self.denied(400, path, "PUT", invalid)
        for key in ("id", "stationId", "registeredAt", "completedAt", "status", "history", "actions", "note",
                    "action", "before", "after"):
            self.denied(400, path, "PUT", {**body, key: event.get(key)})
        self.denied(400, path + "?q=bad", "PUT", body)
        self.denied(400, path + "/actions", "POST", dict(action="correct", version=1, note="虚构"))
        self.denied(403, path, "PUT", body, sid="S2")
        self.denied(404, "events/S2-E1", "PUT", body)
        for role in ("reviewer", "manager"):
            self.denied(403, path, "PUT", body, role=role)
        self.assertEqual(self.db.total_changes, start)
        self.assertEqual(self.call(path), event)

    def test_correction_never_reopens_after_analysis_return_or_closure(self):
        path = "events/S1-E1"
        change = dict(version=1, reason="虚构原因", project="另一个虚构组")
        changed = self.call(path, "PUT", change)
        action_path = path + "/actions"
        self.denied(409, action_path, "POST", dict(action="analyze", version=1, note="虚构"))
        for version, action in enumerate(("analyze", "investigate", "plan", "submit",
                                          "return", "submit", "evaluate", "close"), 2):
            role = equipment.TRANSITIONS[action][0]
            saved = self.call(action_path, "POST", dict(action=action, version=version, note="虚构记录"), role)
            self.denied(409, path, "PUT", dict(change, version=version + 1, project="虚构调整"))
            self.assertEqual(self.call(path, role=role), saved)
            self.assertEqual(saved["history"][:2], changed["history"])
        self.assertEqual(saved["status"], "closed")

    def test_inconsistent_registration_is_not_overwritten(self):
        current = self.call("events/S1-E1")
        original = {key: value for key, value in current.items() if key != "actions"}
        body = dict(version=1, reason="虚构核对", project="虚构修订")
        for corrupt in (dict(original, stationId="S2", id="S2-E1"), dict(original, history=[]),
                        dict(original, history=original["history"] * 2)):
            self.db.execute("UPDATE equipment_records SET data=? WHERE station='S1' AND kind='events' AND id='S1-E1'",
                            (json.dumps(corrupt),))
            writes = self.db.total_changes
            self.denied(409, "events/S1-E1", "PUT", body)
            self.assertEqual(self.db.total_changes, writes)

    def test_discovery_time_is_optional_and_independent(self):
        original = self.call("events/S1-E1")
        self.assertNotIn("foundAt", original)
        for body in (EVENT, dict(EVENT, foundAt=None)):
            self.assertNotIn("foundAt", self.call("events", "POST", body))
        same = self.call("events", "POST", dict(EVENT, foundAt=EVENT["occurredAt"]))
        self.assertEqual(same["foundAt"], same["occurredAt"])
        latest = self.call("events", "POST", dict(EVENT, foundAt=self.now.return_value))
        self.assertEqual(latest["foundAt"], self.now.return_value)
        self.db.commit()
        changes = self.db.total_changes
        equipment.initialize(self.db)
        self.assertEqual(self.call("events/S1-E1"), original)
        self.assertEqual(self.call("events/" + latest["id"]), latest)
        entries = {row["id"]: row.get("foundAt") for row in self.call()["events"]}
        self.assertEqual(entries[latest["id"]], latest["foundAt"])
        self.assertIsNone(entries[original["id"]])
        for value in ("", " ", 0, False, [], "2026-12-01T14:22:59", "2026-12-12T12:00:01+08:00",
                      "2026-12-03", "2026-12-03T16:00Z", "2026-12-03T16:00+07:00",
                      "2026-02-29T00:00", "2026-12-03T24:00"):
            with self.subTest(foundAt=value):
                self.denied(400, "events", "POST", dict(EVENT, foundAt=value))
        self.denied(400, "events/S1-E1/actions", "POST",
                    dict(version=1, action="analyze", note="虚构记录", foundAt=self.now.return_value))
        self.denied(400, "tools", "POST", dict(TOOL, foundAt=self.now.return_value))
        self.assertEqual(self.db.total_changes, changes)

    def test_discovery_filter_inclusive_days_intersect_occurrence_month(self):
        october = dict(EVENT, occurredAt="2026-10-31T23:59:59")
        unknown = self.call("events", "POST", october)["id"]
        start, end, later = [self.call("events", "POST", dict(october, foundAt=stamp))["id"]
                             for stamp in ("2026-11-01T00:00", "2026-11-01T23:59:59", "2026-11-02T00:00")]
        november = self.call("events", "POST", dict(EVENT, occurredAt="2026-11-01T08:00",
                                                     foundAt="2026-11-01T09:00"))["id"]

        def ids(query):
            return {row["id"] for row in self.call("events?" + query, role="reviewer")["items"]}

        day = "foundFrom=2026-11-01&foundTo=2026-11-01"
        self.assertEqual(ids("month=2026-10"), {start, end, later, unknown})
        self.assertEqual(ids(day), {start, end, november})
        self.assertEqual(ids("foundTo=2026-11-01"), {start, end, november})
        self.assertEqual(ids("foundFrom=2026-11-02"), {later})
        self.assertEqual(ids("month=2026-11&" + day), {november})
        self.assertEqual(ids("month=2026-10&type=nearMiss&q=标签&status=reported&project=演示组（虚构）&" + day),
                         {start, end})
        self.assertEqual(ids("month=2026-12&" + day), set())
        self.assertEqual(ids("foundFrom=2024-02-29&foundTo=2026-11-02"), {start, end, later, november})
        self.assertEqual(self.call("events?" + day, role="manager", sid="S2")["items"], [])
        self.denied(403, "events?" + day, sid="S2")
        for query in ("foundFrom=", "foundTo=2026-02-29", "foundFrom=2026-11-1",
                      "foundTo=2026-11-01T00:00", "foundFrom=2026-11-02&foundTo=2026-11-01",
                      "foundFrom=2026-11-01&foundFrom=2026-11-02", "foundTo=2026-11-01&foundTo="):
            with self.subTest(query=query):
                self.denied(400, "events?" + query)
        self.denied(400, "tools?" + day)

    def test_event_guardrails(self):
        for patch_data in (dict(project=" "), dict(description=""), dict(description="a" * 1001),
                           dict(type=[]), dict(type="invalid"), dict(status="closed"),
                           dict(occurredAt="2026-02-29T12:00"), dict(occurredAt="2026-12-12T12:01"),
                           dict(occurredAt="2026-01-01T12:00Z"), dict(stationId="S2")):
            with self.subTest(patch=patch_data):
                self.denied(400, "events", "POST", {**EVENT, **patch_data})
        path = "events/S1-E1/actions"
        valid = dict(action="analyze", version=1, note="虚构")
        for patch_data in (dict(note=" "), dict(note=None), dict(version=True), dict(action=[]),
                           dict(completedAt="2026-11-01"), dict(action="unexpected")):
            self.denied(400, path, "POST", {**valid, **patch_data})
        self.denied(409, path, "POST", dict(valid, action="submit"))
        self.denied(403, path, "POST", dict(valid, action="close"))
        self.denied(403, path, "POST", valid, "reviewer")
        self.assertEqual(self.call("events/S1-E1")["version"], 1)

    def test_filters_are_combined_and_reject_ambiguous_values(self):
        event = self.call("events", "POST", EVENT)
        prefix = "events?project=演示组（虚构）&month=2026-12&type=nearMiss&q=标签&status="
        rows = self.call(prefix + "reported")["items"]
        self.assertEqual([r["id"] for r in rows], [event["id"]])
        self.assertNotIn("history", rows[0])
        self.assertEqual(self.call(prefix + "closed")["items"], [])
        self.assertEqual(self.call("events?month=2026-10")["items"], [])
        for path in ("events?month=2026-00", "tools?status=closed", "tools?dueStatus=",
                     "tools?dueStatus=bad", "events?status=bad", "events?type=bad",
                     "events?q=a&q=b", "events?dueStatus=soon", "tools?month=2026-11",
                     "events/S1-E1?q=x", "tools?project=%20"):
            self.denied(400, path)
        for path in ("other", "events/S1-T1", "tools/S1-E1", "tools/S1-T1/extra"):
            self.denied(404, path)

    def test_tool_updates_keep_snapshots_and_recalculate_dates(self):
        tool = self.call("tools", "POST", TOOL)
        path = "tools/" + tool["id"]
        self.assertEqual(tool["nextCheckDate"], "2024-02-29")
        revised = self.call(path, "PUT", dict(version=1, cycleMonths=13, status="testing"))
        self.assertEqual(revised["nextCheckDate"], "2025-02-28")
        self.assertEqual(revised["history"][0]["nextCheckDate"], "2024-02-29")
        self.assertEqual(revised["history"][1]["status"], "testing")
        self.assertEqual(revised["serialNumber"], TOOL["serialNumber"])
        updated = self.call(path, "PUT", dict(version=2, lastCheckDate="2026-12-12",
                                               code="test-456", status="stored"))
        self.assertEqual(updated["nextCheckDate"], "2028-01-12")
        self.assertEqual(updated["history"][1]["code"], TOOL["code"])
        self.assertEqual(updated["version"], 3)
        self.denied(409, path, "PUT", dict(version=2, status="retired"))
        self.assertEqual(self.call(path), updated)
        cleared = self.call(path, "PUT", dict(version=3, lastCheckDate=None))
        self.assertEqual(cleared["dueStatus"], "missing")
        self.assertIsNone(cleared["nextCheckDate"])
        self.assertIsNone(cleared["daysRemaining"])
        self.assertEqual(cleared["history"][2]["lastCheckDate"], "2026-12-12")

    def test_due_status_boundaries_recomputed_without_writes(self):
        tool = self.call("tools", "POST", dict(TOOL, lastCheckDate="2026-12-01"))
        path = "tools/" + tool["id"]
        for day, status, days in (("2026-12-01", "later", 31), ("2026-12-02", "soon", 30),
                                  ("2026-12-31", "soon", 1), ("2027-01-01", "today", 0),
                                  ("2027-01-02", "overdue", -1)):
            with self.subTest(day=day):
                self.now.return_value = day + "T00:00:00+08:00"
                detail = self.call(path)
                self.assertEqual(detail["version"], 1)
                self.assertEqual((detail["dueStatus"], detail["daysRemaining"]), (status, days))
                result = self.call("tools?q=tEsT-123&project=演示组（虚构）&status=stored&dueStatus=" + status)
                self.assertEqual(result["asOf"], day)
                self.assertEqual([r["id"] for r in result["items"]], [tool["id"]])
                self.assertNotIn("history", result["items"][0])
                self.assertEqual(self.call("tools?status=testing&q=test-123")["items"], [])

    def test_tool_number_scope_and_conflicts(self):
        tool = self.call("tools", "POST", TOOL)
        path = "tools/" + tool["id"]
        self.denied(400, "tools", "POST", dict(TOOL, code="  TEST-123  "))
        self.denied(400, path, "PUT", dict(version=1, code="demo-01"))
        self.assertEqual(self.call(path), tool)
        self.assertEqual(self.call("tools?status=testing")["items"][0]["code"], "DEMO-01")
        other = self.call("tools?status=testing", role="manager", sid="S2")
        self.assertEqual(other["items"][0]["code"], "DEMO-01")

    def test_tool_validation_blocks_invalid_updates_and_generated_fields(self):
        for patch_data in (dict(name=" "), dict(code=None), dict(code="\0"), dict(project=[]),
                           dict(status="bad"), dict(cycleMonths=0), dict(cycleMonths=True),
                           dict(cycleMonths=2.5), dict(cycleMonths=121), dict(lastCheckDate=""),
                           dict(lastCheckDate="20261201"), dict(lastCheckDate="2026-02-29"),
                           dict(lastCheckDate="2026-12-13"), dict(nextCheckDate="2027-01-01"),
                           dict(dueStatus="later"), dict(version=1), dict(remarks="\ud800")):
            with self.subTest(patch=patch_data):
                self.denied(400, "tools", "POST", {**TOOL, **patch_data})
        for invalid in (dict(cycleMonths=6), dict(version=True), dict(version=1),
                        dict(version=1, stationId="S2"), dict(version=1, history=[])):
            self.denied(400, "tools/S1-T1", "PUT", invalid)
        self.assertEqual(self.call("tools/S1-T1")["version"], 1)


if __name__ == "__main__":
    unittest.main()
