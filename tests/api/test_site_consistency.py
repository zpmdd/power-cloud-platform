"""用独立本机服务核对虚构站点档案、区域读数、设备台账和发电报表。"""
import json
import secrets
import sqlite3
import sys
import unittest
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from datetime import datetime, timedelta
from http.client import HTTPConnection
from pathlib import Path
from threading import Barrier

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "services" / "api"))
import domain
from identity import create_account, test_business


PROFILE = "/stations/S1/sites"
MONTH = "2026-11"
EMPTY = "2026-09"
ENERGY = "energy?month=" + MONTH
ANNUAL = "reports/annual?year=2026"
RESOURCES = ("sites", "sites/history", "devices", "assets/stats", ENERGY,
             "energy?month=" + EMPTY, ANNUAL)


def history_entry(profile):
    return {key: profile[key] for key in (
        "stationId", "version", "ownerAlias", "description", "status", "role", "at")}


class SiteConsistencyTest(unittest.TestCase):
    # 每次启动独立进程、随机回环端口，重启时只复用本用例的临时库。
    setUp = test_business.BusinessTest.setUp
    service = test_business.BusinessTest.service

    def exchange(self, role, method, path, body=None):
        headers = dict(self.headers[role]) if role else {}
        if body is not None:
            headers["Content-Type"] = "application/json"
            body = json.dumps(body, ensure_ascii=False).encode()
        with closing(HTTPConnection("127.0.0.1", self.port, timeout=5)) as client:
            client.request(method, "/api" + path, body, headers)
            response = client.getresponse()
            data = json.loads(response.read())
        if response.status >= 400:
            self.assertTrue(isinstance(data.get("error"), str) and data["error"].strip(), path)
        return response.status, data

    def request(self, role, path, body=None, status=200, *, method=None):
        method = method or ("POST" if body is not None else "GET")
        code, data = self.exchange(role, method, path, body)
        self.assertEqual(code, status, (method, path))
        return data

    def observer(self, demo):
        if demo:
            return "manager"
        login = self.request(None, "/login", self.reader)
        self.assertEqual(login["role"], "manager")
        self.headers["observer"] = {"Authorization": "Bearer " + login["token"]}
        return "observer"

    def area_devices(self, node):
        ids = list(node["deviceIds"])
        for child in node["children"]:
            self.assertEqual(child["parentId"], node["id"])
            ids.extend(self.area_devices(child))
        self.assertEqual(node["deviceCount"], len(ids))
        return ids

    def check_devices(self, observer, site, row):
        sid = site["id"]
        prefix = f"/stations/{sid}/"
        profile, devices, stats = row["sites"], row["devices"], row["assets/stats"]
        self.assertEqual((profile["stationId"], profile["name"], profile["capacityMW"]),
                         (sid, site["name"], site["capacityMW"]))
        self.assertEqual((stats["stationId"], stats["stationName"], stats["capacityMW"],
                          stats["energyType"], stats["total"]),
                         (sid, site["name"], site["capacityMW"], profile["energyType"], len(devices)))
        self.assertTrue(profile["owner"].strip())
        self.assertEqual(stats["owner"], profile["owner"], sid)
        self.assertEqual(profile["deviceCount"], len(devices))
        self.assertTrue(devices)
        counts = Counter(d["status"] for d in devices)
        self.assertEqual(stats["byStatus"], dict(normal=counts["normal"], warning=counts["warning"]))
        self.assertGreater(counts["warning"], 0)
        self.assertEqual(len(devices), counts["normal"] + counts["warning"])
        tree = self.request(observer, prefix + "assets/areas")
        self.assertEqual((tree["id"], tree["name"], tree["parentId"]), (sid, site["name"], None))
        indexed = {d["id"]: d for d in devices}
        self.assertEqual(len(indexed), len(devices))
        self.assertCountEqual(self.area_devices(tree), indexed.keys())
        assets = self.request(observer, prefix + "assets")
        self.assertCountEqual([a["id"] for a in assets], indexed.keys())
        for asset in assets:
            device = indexed[asset["id"]]
            self.assertEqual(device["stationId"], sid)
            self.assertTrue(device["id"].startswith(sid + "-"))
            for key in ("stationId", "name", "type", "model", "status", "attachmentId"):
                self.assertEqual(asset[key], device[key])
        warning = next(d for d in devices if d["status"] == "warning")
        self.assertEqual(self.request(observer, prefix + "devices/" + warning["id"]), warning)

    def check_energy(self, observer, sid, row):
        annual = row[ANNUAL]
        self.assertEqual((annual["stationId"], annual["year"]), (sid, "2026"))
        self.assertEqual([m["month"] for m in annual["months"]],
                         [f"2026-{m:02d}" for m in range(1, 13)])
        for key in ("planKwh", "actualKwh", "dayCount"):
            self.assertEqual(annual["total"][key], sum(m[key] for m in annual["months"]))
        for month in (MONTH, EMPTY):
            energy = row["energy?month=" + month]
            self.assertEqual((energy["stationId"], energy["month"]), (sid, month))
            days = energy["days"]
            dates = [f"{month}-{day:02d}" for day in range(1, 31)] if month == MONTH else []
            self.assertEqual([d["date"] for d in days], dates)
            self.assertTrue(all(d["version"] > 0 and d["kwh"] >= 0 for d in days))
            self.assertEqual(energy["actualKwh"], sum(d["kwh"] for d in days))
            report = self.request(observer, f"/stations/{sid}/reports?month={month}")
            self.assertEqual(report["stationId"], sid)
            self.assertEqual((report["dayCount"], report["hasData"], report["hasPlan"]),
                             (len(days), bool(days), month == MONTH))
            self.assertIs(energy["hasPlan"], report["hasPlan"])
            for key in ("month", "planKwh", "actualKwh"):
                self.assertEqual(report[key], energy[key])
            annual_row = annual["months"][int(month[-2:]) - 1]
            for key in ("month", "planKwh", "actualKwh", "hasData", "hasPlan", "dayCount"):
                self.assertEqual(annual_row[key], report[key])
            if month == EMPTY:
                self.assertEqual(energy["planKwh"], 0)
                self.assertIsNone(report["completionRate"])
                self.assertIsNone(report["deviationKwh"])

    def region(self, observer):
        sites = self.request(observer, "/stations")
        self.assertCountEqual([site["id"] for site in sites], ["S1", "S2"])
        rows = {}
        for site in sites:
            sid = site["id"]
            row = {key: self.request(observer, f"/stations/{sid}/{key}") for key in RESOURCES}
            self.check_devices(observer, site, row)
            self.check_energy(observer, sid, row)
            self.assertEqual(row["sites/history"][0], history_entry(row["sites"]))
            rows[sid] = row
        # 两站均应计入虚构区域汇总，包含档案标为停用的站点。
        self.assertEqual({s["id"]: s["capacityMW"] for s in sites}, {"S1": 48, "S2": 36})
        self.assertNotEqual(rows["S1"]["sites"]["owner"], rows["S2"]["sites"]["owner"])
        self.assertEqual(sum(len(r["devices"]) for r in rows.values()), 16)
        self.assertEqual(sum(d["status"] == "warning" for r in rows.values() for d in r["devices"]), 2)
        self.assertEqual(sum(r[ENERGY]["planKwh"] for r in rows.values()), 9828000)
        return rows

    def check_scope(self, observer, rows, edit):
        sites = {s["id"]: s for s in self.request(observer, "/stations")}
        restricted = {"operator": "S1", "reviewer": "S1"}
        if observer != "manager":
            restricted["manager"] = "S2"
            self.request(None, PROFILE, status=401)
        for role, sid in restricted.items():
            other = "S2" if sid == "S1" else "S1"
            self.assertEqual(self.request(role, "/stations"), [sites[sid]])
            for key in RESOURCES:
                self.assertEqual(self.request(role, f"/stations/{sid}/{key}"), rows[sid][key])
                self.request(role, f"/stations/{other}/{key}", status=403)
            self.request(role, f"/stations/{other}/sites", edit, 403, method="PUT")
            if role != "operator":
                self.request(role, f"/stations/{sid}/sites", edit, 403, method="PUT")
        for sid, other in (("S1", "S2"), ("S2", "S1")):
            foreign = rows[other]["devices"][0]["id"]
            self.request(observer, f"/stations/{sid}/devices/{foreign}", status=404)
            self.request(observer, f"/stations/{sid}/sites", edit, 403, method="PUT")
        self.request(observer, "/stations/S1/energy?month=2026-13", status=400)
        self.request("operator", PROFILE, edit, 405)
        for invalid in (dict(status="unknown"), dict(stationId="S2"), dict(capacityMW=0)):
            self.request("operator", PROFILE, dict(edit, **invalid), 400, method="PUT")

    def race(self, version):
        barrier = Barrier(2, timeout=5)

        def submit(label):
            body = dict(version=version, ownerAlias="虚构别名" + label,
                        description="虚构并发修订" + label, status="active")
            barrier.wait()
            code, result = self.exchange("operator", "PUT", PROFILE, body)
            return code, body, result

        with ThreadPoolExecutor(max_workers=2) as workers:
            results = list(workers.map(submit, ("甲", "乙")))
        self.assertCountEqual([code for code, _, _ in results], [200, 409])
        return next((edit, saved) for code, edit, saved in results if code == 200)

    def check_save(self, observer, rows, edit, saved):
        previous = rows["S1"]["sites"]
        expected = dict(previous, **edit)
        expected.update(role="operator", version=previous["version"] + 1, at=saved["at"])
        self.assertEqual(saved, expected)
        self.assertNotEqual(saved["owner"], saved["ownerAlias"])
        self.assertEqual(datetime.fromisoformat(saved["at"]).utcoffset(), timedelta(hours=8))
        history = [history_entry(saved)] + rows["S1"]["sites/history"]
        for role in ("operator", "reviewer", observer):
            self.assertEqual(self.request(role, PROFILE), saved)
            self.assertEqual(self.request(role, PROFILE + "/history"), history)
        # 仅档案变更。旧版本、另一站及两站设备、计划、实绩、授权均应保留。
        rows["S1"].update({"sites": saved, "sites/history": history})
        self.assertEqual(self.region(observer), rows)

    def check_daily_change(self, observer, rows):
        # 通过原日报接口修订实报为零，验证区域汇总恰好扣除当天原值。
        before = rows["S1"][ENERGY]
        first = before["days"][0]
        self.assertGreater(first["kwh"], 0)
        path = "/stations/S1/energy/" + first["date"]
        edit = dict(version=first["version"], kwh=0, reason="虚构读数复核")
        saved = self.request("operator", path, edit, method="PUT")
        self.assertEqual(saved["days"][0], dict(first, kwh=0, version=first["version"] + 1))
        self.assertEqual(saved["days"][1:], before["days"][1:])
        self.assertEqual(saved["planKwh"], before["planKwh"])
        updated = self.region(observer)
        self.assertEqual(updated["S1"][ENERGY], saved)
        self.assertEqual(updated["S2"], rows["S2"])
        for key in set(RESOURCES) - {ENERGY, ANNUAL}:
            self.assertEqual(updated["S1"][key], rows["S1"][key])
        total = sum(r[ENERGY]["actualKwh"] for r in rows.values())
        self.assertEqual(sum(r[ENERGY]["actualKwh"] for r in updated.values()), total - first["kwh"])
        self.assertEqual(updated["S1"][ANNUAL]["total"]["actualKwh"],
                         rows["S1"][ANNUAL]["total"]["actualKwh"] - first["kwh"])
        return updated

    def check_zero_months(self, observer, rows):
        # 同一站两个零值月份由不同业务产生，另一站两个月都为空。
        self.request("operator", "/stations/S1/generation/days/2026-09-01",
                     dict(kwh=0, reason="虚构实报为零"))
        self.request("operator", "/stations/S1/generation/plans/2026-08",
                     dict(version=0, kwh=0, reason="虚构零计划"), method="PUT")
        for sid in ("S1", "S2"):
            base = f"/stations/{sid}/"
            for month in ("2026-08", "2026-09"):
                planned = sid == "S1" and month == "2026-08"
                reported = sid == "S1" and month == "2026-09"
                energy = self.request(observer, base + "energy?month=" + month)
                report = self.request(observer, base + "reports?month=" + month)
                state = self.request(observer, base + "generation?month=" + month)
                for response in (energy, report, state):
                    self.assertEqual((response["stationId"], response["month"]), (sid, month))
                self.assertEqual((energy["planKwh"], energy["actualKwh"]), (0, 0))
                self.assertIs(energy["hasPlan"], planned)
                zero = dict(date="2026-09-01", kwh=0, version=1)
                self.assertEqual(energy["days"], [zero] if reported else [])
                self.assertIs(report["hasPlan"], planned)
                self.assertIs(report["hasData"], reported)
                self.assertIsNone(report["completionRate"])
                self.assertEqual(state["planKwh"], 0 if planned else None)
                self.assertEqual(state["planVersion"], int(planned))
            self.assertEqual(self.request(observer, base + "sites"), rows[sid]["sites"])
            self.assertEqual(self.request(observer, base + ENERGY), rows[sid][ENERGY])

    def exercise(self, demo):
        with self.service(demo=demo):
            observer = self.observer(demo)
            rows = self.region(observer)
            self.assertEqual({sid: r[ENERGY]["actualKwh"] for sid, r in rows.items()},
                             {"S1": 5459280, "S2": 4094460})
            for sid, status in (("S1", "active"), ("S2", "inactive")):
                profile = rows[sid]["sites"]
                self.assertEqual((profile["version"], profile["role"], profile["status"]),
                                 (1, "seed", status))
                self.assertEqual(rows[sid]["sites/history"], [history_entry(profile)])
            edit = dict(version=1, ownerAlias="虚构业主别名", description="虚构档案修订",
                        status="inactive")
            self.check_scope(observer, rows, edit)
            saved = self.request("operator", PROFILE, edit, method="PUT")
            self.request("operator", PROFILE, dict(edit, status="active"), 409, method="PUT")
            self.check_save(observer, rows, edit, saved)
            self.check_scope(observer, rows, dict(edit, version=saved["version"], status="active"))
            winner, latest = self.race(saved["version"])
            self.check_save(observer, rows, winner, latest)
            updated = self.check_daily_change(observer, rows)
        with self.service(demo=demo):
            observer = self.observer(demo)
            self.assertEqual(self.region(observer), updated)
            self.assertEqual(self.request("reviewer", PROFILE + "/history"), updated["S1"]["sites/history"])
            self.check_zero_months(observer, updated)

    def test_demo_roles(self):
        self.exercise(demo=True)

    def test_local_accounts(self):
        self.reader = dict(username=secrets.token_hex(12), password=secrets.token_urlsafe(32))
        create_account(self.accounts, **self.reader, role="manager", stations=["S1", "S2"])
        self.exercise(demo=False)

    def test_preexisting_daily_records(self):
        # 先用原业务表构造尚无档案的虚构旧库，检查首次启动是否保留旧读数和版本。
        with closing(sqlite3.connect(self.demo)) as db, db:
            db.row_factory = sqlite3.Row
            domain.initialize(db)
            domain.revise(db, "S1", "2026-11-01", "operator",
                          dict(version=1, kwh=1234, reason="虚构历史修订"))
        with self.service(demo=True):
            rows = self.region("manager")
            self.assertEqual(rows["S1"][ENERGY]["days"][0],
                             dict(date="2026-11-01", kwh=1234, version=2))
            history = self.request("reviewer", "/stations/S1/energy/2026-11-01/history")
            self.assertEqual([(h["version"], h["kwh"]) for h in history], [(2, 1234)])
            self.assertEqual(self.request("manager", "/stations/S2/energy/2026-11-01/history"), [])


if __name__ == "__main__":
    unittest.main()
