"""站点档案使用虚构数据、临时库和系统分配的本机端口。"""
import json
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from datetime import date
from http.client import HTTPConnection
from unittest.mock import patch
from urllib.parse import urlsplit

import database
import testkit
import domain
import server
from modules import sites


EDIT = dict(version=1, ownerAlias="样例别名甲", description="虚构业务简介", status="inactive")


class SiteTests(unittest.TestCase):
    def setUp(self):
        self.db = testkit.module_db(self)
        domain.initialize(self.db)
        sites.initialize(self.db)

    def call(self, method="GET", sid="S1", role="operator", body=None, tail=(), query=None):
        return sites.handle(self.db, method, sid, list(tail), query or {}, role, body or {})

    def history(self, **kwargs):
        return self.call(tail=["history"], **kwargs)

    def reject(self, status, *args, **kwargs):
        with self.assertRaises(domain.Problem) as exc:
            self.call(*args, **kwargs)
        self.assertEqual(exc.exception.status, status)
        self.assertTrue(str(exc.exception))

    def test_profile_parameter_versions(self):
        current = self.call()
        body = {key: current[key] for key in ("version", "description", "ownerAlias", "status")}
        values = dict(address="虚构试验场甲区", actualMW=48.125, pvModuleCount=68000)
        updated = self.call("PUT", body={**body, **values})
        self.assertEqual({key: updated[key] for key in values}, values)
        self.call("PUT", body=dict(body, version=updated["version"], description="虚构说明修订"))
        latest, saved, original = self.history()
        for entry in (latest, saved, self.call()):
            self.assertEqual({key: entry[key] for key in values}, values)
        self.assertTrue(all(original[key] is None for key in values))

    def test_authoritative_station_and_device_data(self):
        for site in domain.STATIONS:
            sid = site["id"]
            current = self.call(sid=sid, role="manager")
            self.assertEqual((current["stationId"], current["name"], current["capacityMW"]),
                             (sid, site["name"], site["capacityMW"]))
            self.assertEqual(current["deviceCount"], len(list(domain.devices(sid))))
            self.assertEqual(current["productionDepartment"], sites.production_department(sid))
            self.assertEqual(current["energyType"], "光伏")
            self.assertTrue(current["project"] and current["owner"])
            dates = [date.fromisoformat(current[field]) for field in
                     ("constructionDate", "gridDate", "operationDate")]
            self.assertEqual(dates, sorted(dates))
        with patch.object(sites, "STATIONS", [dict(id="S1", name="变更样例（虚构）", capacityMW=56)]), \
                patch.object(sites, "devices", return_value=iter(())):
            profile = self.call()
            self.assertEqual((profile["name"], profile["capacityMW"], profile["deviceCount"]),
                             ("变更样例（虚构）", 56, 0))

    def test_station_project_is_read_only_and_scoped(self):
        for sid in ("S1", "S2"):
            profile = self.call(sid=sid, role="manager")
            self.assertIsInstance(sites.station_project(sid), str)
            self.assertEqual(sites.station_project(sid), profile["project"])
        self.assertNotEqual(sites.station_project("S1"), sites.station_project("S2"))
        with self.assertRaises(domain.Problem) as exc:
            sites.station_project("unknown")
        self.assertEqual(exc.exception.status, 404)
        self.assertEqual(str(exc.exception), "本站暂无演示档案")
        previous = sites.station_project("S1")
        self.call("PUT", body=EDIT)
        self.assertEqual(sites.station_project("S1"), previous)

    def test_read_only_voltage_and_service_mode(self):
        for sid, level, mode in (("S1", "110 kV", "驻站运维"), ("S2", "35 kV", "巡回运维")):
            with self.subTest(station=sid):
                profile = self.call(sid=sid, role="manager")
                self.assertEqual((profile["voltageLevel"], profile["serviceMode"]), (level, mode))
                self.assertEqual(sites.station_attributes(sid),
                                 {key: profile[key] for key in ("owner", "energyType")})
        original = self.call()
        history = self.history()
        for field in ("voltageLevel", "serviceMode"):
            self.reject(400, "PUT", body=dict(EDIT, **{field: original[field]}))
            self.reject(400, query={field: [original[field]]})
        self.assertEqual(self.call(), original)
        self.assertEqual(self.history(), history)
        saved = self.call("PUT", body=EDIT)
        sites.initialize(self.db)
        for field in ("voltageLevel", "serviceMode"):
            self.assertEqual(saved[field], original[field])
            self.assertTrue(all(field not in entry for entry in self.history()))
        self.assertEqual(self.call(role="reviewer"), saved)
        self.assertEqual(self.history()[1:], history)

    def test_isolation_roles_and_disabled_profile(self):
        other = self.call(sid="S2", role="manager")
        self.assertEqual(other["status"], "inactive")
        for role in ("operator", "reviewer"):
            self.reject(403, sid="S2", role=role)
            self.reject(403, sid="S2", role=role, tail=["history"])
            self.reject(403, "PUT", "S2", role, EDIT)
        for role in ("manager", "reviewer"):
            self.reject(403, "PUT", role=role, body=EDIT)
        self.reject(403, role="unknown")
        updated = self.call("PUT", body=EDIT)
        self.assertEqual(updated["status"], "inactive")
        for role in ("operator", "reviewer", "manager"):
            self.assertEqual(self.call(role=role), updated)
        self.assertEqual(other, self.call(sid="S2", role="manager"))
        self.assertEqual([row["stationId"] for row in self.history(sid="S2", role="manager")], ["S2"])

    def test_immutable_history_conflict_and_reinitialize(self):
        original = self.history()
        self.assertEqual(len(original), 1)
        first = self.call("PUT", body=dict(EDIT, ownerAlias=" 样例别名甲 ", description=" 示例\r\n简介 "))
        self.assertEqual((first["ownerAlias"], first["description"]), ("样例别名甲", "示例\n简介"))
        self.reject(409, "PUT", body=EDIT)
        second = self.call("PUT", body=dict(EDIT, version=2, status="active"))
        sites.initialize(self.db)
        sites.initialize(self.db)
        self.assertEqual(self.call(), second)
        rows = self.history(role="reviewer")
        self.assertEqual([row["version"] for row in rows], [3, 2, 1])
        self.assertEqual(rows[2:], original)
        for record, after in zip(rows, (second, first)):
            self.assertEqual(record, {key: after[key] for key in record})
            self.assertEqual(record["role"], "operator")
            self.assertTrue(record["at"].endswith("+08:00"))

    def test_strict_write_contract_and_unsupported_creation(self):
        original = self.call()
        for change in (dict(version=True), dict(version="1"), dict(ownerAlias=None), dict(ownerAlias="   "),
                       dict(ownerAlias="多\n行"), dict(ownerAlias="甲" * 41), dict(description=" "),
                       dict(description="甲" * 501), dict(description=[]), dict(description="甲\x00乙"),
                       dict(status="停用"), dict(status=[]), dict(stationId="S2"), dict(name="虚构新站"),
                       dict(capacityMW=0), dict(deviceCount=0), dict(project="虚构项目"), dict(owner="样例")):
            with self.subTest(fields=list(change)):
                self.reject(400, "PUT", body=dict(EDIT, **change))
        self.reject(400, "PUT", body={"version": 1})
        self.reject(400, "PUT", body={key: original[key] for key in EDIT})
        self.reject(400, query={"stationId": ["S2"]})
        self.reject(405, "POST", body=EDIT)
        self.reject(404, "PUT", tail=["history"], body=EDIT)
        self.reject(404, tail=["S2"])
        self.assertEqual(self.call(), original)
        self.assertEqual(len(self.history()), 1)

    def test_transaction_and_empty_history(self):
        self.db.commit()
        self.db.begin_write()
        sites.initialize(self.db)
        self.call("PUT", body=EDIT)
        self.db.rollback()
        self.assertEqual(self.call()["version"], 1)
        self.db.execute("DELETE FROM sites_versions WHERE station='S1'")
        self.assertEqual(self.history(), [])
        self.reject(404)
        self.reject(404, "PUT", body=EDIT)

    def test_account_scope_intersection(self):
        with patch.dict(server.REGISTRY, sites=sites):
            def request(path, allowed):
                return server.route(self.db, "GET", urlsplit("/api/stations" + path), "manager", {}, allowed)

            self.assertEqual(request("", []), [])
            self.assertEqual([s["id"] for s in request("", ["S2"])], ["S2"])
            self.assertEqual(request("/S2/sites", ["S2"])["stationId"], "S2")
            self.assertEqual(request("/S2/sites/history", ["S2"])[0]["stationId"], "S2")
            for path in ("/S1/sites", "/S1/sites/history"):
                with self.assertRaises(domain.Problem) as exc:
                    request(path, ["S2"])
                self.assertEqual(exc.exception.status, 403)


class SiteHTTPTests(unittest.TestCase):
    def test_upgrade_parallel_put_and_restart(self):
        # 使用与实际启动相同的依赖和事务，包含站点变更所需的操作记录表。
        storage = testkit.fresh(self)
        with database.session(storage, "demo", prepare=True) as db:
            domain.initialize(db)
            month = domain.revise(db, "S1", "2026-11-01", "operator",
                                  dict(version=1, kwh=0, reason="虚构日报修订"))
            task = domain.change_task(db, "S1", None, "operator", dict(planId="S1-P1"))

        with server.create_server(storage) as api:
            thread = threading.Thread(target=api.serve_forever, args=(0.02,), daemon=True)
            thread.start()
            try:
                gate = threading.Barrier(2, timeout=5)

                def save(alias):
                    with closing(HTTPConnection(*api.server_address, timeout=5)) as client:
                        gate.wait()
                        client.request("PUT", "/api/stations/S1/sites", json.dumps(dict(EDIT, ownerAlias=alias)),
                                       {"Content-Type": "application/json", "X-Demo-Role": "operator"})
                        response = client.getresponse()
                        return response.status, json.loads(response.read())

                with ThreadPoolExecutor(2) as pool:
                    results = sorted(pool.map(save, ["样例别名甲", "样例别名乙"]))
                self.assertEqual([status for status, _ in results], [200, 409])
                self.assertIn("error", results[1][1])
            finally:
                api.shutdown()
                thread.join()

        with server.create_server(storage), database.session(storage, "demo", prepare=True) as db:

            def get(key):
                url = urlsplit("/api/stations" + key)
                return server.route(db, "GET", url, "manager", {})

            self.assertEqual(get(""), domain.STATIONS)
            self.assertEqual(get("/S1/sites"), results[0][1])
            self.assertEqual([r["version"] for r in get("/S1/sites/history")], [2, 1])
            self.assertEqual(get("/S2/sites")["version"], 1)
            events = get("/S1/activity?resource=site")["items"]
            self.assertEqual([(e["subjectId"], e["version"], e["role"]) for e in events],
                             [("S1", 2, "operator")])
            self.assertEqual(get("/S2/activity")["items"], [])
            self.assertEqual(get("/S1/devices"), list(domain.devices("S1")))
            self.assertEqual(get("/S1/energy?month=2026-11"), month)
            self.assertEqual(get("/S1/energy/2026-11-01/history")[0]["kwh"], 0)
            self.assertEqual(get("/S1/tasks"), [domain.task_receipt(task)])
            raw, = db.execute("SELECT data FROM tasks WHERE station='S1'").fetchall()
            self.assertEqual(json.loads(raw[0]), task)
