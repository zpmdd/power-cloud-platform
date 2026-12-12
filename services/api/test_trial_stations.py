"""显式新建的虚构站跨功能回读，不扩大预置站及账号访问。"""
from contextlib import closing
from secrets import token_hex
import sqlite3
import unittest

import test_accounts_http
from identity import create_account


class TrialStations(unittest.TestCase):
    setUp = test_accounts_http.AccountServerTest.setUp
    start = test_accounts_http.AccountServerTest.start
    request = test_accounts_http.AccountServerTest.request
    catalog = "stations/S1/sites/trials"

    def new(self, **fields):
        return dict(dict(name="晴江", capacityMW=1.25, projectMode="shared", requestId=token_hex(16)), **fields)

    def send(self, path, body=None, code=200, role="operator", put=False):
        return self.request(path, method="PUT" if put else ("POST" if body is not None else "GET"),
                            body=body, headers={"X-Demo-Role": role}, status=code)

    def test_create_update_disable_restore(self):
        self.start(local=False)
        body = self.new()
        self.assertEqual(self.send(self.catalog), [])
        first = self.send(self.catalog, body)
        sid = first["stationId"]
        self.assertEqual(first["projectId"], "PROJECT-S1")
        self.assertTrue(first["trial"])
        self.assertEqual(self.send(self.catalog, body), first)
        self.send(self.catalog, dict(body, name="星河"), 409)
        self.send(self.catalog, self.new(), 409)
        base = f"stations/{sid}/"
        for role, expected in (("operator", ["S1", sid]), ("reviewer", ["S1", sid]),
                               ("manager", ["S1", "S2", sid])):
            self.assertEqual([s["id"] for s in self.send("stations", role=role)], expected)
            self.assertEqual(self.send(base + "sites", role=role), first)
        self.send("stations/S2/sites", code=403)
        self.assertEqual(len(self.send(base + "devices")), 8)
        self.assertEqual(self.send(base + "energy")["days"], [])
        self.assertEqual(self.send(base + "equipment/tool-loans")["items"], [])
        self.assertEqual(self.send(base + "assets/stats")["stationName"], first["name"])
        for resource in ("sites", "reports", "generation", "metering", "organization",
                         "standards", "production", "checklists"):
            self.assertEqual(self.send(base + resource)["stationId"], sid, resource)
        data = self.send(f"reports/comparison?station=S1&station={sid}&year=2026&startMonth=11&endMonth=11")
        self.assertEqual([row["stationId"] for row in data["stations"]], ["S1", sid])
        task = self.send(base + "production/tasks", {"planId": sid + "-PP1"})
        self.assertEqual(task["project"], first["project"])
        changed = dict(version=1, ownerAlias="别名（虚构）", description="新说明", status="active")
        updated = self.send(base + "sites", changed, put=True)
        self.assertEqual(updated["version"], 2)
        self.send(self.catalog + "/" + sid, dict(changed, status="inactive"), 409, put=True)
        disabled = self.send(self.catalog + "/" + sid, dict(changed, status="inactive", version=2), put=True)
        self.assertEqual(disabled["status"], "inactive")
        self.assertEqual(self.send(self.catalog), [disabled])
        self.assertEqual(self.send(self.catalog, body), disabled)
        for role in ("operator", "reviewer", "manager"):
            self.assertNotIn(sid, [item["id"] for item in self.send("stations", role=role)])
            self.send(base + "production/tasks", code=403, role=role)
        self.send(f"reports/comparison?station={sid}&year=2026&startMonth=11&endMonth=11", code=403)
        self.send(self.catalog + "/" + sid, dict(changed, version=3), put=True)
        self.assertEqual(self.send(base + "production/tasks"), [task])
        self.assertEqual([row["version"] for row in self.send(base + "sites/history")], [4, 3, 2, 1])
        events = self.send("stations/S1/activity?resource=site", role="manager")["items"]
        self.assertEqual([r["version"] for r in events], [4, 3, 1])
        self.assertTrue(all(r["subjectId"] == sid for r in events))

    def test_explicit_creation_scope_and_rollback(self):
        self.start(local=False)
        for role in ("manager", "reviewer"):
            self.send(self.catalog, self.new(), 403, role)
        for key, value in (("name", " "), ("projectMode", ""), ("capacityMW", False),
                           ("capacityMW", 0.00001), ("requestId", "short"), ("stationId", "S2")):
            self.send(self.catalog, self.new(**{key: value}), 400)
        self.send("stations/S2/sites/trials", code=403, role="manager")
        with closing(sqlite3.connect(self.demo)) as db, db:
            db.execute("CREATE TRIGGER stop_trial BEFORE INSERT ON activity_records "
                       "BEGIN SELECT RAISE(ABORT,'rollback'); END")
        self.send(self.catalog, self.new(), 503)
        self.assertEqual(self.send(self.catalog), [])
        with closing(sqlite3.connect(self.demo)) as db, db:
            db.execute("DROP TRIGGER stop_trial")
            self.assertEqual(db.execute("SELECT count(*) FROM assets_positions").fetchone()[0], 16)
        second = self.send(self.catalog, self.new(projectMode="own"))
        self.assertNotEqual(second["projectId"], "PROJECT-S1")
        self.assertEqual(self.send("stations/" + second["stationId"] + "/checklists")["project"], second["project"])

    def test_existing_account_has_no_trial_creation_or_list(self):
        self.start()
        details = dict(username=token_hex(12), password=token_hex(22))
        create_account(self.accounts, **details, role="operator", stations=["S1"])
        token = self.request("login", method="POST", body=details)["token"]
        self.request(self.catalog, token, status=403)
        self.request(self.catalog, token, method="POST", body=self.new(), status=403)
        self.assertEqual([s["id"] for s in self.request("stations", token)], ["S1"])
