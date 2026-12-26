"""手工日期与虚构设备。不使用在用业务库、时钟任务或设备接口。"""

import unittest
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from unittest.mock import patch
from uuid import uuid4

import database
import testkit
from domain import Problem, devices
from modules import aerial, defects, imagery, survey_reports
from modules.aerial import test_aerial as samples
from modules.evidence.test_evidence import png, upload


TEMPLATE = dict(code="R", name="虚构组件次序", deviceIds=["S1-D3", "S1-D1"])
ISSUE = dict(version=1, date="2028-02-29", code="T", name="虚构周期任务")


def revision(fields, version=1, **changes):
    return {k: v for k, v in fields.items() if k != "code"} | changes | {"version": version}


def arrival(index, device):
    return dict(version=index, sequence=index, messageId=f"point-{index}", deviceId=device, note="虚构到点")


class PlanningTest(unittest.TestCase):
    call = samples.AerialTest.call
    pair = samples.AerialTest.pair
    reject = samples.AerialTest.reject

    def setUp(self):
        samples.AerialTest.setUp(self)
        nest, drone = self.pair()
        template = self.call("templates", TEMPLATE)
        self.route = "templates/" + template["id"]
        self.fields = dict(code="P", name="虚构周期计划", templateId=template["id"], templateVersion=1,
                           nestId=nest, droneId=drone, schedule="interval", intervalDays=2, enabled=True,
                           startDate="2028-02-27", endDate="2028-03-04")
        self.plan = self.call("plans", self.fields)
        self.path = "plans/" + self.plan["id"]
        self.issue = self.path + "/tasks"

    def overview(self, day="2028-02-29", role="manager"):
        return aerial.handle(self.db, "GET", "S1", ["planning"], {"date": [day]}, role, {})

    def test_calendar_contract_manual_only_and_single_day(self):
        before = self.db.total_changes
        for role in ("operator", "reviewer", "manager"):
            result = self.overview(role=role)
            self.assertEqual(result["plans"], [self.plan])
            self.assertEqual([d["id"] for d in result["templates"][0]["devices"]], TEMPLATE["deviceIds"])
            self.assertEqual(result["due"], [dict(planId=self.plan["id"], planVersion=1,
                                                  date=ISSUE["date"], status="ready", taskId=None, reason=None)])
        for day in ("2028-02-27", "2028-02-29", "2028-03-02", "2028-03-04"):
            self.assertEqual(len(self.overview(day)["due"]), 1)
        for day in ("2028-02-25", "2028-02-28", "2028-03-01", "2028-03-06"):
            self.assertFalse(self.overview(day)["due"])
            self.reject(409, self.issue, dict(ISSUE, date=day))
        for query in ({}, {"date": ["2027-02-29"]}, {"date": ["2028-2-9"]},
                      {"date": ["2028-02-29"] * 2}, {"date": [ISSUE["date"]], "extra": ["1"]}):
            with self.assertRaises(Problem) as caught:
                aerial.handle(self.db, "GET", "S1", ["planning"], query, "manager", {})
            self.assertEqual(caught.exception.status, 400)
        self.assertEqual(self.db.total_changes, before)
        self.assertEqual(self.call("tasks"), [])
        once = dict(self.fields, code="ONCE", schedule="once", intervalDays=None,
                    startDate="2028-12-31", endDate="2028-12-31")
        plan = self.call("plans", once)
        self.assertFalse(self.overview("2029-01-01")["due"])
        path = f"plans/{plan['id']}/tasks"
        self.reject(409, path, ISSUE)
        task = self.call(path, dict(ISSUE, date="2028-12-31"))
        self.assertEqual(self.overview("2028-12-31")["due"][0]["taskId"], task["id"])
        self.assertNotIn("plans", self.call())
        self.assertNotIn("templates", self.call())

    def test_scope_strict_fields_and_wrong_associations(self):
        other, _ = self.pair_other()
        self.reject(409, "plans", dict(self.fields, code="P2", nestId=other))
        self.reject(404, "plans", dict(self.fields, templateId=uuid4().hex))
        self.reject(409, "plans", dict(self.fields, templateVersion=2))
        self.reject(404, "templates", dict(TEMPLATE, deviceIds=["S2-D1"]))
        self.reject(404, "templates", dict(TEMPLATE, deviceIds=["S1-D99"]))
        self.reject(403, self.issue, ISSUE, sid="S2")
        self.reject(404, self.path, role="manager", sid="S2")
        for role in ("manager", "reviewer"):
            for path in ("templates", "plans", self.issue, self.path + "/revisions", "tasks/missing/arrivals"):
                self.reject(403, path, {}, role)
        for bad in (dict(deviceIds=[]), dict(deviceIds=["S1-D1"] * 2), dict(deviceIds=[{}]),
                    dict(waypoints=[]), dict(actorId=self.actor), dict(devices=[])):
            self.reject(400, "templates", TEMPLATE | bad)
        for bad in (dict(enabled=1), dict(startDate="2028-03-05"), dict(startDate="2027-02-29"),
                    dict(intervalDays=0), dict(intervalDays=366), dict(intervalDays=True),
                    dict(schedule="once"), dict(schedule="once", intervalDays=None),
                    dict(templateVersion=True), dict(schedule="unsupported")):
            self.reject(400, "plans", self.fields | bad)
        for bad in (dict(date=[]), dict(date="2027-02-29"), dict(planId=self.plan["id"]),
                    dict(version=False), dict(deviceIds=["S1-D7"])):
            self.reject(400, self.issue, ISSUE | bad)
        self.reject(400, "tasks", dict(ISSUE, planId=self.plan["id"]))
        self.assertFalse(self.call("tasks"))

    def pair_other(self):
        nest = self.call("nests", dict(code="N-2", name="虚构乙巢"))["id"]
        drone = self.call("drones", dict(code="D-2", name="虚构备用机", nestId=nest))["id"]
        return nest, drone

    def test_template_and_plan_changes_never_overwrite_occurrence(self):
        task = self.call(self.issue, ISSUE, actor=self.actor)
        previous = self.call(self.route)
        edit = revision(TEMPLATE, deviceIds=["S1-D2"])
        updated = self.call(self.route + "/revisions", edit)
        self.reject(409, self.route + "/revisions", edit)
        self.assertEqual(self.call(self.route + "/history"), [previous, updated])
        self.assertEqual(self.overview()["due"][0]["status"], "registered")
        self.assertEqual(self.overview("2028-03-02")["due"][0]["status"], "blocked")
        next_date = dict(ISSUE, date="2028-03-02", code="NEXT")
        self.reject(409, self.issue, next_date)
        self.reject(409, self.path + "/revisions", revision(self.fields))
        new = self.call(self.path + "/revisions", revision(self.fields, templateVersion=2))
        self.assertEqual(self.call(self.path + "/history"), [self.plan, new])
        self.reject(409, self.issue, dict(ISSUE, version=2, code="OTHER"))
        self.reject(409, self.issue, ISSUE, actor=uuid4().hex)
        self.reject(409, self.issue, next_date)
        generated = self.call(self.issue, dict(next_date, version=2))
        self.assertEqual((generated["planVersion"], generated["deviceIds"]), (2, ["S1-D2"]))
        self.assertEqual((task["planVersion"], task["deviceIds"]), (1, TEMPLATE["deviceIds"]))
        self.call(f"tasks/{task['id']}/arrivals", arrival(1, "S1-D3"))
        before = self.db.total_changes
        self.assertEqual(self.call(self.issue, ISSUE, actor=self.actor), task)
        self.assertEqual(self.db.total_changes, before)
        self.assertEqual(self.call(f"tasks/{task['id']}/history")[0], task)
        self.assertIsNone(aerial.check_restore(self.db))

    def test_rebind_and_directory_drift_are_explicit(self):
        other, _ = self.pair_other()
        drone = "drones/" + self.fields["droneId"]
        self.call(drone + "/telemetry", samples.reading(1, 1, 70))
        self.assertEqual(self.overview()["due"][0]["status"], "ready")
        self.call(drone + "/binding", dict(nestId=other, version=2))
        self.reject(409, self.issue, ISSUE)
        self.call(drone + "/binding", dict(nestId=self.fields["nestId"], version=3))
        self.assertEqual(self.overview()["due"][0]["status"], "blocked")
        self.reject(409, self.issue, ISSUE)
        self.call(self.path + "/revisions", revision(self.fields))
        task = self.call(self.issue, dict(ISSUE, version=2))
        changed = [dict(d, name="虚构更名") for d in devices("S1")]
        with patch("modules.aerial.planning.devices", return_value=changed):
            self.assertEqual(self.overview("2028-03-02")["due"][0]["status"], "blocked")
            self.reject(409, self.issue, dict(ISSUE, version=2, date="2028-03-02", code="NEXT"))
            self.reject(409, f"tasks/{task['id']}/arrivals", arrival(1, "S1-D3"))
            self.assertEqual(self.call(f"tasks/{task['id']}"), task)
            self.call(self.path + "/revisions", revision(self.fields, version=2, enabled=False))
            self.assertFalse(self.overview()["due"])
            self.reject(409, self.issue, dict(ISSUE, version=3, date="2028-03-02", code="NEXT"))
            self.assertIsNone(aerial.check_restore(self.db))

    def test_arrivals_use_one_sequence_and_terminal_tasks_are_read_only(self):
        task = self.call(self.issue, ISSUE)
        route = f"tasks/{task['id']}"
        points, progress = route + "/arrivals", route + "/receipts"
        first = arrival(1, "S1-D3")
        self.reject(403, points, first, "reviewer")
        self.reject(403, points, first, "manager")
        self.reject(409, points, arrival(1, "S1-D1"))
        self.reject(409, points, arrival(1, "S2-D3"))
        self.reject(409, points, dict(first, sequence=2))
        self.reject(400, points, dict(first, actorId=self.actor))
        self.reject(400, points, dict(first, coordinates=[]))
        self.reject(409, progress, samples.receipt(1, 1, "inProgress", 55))
        first_item = self.call(points, first, actor=self.actor)
        self.assertEqual((first_item["action"], first_item["progress"], first_item["arrivedDeviceId"]),
                         ("receipt", 49, "S1-D3"))
        self.reject(409, points, first, actor=uuid4().hex)
        self.reject(409, points, dict(first, note="虚构更改"), actor=self.actor)
        self.reject(409, points, arrival(2, "S1-D3"))
        self.reject(409, progress, samples.receipt(2, 2, "completed", 100))
        last = self.call(points, arrival(2, "S1-D1"))
        self.assertEqual((last["status"], last["progress"], last["visitedDeviceIds"]),
                         ("inProgress", 99, TEMPLATE["deviceIds"]))
        self.reject(409, points, arrival(3, "S1-D1"))
        self.assertFalse(aerial.completed_tasks(self.db, "S1"))
        done = self.call(progress, samples.receipt(3, 3, "completed", 100))
        self.assertIsNone(done["arrivedDeviceId"])
        self.reject(409, points, arrival(4, "S1-D1"))
        reviewed = self.call(route + "/review", dict(version=4, note="虚构复核"), "reviewer")
        before = self.db.total_changes
        self.assertEqual(self.call(points, first, actor=self.actor), first_item)
        self.assertEqual(self.call(route + "/history"), [task, first_item, last, done, reviewed])
        self.assertEqual(before, self.db.total_changes)
        self.assertIsNone(aerial.check_restore(self.db))

    def test_failed_and_legacy_tasks(self):
        planned = self.call(self.issue, ISSUE)
        route = "tasks/" + planned["id"]
        self.call(route + "/receipts", samples.receipt(1, 1, "failed", 0))
        self.reject(409, route + "/arrivals", arrival(2, "S1-D3"))
        self.reject(409, self.issue, dict(ISSUE, code="OTHER"))
        task = self.call("tasks", dict(name="虚构手工任务", code="OLD", nestId=self.fields["nestId"],
                                       droneId=self.fields["droneId"]))
        route = "tasks/" + task["id"]
        self.reject(409, route + "/arrivals", arrival(1, "S1-D1"))
        first = samples.receipt(1, 1, "inProgress", 30)
        self.reject(409, route + "/receipts", first)
        self.call(route + "/receipts", dict(first, messageId="manual-1"))
        done = self.call(route + "/receipts", samples.receipt(2, 2, "completed", 100))
        self.assertFalse({"deviceIds", "visitedDeviceIds", "planId", "arrivedDeviceId"} & done.keys())
        self.assertEqual([t["id"] for t in aerial.completed_tasks(self.db, "S1")], [task["id"]])

    def test_only_completed_planned_task_enters_imagery_and_report(self):
        with testkit.transaction(self.db):
            defects.initialize(self.db)
            imagery.initialize(self.db)

        def image(path="", body=None):
            with testkit.transaction(self.db):
                return imagery.handle(self.db, "POST" if body else "GET", "S1",
                                      path.split("/") if path else [], {}, "operator", body or {})

        task = self.call(self.issue, ISSUE)
        key = task["id"]
        route = "tasks/" + key

        def batch(index):
            return dict(deviceId="S1-D1", taskId=key, requestId=f"sample-{index}",
                        visible=upload(png(pixels=bytes((0, 10, index, 1)))),
                        thermal=upload(png(pixels=bytes((0, 10, index, 2)))))

        self.call(route + "/arrivals", arrival(1, "S1-D3"))
        self.call(route + "/arrivals", arrival(2, "S1-D1"))
        self.assertEqual(image()["tasks"], [])
        with self.assertRaises(Problem) as caught:
            image("", batch(1))
        self.assertEqual(caught.exception.status, 404)
        self.call(route + "/receipts", samples.receipt(3, 3, "completed", 100))
        reference = dict(id=key, name=task["name"], code=task["code"], deviceIds=TEMPLATE["deviceIds"])
        self.assertEqual(aerial.completed_tasks(self.db, "S1"), [reference])
        case = image("", batch(1))["id"]
        image(case + "/actions", dict(version=1, action="interpret", requestId="step-1", note="虚构标注",
                                     x=120, y=760, finding="abnormal"))
        image(case + "/recapture", dict(batch(2), version=2))
        self.call(self.route + "/revisions", revision(TEMPLATE, deviceIds=["S1-D2"]))
        self.call(self.path + "/revisions", revision(self.fields, templateVersion=2))
        self.assertEqual(aerial.completed_tasks(self.db, "S1"), [reference])
        self.assertEqual(image(case)["taskId"], key)
        report = survey_reports.handle(self.db, "GET", "S1", ["tasks", key], {}, "manager", {})
        self.assertEqual((report["summary"]["paired"], report["tasks"][0]["count"]), (1, 1))
        self.assertIsNone(imagery.check_restore(self.db))

    def test_concurrent_attempts_restart_and_rollback(self):
        testkit.reject_write(self.db, "refuse", "aerial_history")
        with self.assertRaises(database.IntegrityError):
            self.call(self.issue, ISSUE)
        self.assertEqual(self.overview()["due"][0]["status"], "ready")
        self.assertEqual(self.call("tasks"), [])
        testkit.allow_write(self.db, "refuse")
        config = testkit.clone(self, self.db.config)
        start = Barrier(2, timeout=5)

        def send(body):
            start.wait()
            with database.session(config, "demo", write=True) as db:
                try:
                    return aerial.handle(db, "POST", "S1", self.issue.split("/"), {}, "operator", body)
                except Problem as exc:
                    return exc.status

        with ThreadPoolExecutor(max_workers=2) as pool:
            one, two = pool.map(send, [ISSUE, ISSUE])
            self.assertEqual(one, two)
            self.assertEqual(one["version"], 1)
            next_day = dict(ISSUE, date="2028-03-02", code="NEXT")
            results = list(pool.map(send, [next_day, dict(next_day, code="RACE")]))
            self.assertEqual(results.count(409), 1)
        with database.session(config, "demo", prepare=True) as db:
            aerial.initialize(db)
            self.assertEqual(len(aerial.handle(db, "GET", "S1", ["tasks"], {}, "manager", {})), 2)
            self.assertIsNone(aerial.check_restore(db))
            self.assertEqual(testkit.orphans(db), [])

    def test_missing_or_modified_plan_and_arrival_are_rejected_read_only(self):
        task = self.call(self.issue, ISSUE)
        path = f"tasks/{task['id']}/arrivals"
        self.call(path, arrival(1, "S1-D3"))
        self.call(path, arrival(2, "S1-D1"))
        for sql in (
            "DELETE FROM aerial_history WHERE serial=3",
            "DELETE FROM aerial_history WHERE serial=6",
            "DELETE FROM aerial_history WHERE serial=7",
            "UPDATE aerial_history SET request=replace(request,'S1-D3','S2-D3') WHERE serial=3",
            "UPDATE aerial_history SET snapshot=replace(snapshot,'S1-D3','S1-D4') WHERE serial=5",
            "UPDATE aerial_history SET request=replace(request,'2028-02-29','2028-02-28') WHERE serial=5",
            "UPDATE aerial_history SET request=replace(request,'S1-D3','S1-D1') WHERE serial=6",
            "UPDATE aerial_history SET snapshot=replace(snapshot,'S1-D1','S1-D3') WHERE serial=7",
            "UPDATE aerial_records SET version=1 WHERE kind='task'",
        ):
            with self.subTest(sql=sql):
                self.db.begin_write()
                self.db.execute("SAVEPOINT bad")
                try:
                    self.assertEqual(self.db.execute(sql).rowcount, 1)
                    before = self.db.total_changes
                    with self.assertRaises(Problem) as error:
                        aerial.check_restore(self.db)
                    self.assertEqual((error.exception.status, str(error.exception)),
                                     (409, "航巡演练记录、关联或回执历史不一致"))
                    self.assertEqual(before, self.db.total_changes)
                finally:
                    self.db.execute("ROLLBACK TO bad")
                    self.db.execute("RELEASE bad")
        self.assertIsNone(aerial.check_restore(self.db))
