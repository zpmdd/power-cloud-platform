"""用独立临时库验证本机演示 API。站点、操作角色、巡检结果均为虚构样例。"""

import calendar
import csv
import io
import json
import socket
import subprocess
import sys
import tempfile
import time
import unittest
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from datetime import datetime, timedelta
from http.client import HTTPConnection
from pathlib import Path
from threading import Barrier

ROOT = Path(__file__).resolve().parents[2]
HOST = "127.0.0.1"
MONTH = "2026-11"
ENERGY = "/S1/energy"
TASKS = "/S1/tasks"


class ApiTest(unittest.TestCase):
    def setUp(self):
        self.statuses = []
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.db = Path(work.name) / "demo.sqlite"
        self.start_server()

    def start_server(self):
        with socket.socket() as sock:
            sock.bind((HOST, 0))
            self.port = sock.getsockname()[1]
        log = tempfile.TemporaryFile()
        self.addCleanup(log.close)
        self.server = subprocess.Popen(
            [sys.executable, "-B", "services/api/server.py", "--port", str(self.port),
             "--db", str(self.db)],
            cwd=ROOT, stdout=log, stderr=log,
        )
        self.addCleanup(self.stop_server, self.server)
        deadline = time.monotonic() + 10
        while self.server.poll() is None and time.monotonic() < deadline:
            try:
                with socket.create_connection((HOST, self.port), timeout=1):
                    return
            except OSError:
                time.sleep(0.05)
        log.seek(0)
        self.fail("服务启动失败\n" + log.read().decode(errors="replace"))

    @staticmethod
    def stop_server(process):
        if process.poll() is None:
            process.terminate()
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()

    def request(self, method, path, body=None, *, role="operator", status=200,
                mime="application/json"):
        headers = {} if role is None else {"X-Demo-Role": role}
        if body is not None:
            headers["Content-Type"] = "application/json"
            if not isinstance(body, bytes):
                body = json.dumps(body, ensure_ascii=False).encode()
        with closing(HTTPConnection(HOST, self.port, timeout=5)) as client:
            client.request(method, "/api/stations" + path, body, headers)
            response = client.getresponse()
            data = response.read().decode("utf-8-sig")
        self.statuses.append(response.status)
        context = f"{role} {method} {path} -> {response.status} {data[:180]}"
        self.assertIn(response.status, (status,) if isinstance(status, int) else status, context)
        self.assertEqual(response.headers.get_content_type(), mime, context)
        if mime != "application/json":
            self.assertEqual(response.headers.get_content_disposition(), "attachment", context)
            return data
        result = json.loads(data)
        if response.status >= 400:
            self.assertIsInstance(result["error"], str, context)
            self.assertTrue(result["error"].strip(), context)
        elif isinstance(result, dict):
            self.assertNotIn("error", result, context)
        return result

    def get(self, path, **options):
        return self.request("GET", path, **options)

    def evidence(self, **facts):
        record = {"test": self.id().split(".")[-1], "http": Counter(self.statuses), **facts}
        print(json.dumps(record, ensure_ascii=False, sort_keys=True), flush=True)

    def check_time(self, timestamp):
        self.assertEqual(datetime.fromisoformat(timestamp).utcoffset(), timedelta(hours=8))

    def check_export(self, report, role):
        sid, month = report["stationId"], report["month"]
        data = self.get(f"/{sid}/export?month={month}", role=role, mime="text/csv")
        rows = csv.reader(io.StringIO(data))
        self.assertEqual(len(next(rows)), 4)
        expected = [[sid, d["date"], str(d["kwh"]), str(d["version"])] for d in report["days"]]
        self.assertCountEqual(list(rows), expected)

    def test_devices_and_station_scope(self):
        sites = self.get("", role="manager")
        self.assertCountEqual([s["id"] for s in sites], ["S1", "S2"])
        for site in sites:
            self.assertTrue(site["name"])
            self.assertGreater(site["capacityMW"], 0)
        local = [s for s in sites if s["id"] == "S1"]
        for role in (None, "operator", "reviewer"):
            self.assertEqual(self.get("", role=role), local)
        self.get("", role="unknown", status=403)

        for sid in ("S1", "S2"):
            base = f"/{sid}/devices"
            devices = self.get(base, role="manager")
            self.assertTrue(devices)
            self.assertEqual(len({d["id"] for d in devices}), len(devices))
            for dev in devices:
                self.assertIn(dev["status"], ("normal", "warning"))
                for key in ("id", "name", "type"):
                    self.assertTrue(dev[key])
            selected = devices[0]
            detail = base + "/" + selected["id"]
            device = self.get(detail, role="manager")
            for key in ("id", "name", "type", "status"):
                self.assertEqual(device[key], selected[key])
            self.assertEqual(device["stationId"], sid)
            attachment = f"/{sid}/attachments/" + device["attachmentId"]
            content = self.get(attachment, role="manager", mime="text/plain")
            for value in (sid, device["name"], device["model"]):
                self.assertTrue(value)
                self.assertIn(value, content)
            if sid == "S1":
                for role in ("operator", "reviewer"):
                    self.assertEqual(self.get(base, role=role), devices)
                    self.assertEqual(self.get(detail, role=role), device)
                    self.assertEqual(self.get(attachment, role=role, mime="text/plain"), content)
            else:
                for path in (base, detail, attachment, "/S2/plans", "/S2/tasks", "/S2/energy",
                             "/S2/energy/2026-11-01/history", "/S2/export?month=2026-11"):
                    for role in ("operator", "reviewer"):
                        self.get(path, role=role, status=403)
                # 即便角色能读两站，S2 的对象也不能从 S1 读取。
                for path in (detail, attachment):
                    for role in ("operator", "manager"):
                        self.get(path.replace("/S2/", "/S1/"), role=role, status=404)
        self.evidence(manager=[s["id"] for s in sites], operator=[s["id"] for s in local])

    def test_monthly_totals_and_csv(self):
        totals = {}
        for sid, role in (("S1", "operator"), ("S2", "manager")):
            for month in ("2026-10", MONTH, "2026-12"):
                path = f"/{sid}/energy"
                report = self.get(f"{path}?month={month}", role=role)
                self.assertEqual((report["stationId"], report["month"]), (sid, month))
                if month == MONTH:
                    self.assertEqual(self.get(path, role=role), report)
                days = report["days"]
                count = calendar.monthrange(*map(int, month.split("-")))[1]
                self.assertCountEqual([d["date"] for d in days],
                                      [f"{month}-{n:02d}" for n in range(1, count + 1)])
                for day in days:
                    self.assertIs(type(day["version"]), int)
                    self.assertIs(type(day["kwh"]), int)
                    self.assertGreaterEqual(day["kwh"], 0)
                self.assertIs(report["hasPlan"], True)
                self.assertIs(type(report["planKwh"]), int)
                self.assertIs(type(report["actualKwh"]), int)
                self.assertGreater(report["planKwh"], 0)
                self.assertEqual(report["actualKwh"], sum(d["kwh"] for d in days))
                self.check_export(report, role)
                totals[f"{sid}/{month}"] = report["actualKwh"]
        empty = self.get(ENERGY + "?month=2027-01")
        self.assertEqual((empty["days"], empty["planKwh"], empty["actualKwh"]), ([], 0, 0))
        self.assertIs(empty["hasPlan"], False)
        self.check_export(empty, "operator")
        self.evidence(actualKwh=totals, emptyMonth=empty["month"])

    def test_revision_history_and_restart(self):
        report = self.get(ENERGY)
        previous_month = self.get(ENERGY + "?month=2026-10")
        other_site = self.get("/S2/energy", role="manager")
        original = report["actualKwh"]
        day = report["days"][0]
        path = ENERGY + "/" + day["date"]
        history_path = path + "/history"
        self.assertEqual(self.get(history_path), [])
        expected = []
        for delta, reason in ((23, "虚构抄表修订"), (-4, "虚构复核调整")):
            old = day["kwh"]
            change = {"version": day["version"], "kwh": old + delta, "reason": reason}
            reply = self.request("PUT", path, change)
            day["kwh"] += delta
            day["version"] += 1
            report["actualKwh"] += delta
            self.assertEqual(reply, report)
            self.request("PUT", path, {**change, "kwh": 0}, status=409)
            self.assertEqual(self.get(ENERGY, role="reviewer"), report)
            expected.append((old, old + delta, day["version"], reason, "operator"))
            history = self.get(history_path, role="manager")
            self.assertEqual([(r["beforeKwh"], r["kwh"], r["version"], r["reason"], r["role"])
                              for r in history], expected)
            for item in history:
                self.check_time(item["at"])
        self.stop_server(self.server)
        self.start_server()
        self.assertEqual(self.get(ENERGY), report)
        self.assertEqual(self.get(history_path), history)
        self.assertEqual(self.get(ENERGY + "?month=2026-10"), previous_month)
        self.assertEqual(self.get("/S2/energy", role="manager"), other_site)
        self.assertEqual(self.get(f"/S2/energy/{day['date']}/history", role="manager"), [])
        self.check_export(report, "operator")
        self.evidence(date=day["date"], beforeKwh=original, actualKwh=report["actualKwh"],
                      planKwh=report["planKwh"], revisions=history, restarted=True)

    def test_competing_revisions(self):
        report = self.get(ENERGY)
        day = report["days"][0]
        path = ENERGY + "/" + day["date"]
        barrier = Barrier(2, timeout=5)

        def submit(delta):
            change = {"kwh": day["kwh"] + delta, "version": day["version"],
                      "reason": f"虚构并发修订 {delta}"}
            barrier.wait()
            result = self.request("PUT", path, change, status=(200, 409))
            return change, result

        with ThreadPoolExecutor(max_workers=2) as pool:
            replies = list(pool.map(submit, (1, 2)))
        statuses = sorted(self.statuses[-2:])
        self.assertEqual(statuses, [200, 409])
        winners = [(change, reply) for change, reply in replies if "error" not in reply]
        self.assertEqual(len(winners), 1, replies)
        change, winner = winners[0]
        self.assertEqual(self.get(ENERGY), winner)
        self.assertEqual(winner["actualKwh"], report["actualKwh"] - day["kwh"] + change["kwh"])
        history = self.get(path + "/history")
        self.assertEqual(len(history), 1)
        self.assertEqual(history[0]["reason"], change["reason"])
        self.assertEqual(history[0]["kwh"], change["kwh"])
        self.assertEqual(history[0]["version"], day["version"] + 1)
        self.evidence(writes=statuses, revisions=len(history), version=history[0]["version"])

    def test_rejected_energy_changes(self):
        report = self.get(ENERGY)
        day = report["days"][0]
        path = ENERGY + "/" + day["date"]
        change = {"version": day["version"], "kwh": day["kwh"] + 1, "reason": "虚构校对"}
        for resource in (ENERGY, "/S1/export"):
            for query in ("month=", "month=2026-13", "month=2026-10&month=2026-11"):
                self.get(f"{resource}?{query}", status=400)
        for body in (b"{", [], {}, {**change, "version": True}, {**change, "version": "1"},
                     {**change, "reason": "  "}, {**change, "reason": None}):
            self.request("PUT", path, body, status=400)
        for kwh in (-1, 0.5, True, "1", None):
            self.request("PUT", path, {**change, "kwh": kwh}, status=400)
        self.request("PUT", ENERGY + "/2027-01-01", change, status=404)
        for role in ("manager", "reviewer"):
            self.request("PUT", path, change, role=role, status=403)
        other = self.get("/S2/energy", role="manager")
        other_path = "/S2/energy/" + day["date"]
        self.request("PUT", other_path, change, status=403)
        self.assertEqual(self.get("/S2/energy", role="manager"), other)
        self.assertEqual(self.get(other_path + "/history", role="manager"), [])
        self.assertEqual(self.get(ENERGY), report)
        self.assertEqual(self.get(path + "/history"), [])
        self.evidence(unchanged=["S1", "S2"], revisions=0)

    def test_task_lifecycle_and_archive(self):
        plan = self.get("/S1/plans")[0]
        task = self.request("POST", TASKS, {"planId": plan["id"]})
        self.assertEqual(task["status"], "assigned")
        self.assertIsInstance(task["id"], str)
        self.assertEqual((task["stationId"], task["planId"]), ("S1", plan["id"]))
        self.assertTrue(task["title"])
        self.assertIs(type(task["version"]), int)
        self.assertEqual(len(task["history"]), 1)
        event = task["history"][0]
        self.assertEqual((event["action"], event["role"], event["note"]),
                         ("assign", "operator", plan["name"]))
        self.check_time(event["at"])
        path = f"{TASKS}/{task['id']}/actions"
        for action, role, note, status in (
            ("submit", "operator", "虚构巡检，外观正常", "submitted"),
            ("return", "reviewer", "虚构复核，请补充读数", "returned"),
            ("submit", "operator", "虚构复检，补充读数 23", "submitted"),
            ("archive", "reviewer", "虚构复核完成", "archived"),
        ):
            previous = task
            body = {"action": action, "version": previous["version"], "note": note}
            if action == "return":
                # 动作在当前状态合法，只因读取的版本过期而失败。
                self.request("POST", path, {**body, "version": body["version"] - 1},
                             role=role, status=409)
                self.assertEqual(self.get(TASKS), [previous])
            task = self.request("POST", path, body, role=role)
            for key in ("id", "stationId", "planId", "title"):
                self.assertEqual(task[key], previous[key])
            self.assertEqual(task["status"], status)
            self.assertEqual(task["version"], previous["version"] + 1)
            self.assertEqual(task["result"], note if action == "submit" else previous["result"])
            self.assertEqual(task["history"][:-1], previous["history"])
            event = task["history"][-1]
            self.assertEqual((event["action"], event["role"], event["note"]), (action, role, note))
            self.check_time(event["at"])
            self.assertEqual(self.get(TASKS, role="reviewer"), [task])
            if status == "returned":
                premature = {"action": "archive", "version": task["version"]}
                self.request("POST", path, premature, role="reviewer", status=409)
                self.assertEqual(self.get(TASKS), [task])

        self.stop_server(self.server)
        self.start_server()
        self.assertEqual(self.get(TASKS, role="manager"), [task])
        for action, role in (("submit", "operator"), ("return", "reviewer"), ("archive", "reviewer")):
            body = {"action": action, "version": task["version"], "note": "虚构归档后变更"}
            self.request("POST", path, body, role=role, status=409)
            self.assertEqual(self.get(TASKS), [task])
        self.assertEqual(self.get("/S2/tasks", role="manager"), [])
        self.evidence(status=task["status"], version=task["version"], result=task["result"],
                      history=[e["action"] for e in task["history"]], restarted=True)

    def test_direct_archive_leaves_other_task_untouched(self):
        plans = self.get("/S1/plans")
        first = self.request("POST", TASKS, {"planId": plans[0]["id"]})
        second = self.request("POST", TASKS, {"planId": plans[-1]["id"]})
        self.assertNotEqual(first["id"], second["id"])
        path = f"{TASKS}/{first['id']}/actions"
        submit = {"action": "submit", "version": first["version"], "note": "虚构检查通过"}
        submitted = self.request("POST", path, submit)
        archive = {"action": "archive", "version": submitted["version"]}
        archived = self.request("POST", path, archive, role="reviewer")
        self.assertEqual(archived["status"], "archived")
        self.assertEqual(archived["result"], submit["note"])
        actions = [e["action"] for e in archived["history"]]
        self.assertEqual(actions, ["assign", "submit", "archive"])
        self.assertCountEqual(self.get(TASKS), [archived, second])
        self.evidence(history=actions, otherStatus=second["status"])

    def test_rejected_task_changes(self):
        plan = {"planId": self.get("/S1/plans")[0]["id"]}
        other_plan = {"planId": self.get("/S2/plans", role="manager")[0]["id"]}
        for role in ("manager", "reviewer"):
            self.request("POST", TASKS, plan, role=role, status=403)
        self.request("POST", "/S2/tasks", other_plan, status=403)
        self.request("POST", TASKS, other_plan, status=400)
        self.request("POST", TASKS, {}, status=400)
        self.assertEqual(self.get(TASKS), [])
        task = self.request("POST", TASKS, plan)
        path = f"{TASKS}/{task['id']}/actions"
        submit = {"action": "submit", "version": task["version"], "note": "虚构填报"}
        self.request("POST", TASKS + "/missing/actions", submit, status=404)
        self.request("POST", "/S2/tasks/" + task["id"] + "/actions", submit, status=403)
        for body in ({"action": "invalid"}, {"note": "  "}, {"note": 3}, {"version": True}):
            self.request("POST", path, {**submit, **body}, status=400)
        for role in ("manager", "reviewer"):
            self.request("POST", path, submit, role=role, status=403)
        for action in ("return", "archive"):
            self.request("POST", path, {**submit, "action": action}, role="reviewer", status=409)
        self.assertEqual(self.get(TASKS), [task])
        submitted = self.request("POST", path, submit)
        review = {"version": submitted["version"], "note": "虚构复核"}
        for action in ("return", "archive"):
            for role in ("operator", "manager"):
                self.request("POST", path, {**review, "action": action}, role=role, status=403)
        self.request("POST", path, {**review, "action": "return", "note": " "},
                     role="reviewer", status=400)
        self.assertEqual(self.get(TASKS), [submitted])
        self.assertEqual(self.get("/S2/tasks", role="manager"), [])
        self.evidence(status=submitted["status"], history=[e["action"] for e in submitted["history"]])


if __name__ == "__main__":
    unittest.main(verbosity=2)
