"""电力云平台 · 独立虚构台账测试。"""

import json
import sqlite3
import unittest
from collections import Counter
from urllib.parse import parse_qs, urlsplit

from domain import Problem, STATIONS, devices
from modules import assets


class AssetsTest(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.row_factory = sqlite3.Row
        self.db.execute("PRAGMA foreign_keys=ON")
        with self.db:
            assets.initialize(self.db)

    def request(self, path="", *, sid="S1", role="operator", body=None):
        url = urlsplit(path)
        data = assets.handle(
            self.db, "GET" if body is None else "PUT", sid,
            url.path.split("/") if url.path else [],
            parse_qs(url.query, keep_blank_values=True), role, body or {})
        return json.loads(json.dumps(data, allow_nan=False))

    def rejected(self, status, *args, **kwargs):
        with self.assertRaises(Problem) as raised:
            self.request(*args, **kwargs)
        self.assertEqual(raised.exception.status, status)

    def test_initialize_is_idempotent_and_respects_caller_transaction(self):
        original = self.request("S1-D7")
        self.db.execute("BEGIN")
        updated = self.request("S1-D7/position", body=dict(x=0.2, y=0.6, version=1))
        assets.initialize(self.db)
        self.assertTrue(self.db.in_transaction)
        self.assertEqual(self.request("S1-D7"), updated)
        self.assertEqual(len(self.request("components")), 16)
        self.assertEqual(self.db.execute("PRAGMA foreign_key_check").fetchall(), [])
        self.db.rollback()
        self.assertEqual(self.request("S1-D7"), original)

    def test_devices_match_station_and_base_resource(self):
        for site in STATIONS:
            sid = site["id"]
            rows = self.request(role="manager", sid=sid)
            expected = list(devices(sid))
            self.assertEqual([{k: row[k] for k in expected[0]} for row in rows], expected)
            stats = self.request("stats", sid=sid, role="manager")
            self.assertEqual((stats["stationId"], stats["capacityMW"]), (sid, site["capacityMW"]))
            self.assertEqual(stats["byStatus"], {"normal": 7, "warning": 1})
            self.assertEqual((stats["total"], stats["componentCount"]), (8, 16))
            self.assertEqual((stats["marked"], stats["unmarked"], stats["locked"]), (6, 2, 0))
            for row in rows:
                detail = self.request(row["id"], sid=sid, role="manager")
                self.assertEqual(len(detail.pop("components")), row["componentCount"])
                self.assertTrue(detail.pop("parameters"))
                self.assertIsInstance(detail.pop("maintenanceRecords"), list)
                self.assertEqual(detail, row)

    def test_area_tree_agrees_with_subtree_filter_and_device_paths(self):
        def walk(node, path):
            self.assertEqual(node["parentId"], path[-1] if path else None)
            ids = list(node["deviceIds"])
            for did in ids:
                self.assertEqual(self.request(did)["areaPath"], path + [node["id"]])
            for child in node["children"]:
                ids.extend(walk(child, path + [node["id"]]))
            self.assertEqual(node["deviceCount"], len(ids))
            rows = self.request("?areaId=" + node["id"])
            self.assertCountEqual(ids, [row["id"] for row in rows])
            return ids

        tree = self.request("areas")
        self.assertEqual(tree["id"], "S1")
        self.assertCountEqual(walk(tree, []), [d["id"] for d in devices("S1")])

    def test_type_model_and_manufacturer_filters(self):
        types = self.request("types")
        self.assertEqual(len(types), 5)
        for group in types:
            models = self.request("models?type=" + group["type"])
            self.assertEqual(group["models"], [m["model"] for m in models])
            self.assertEqual(group["deviceCount"], sum(m["deviceCount"] for m in models))
            for model in models:
                detail = self.request("models/" + model["model"])
                self.assertTrue(detail.pop("parameters"))
                self.assertIsInstance(detail.pop("maintenanceRecords"), list)
                self.assertEqual(detail, model)
                rows = self.request("?model=" + model["model"] + "&manufacturer=" + model["manufacturer"])
                self.assertEqual([d["id"] for d in rows], model["deviceIds"])
        self.assertEqual(len(self.request("models?q=示例电气乙")), 2)

    def test_filters_stats_and_empty_results(self):
        query = "?areaId=S1-A1&type=逆变器&status=warning&marked=true&locked=false&q=demo-03"
        self.assertEqual([d["id"] for d in self.request(query)], ["S1-D3"])
        stats = self.request("stats" + query)
        self.assertEqual((stats["total"], stats["componentCount"]), (1, 2))
        self.assertEqual(stats["byArea"], {"S1-A12": 1})
        self.assertEqual(stats["byModel"], {"DEMO-03": 1})
        self.assertEqual(stats["byType"], {"逆变器": 1})
        self.assertEqual(stats["byStatus"], {"normal": 0, "warning": 1})
        self.assertEqual(self.request("?areaId=S1-A11&status=warning"), [])
        empty = self.request("stats?areaId=S1-A11&status=warning")
        self.assertEqual((empty["total"], empty["componentCount"], empty["byType"]), (0, 0, {}))
        self.assertEqual(empty["byStatus"], {"normal": 0, "warning": 0})

    def test_component_ledger(self):
        parts = self.request("components")
        self.assertEqual(len({p["serialNumber"] for p in parts}), 16)
        self.assertEqual(len(self.request("components?areaId=S1-A1&q=风扇")), 4)
        for part in parts:
            self.assertEqual(self.request("components/" + part["id"]), part)
            self.assertIn(part, self.request(part["deviceId"])["components"])
        self.assertEqual(self.request("components?deviceId=S1-D7&q=demo-ir"),
                         self.request("S1-D7")["components"][:1])

    def test_bays_parameters_and_maintenance_belong_to_station_and_model(self):
        for sid in ("S1", "S2"):
            access = dict(sid=sid, role="manager")
            rows = self.request(**access)
            self.assertEqual(len({r["bayCode"] for r in rows}), len(rows))
            for row in rows:
                self.assertEqual(self.request("?q=" + row["bayCode"].lower(), **access), [row])
                dev = self.request(row["id"], **access)
                model = self.request("models/" + dev["model"], **access)
                self.assertEqual(dev["parameters"], model["parameters"])
                for p in dev["parameters"]:
                    self.assertTrue(p["name"] and p["unit"])
                    self.assertIn(type(p["value"]), (int, float))
                records = dev["maintenanceRecords"]
                self.assertEqual(records, [r for r in model["maintenanceRecords"]
                                           if r["deviceId"] == row["id"]])
                dates = [r["at"] for r in records]
                self.assertEqual(dates, sorted(dates, reverse=True))
                for r in records:
                    self.assertTrue(r["id"] and r["at"].endswith("+08:00") and r["title"] and r["result"])
        self.assertEqual(len(self.request("S1-D1")["maintenanceRecords"]), 2)
        self.assertEqual(self.request("S1-D8")["maintenanceRecords"], [])
        self.assertEqual(self.request("models/DEMO-08")["maintenanceRecords"], [])

    def test_model_tree_filters_and_station_summary(self):
        classes = self.request("model-classes")
        by_id = {c["id"]: c for c in classes}
        self.assertEqual(len(classes), len(by_id))
        rows = self.request()
        counts = Counter(r["binding"]["modelClassId"] for r in rows)
        stats = self.request("stats")
        self.assertEqual(stats["byModelClass"], counts)
        self.assertEqual(stats["stationName"], STATIONS[0]["name"])
        self.assertEqual(stats["energyType"], "光伏")
        self.assertIn("虚构", stats["owner"])
        self.assertNotEqual(stats["owner"], self.request("stats", role="manager", sid="S2")["owner"])
        for dev in rows:
            self.assertEqual(by_id[dev["binding"]["modelClassId"]]["type"], dev["type"])
            self.assertEqual(dev["binding"]["version"], 1)
        for item in classes:
            if item["parentId"]:
                self.assertEqual(by_id[item["parentId"]]["type"], item["type"])
                size = counts[item["id"]]
            else:
                size = stats["byType"][item["type"]]
            query = "?modelClassId=" + item["id"]
            self.assertEqual(len(self.request(query)), size)
            self.assertEqual(self.request("stats" + query)["total"], size)
            for resource in ("types", "models"):
                self.assertEqual(sum(r["deviceCount"] for r in self.request(resource + query)), size)
        empty = self.request("stats?modelClassId=S1-MC-INV&areaId=S1-A3")
        self.assertEqual((empty["total"], empty["byModelClass"]), (0, {}))

    def test_binding_records_are_independent_of_position_and_effective_in_filters(self):
        path = "S1-D3/binding"
        self.assertEqual(self.request(path + "/history"), [])
        old = self.request("S1-D3/position", body=dict(version=1, locked=True))
        self.assertEqual((old["version"], old["binding"]["version"]), (2, 1))
        body = dict(modelClassId="S1-MC-INV-A", version=1, reason="  虚构分类复核  ")
        changed = self.request(path, body=body)
        self.assertEqual(changed, dict(old, binding=dict(modelClassId=body["modelClassId"], version=2)))
        self.rejected(409, path, body=body)
        query = "?locked=true&marked=true&areaId=S1-A1&status=warning&modelClassId="
        self.assertEqual(self.request(query + old["binding"]["modelClassId"]), [])
        self.assertEqual([d["id"] for d in self.request(query + body["modelClassId"])], ["S1-D3"])
        self.assertEqual(self.request("stats" + query + "S1-MC-INV")["byModelClass"],
                         {body["modelClassId"]: 1})
        self.rejected(409, "S1-D3/position", body=dict(x=0, y=1, version=2))
        second = self.request(path, body=dict(version=2, modelClassId="S1-MC-INV", reason="转到通用"))
        self.assertEqual(second["binding"]["version"], 3)
        self.assertEqual(self.request(query + "S1-MC-INV")[0]["binding"], second["binding"])
        unlocked = self.request("S1-D3/position", body=dict(version=2, locked=False))
        self.assertEqual(unlocked["binding"], second["binding"])
        assets.initialize(self.db)
        self.assertEqual(self.request("S1-D3"), unlocked)
        history = self.request(path + "/history", role="reviewer")
        self.assertEqual([r["version"] for r in history], [3, 2])
        self.assertEqual([r["reason"] for r in history], ["转到通用", "虚构分类复核"])
        self.assertEqual(history[0]["modelClassId"], second["binding"]["modelClassId"])
        self.assertEqual(history[0]["beforeModelClassId"], history[1]["modelClassId"])
        self.assertEqual(history[1]["beforeModelClassId"], old["binding"]["modelClassId"])
        for event in history:
            self.assertTrue(event["at"].endswith("+08:00"))
            self.assertEqual((event["deviceId"], event["role"]), ("S1-D3", "operator"))
        self.assertEqual(self.request("S1-D1/binding/history"), [])

    def test_invalid_binding_and_permissions_leave_no_history(self):
        path = "S1-D1/binding"
        original = self.request("S1-D1")
        valid = dict(version=1, modelClassId="S1-MC-INV-B", reason="虚构维护")
        for field, values in {
            "reason": (" ", None, 0, [], "长" * 1001),
            "version": (True, 1.0, "1", None),
            "modelClassId": (None, [], {}, "", " ", "S1-MC-MET", original["binding"]["modelClassId"]),
        }.items():
            for value in values:
                with self.subTest(field=field, value=value):
                    self.rejected(400, path, body={**valid, field: value})
            self.rejected(400, path, body={k: v for k, v in valid.items() if k != field})
        self.rejected(400, path, body=dict(valid, stationId="S2"))
        self.rejected(400, path + "?q=test", body=valid)
        self.rejected(400, path + "/history?q=test")
        self.rejected(400, "?modelClassId=S1-MC-INV&modelClassId=S1-MC-TR")
        self.rejected(400, "model-classes?type=SVG")
        self.rejected(409, path, body=dict(valid, version=2))
        for role in ("reviewer", "manager"):
            self.rejected(403, path, role=role, body=valid)
            self.assertEqual(self.request(path + "/history", role=role), [])
        self.rejected(403, "model-classes", sid="S2")
        self.rejected(403, "S2-D1/binding", sid="S2", role="manager", body=valid)
        self.rejected(404, path, body=dict(valid, modelClassId="S2-MC-INV-B"))
        self.rejected(404, "S2-D1/binding", body=valid)
        self.rejected(404, "S2-D1/binding/history", role="manager")
        self.rejected(404, "stats?modelClassId=S2-MC-INV", role="manager")
        self.assertEqual(self.request("S1-D1"), original)
        self.assertEqual(self.request(path + "/history"), [])

    def test_binding_rollback_restores_current_and_history(self):
        before = self.request("S1-D1")
        self.db.execute("BEGIN")
        self.request("S1-D1/binding", body=dict(
            version=1, modelClassId="S1-MC-INV-B", reason="虚构测试"))
        self.assertEqual(len(self.request("S1-D1/binding/history")), 1)
        self.db.rollback()
        self.assertEqual(self.request("S1-D1"), before)
        self.assertEqual(self.request("S1-D1/binding/history"), [])

    def test_position_mark_lock_unlock_move_clear_and_stale_version(self):
        path = "S1-D7/position"
        self.assertIsNone(self.request("S1-D7")["position"])
        marked = self.request(path, body=dict(x=0, y=1, version=1))
        self.assertEqual(marked["position"], {"x": 0, "y": 1})
        self.assertTrue(marked["marked"])
        self.assertEqual(marked["version"], 2)
        self.assertTrue(marked["updatedAt"].endswith("+08:00"))
        self.rejected(409, path, body=dict(x=1, y=0, version=1))
        locked = self.request(path, body=dict(locked=True, version=2))
        self.assertEqual(locked["position"], marked["position"])
        self.assertEqual(self.request("stats?locked=true")["total"], 1)
        self.rejected(409, path, body=dict(x=1, y=0, locked=False, version=3))
        self.rejected(409, path, body=dict(x=None, y=None, version=3))
        self.assertEqual(self.request("S1-D7"), locked)
        self.request(path, body=dict(locked=False, version=3))
        moved = self.request(path, body=dict(x=0.42, y=0.65, version=4))
        self.assertEqual(moved["position"], {"x": 0.42, "y": 0.65})
        self.assertEqual(self.request("stats")["marked"], 7)
        cleared = self.request(path, body=dict(x=None, y=None, version=5))
        self.assertEqual(cleared["version"], 6)
        self.assertFalse(cleared["marked"])
        self.assertIsNone(cleared["position"])
        self.assertEqual(self.request("stats")["unmarked"], 2)

    def test_invalid_position_does_not_mutate_ledger(self):
        before = self.request()
        invalid = [
            {}, {"version": 1}, {"x": 0, "y": 0}, {"version": True, "x": 0, "y": 0},
            {"version": 1, "locked": 1}, {"version": 1, "locked": True},
            {"version": 1, "x": 1}, {"version": 1, "y": 0},
            {"version": 1, "x": 0, "y": 1, "latitude": 0},
            {"version": 1, "x": 0, "y": 1, "longitude": 0},
            {"version": 1, "x": 0, "y": 1, "stationId": "S2"},
            {"version": 1, "x": None, "y": None, "locked": True},
        ]
        for value in (-0.001, 1.001, True, None, "0", [], {}, float("nan"), float("inf")):
            invalid += [dict(x=value, y=0, version=1), dict(x=0, y=value, version=1)]
        for body in invalid:
            with self.subTest(body=body):
                self.rejected(400, "S1-D7/position", body=body)
        self.assertEqual(self.request(), before)

    def test_station_and_role_boundaries(self):
        body = dict(version=1, x=0.32, y=0.56, locked=True)
        for role in ("reviewer", "manager"):
            self.request("S1-D7", role=role)
            self.rejected(403, "S1-D7/position", body=body, role=role)
        for role in ("operator", "reviewer"):
            self.rejected(403, "areas", sid="S2", role=role)
        self.rejected(403, "S2-D7/position", sid="S2", body=body, role="manager")
        self.rejected(403, "S2-D7/position", sid="S2", body=body)
        self.rejected(403, role="unknown")
        for path in ("S2-D7", "components/S2-D7-C1", "components?deviceId=S2-D7",
                     "?areaId=S2-A11", "stats?areaId=S2-A1"):
            self.rejected(404, path, role="manager")
        self.rejected(404, "S2-D7/position", body=body)
        self.assertTrue(self.request("S1-D7/position", body=body)["locked"])
        self.assertFalse(self.request("S2-D7", sid="S2", role="manager")["marked"])
        for path in ("", "areas", "types", "models", "models/DEMO-01", "components", "stats"):
            data = self.request(path, sid="S2", role="manager")
            self.assertNotIn("S1-", json.dumps(data))

    def test_bad_filters_and_unknown_resources(self):
        for path in ("?q=", "?q=+", "?q=" + "a" * 101, "?type=SVG&type=SVG",
                     "?unknown=1", "stats?status=other", "types?locked=0",
                     "models?marked=True", "components?type=SVG", "areas?q=test",
                     "S1-D1?type=SVG"):
            with self.subTest(path=path):
                self.rejected(400, path)
        for path in ("S1-D99", "models/DEMO-99", "components/unknown", "S1-D1/position",
                     "S1-D1/other/path"):
            self.rejected(404, path)
        self.rejected(404, "S1-D1", body={"version": 1})
        self.rejected(400, "S1-D1/position?q=test", body=dict(version=1, x=0, y=0))


if __name__ == "__main__":
    unittest.main()
