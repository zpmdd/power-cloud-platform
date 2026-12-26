"""虚构演练经站点 HTTP 入口、真实身份与演示角色两种模式核对。"""
import csv
from base64 import b64encode
from functools import partial
from hashlib import sha256
from unittest.mock import patch
import unittest
from contextlib import closing
from datetime import datetime, timedelta
from http.client import HTTPConnection
from io import BytesIO, StringIO
from zipfile import ZipFile

if __package__:
    from . import test_activity_link
else:
    import test_activity_link

from check_business_restore import compare
import database
import testkit
from identity import test_business
from modules.imagery.test_imagery import batch, step
from restore_support import Mismatch


def serve_without_activity(db, accounts, pipe, *, resource):
    # 在独立服务子进程中只模拟目标 INSERT 未落行，其他 SQL 仍走原生事务。
    run = database.Connection.run

    def execute(conn, result, sql, params):
        if sql.startswith("INSERT INTO activity_records") and (resource is None or params[4] == resource):
            return result
        return run(conn, result, sql, params)

    with patch.object(database.Connection, "run", execute):
        test_business.serve(db, accounts, pipe)


def skip_activity(resource=None):
    return patch.object(test_business, "serve", partial(serve_without_activity, resource=resource))


class DrillActivityTest(unittest.TestCase):
    def setUp(self):
        self.api = test_activity_link.ActivityLinkTest()
        self.addCleanup(self.api.doCleanups)
        self.api.setUp()

    def saved(self, path, body, resource, label, role="operator"):
        row = self.api.send(path, body, role=role)
        self.api.changed(resource, (label, row["id"], row["version"], role))
        step = row["history"][-1] if "history" in row else row
        self.assertEqual((step["role"], step["actorId"]), (role, self.api.actors[role]))
        return row

    def check_copy(self, demo):
        source = self.api.demo if demo else self.api.business
        copy = testkit.clone(self, source)
        self.assertGreater(compare(source, copy)[1], 0)

    def test_permit_roles_replay_and_archive(self):
        api = self.api
        for demo in (True, False):
            with self.subTest(demo=demo), api.station(demo):
                path = "permit-drills"
                body = dict(requestId="sample-fill", type="work", deviceId="S1-D1", title="虚构核对")
                api.send(path, body, 403, role=api.reader)
                api.request("operator", "/stations/S2/" + path, body, 403)
                api.send(path, dict(body, actorId="0" * 32), 400)
                drill = self.saved(path, body, "permitDrills", "演练填票送审")
                receipts = path + "/receipts"
                filters = "?type=work&id=" + drill["id"]
                first = api.send(receipts + filters, role=api.reader)
                self.assertEqual((first["recordCount"], first["stepCount"]), (1, 1))
                target = path + "/" + drill["id"]
                actions = target + "/actions"
                api.send(actions, dict(requestId="skip", version=1, action="permit"), 409, role="reviewer")
                for action, label, role in [
                        ("return", "演练审核退回", "reviewer"), ("resubmit", "演练更正重送", "operator"),
                        ("approve", "演练审核通过", "reviewer"), ("issue", "模拟签发", "reviewer"),
                        ("permit", "模拟许可", "reviewer"), ("execute", "模拟执行", "operator"),
                        ("finish", "演练终结", "operator"), ("archive", "演练归档", "reviewer")]:
                    change = dict(requestId="sample-" + action, version=drill["version"],
                                  action=action, note="虚构说明")
                    if action == "resubmit":
                        change.update(title="更正后的虚构核对", deviceId="S1-D2")
                    drill = self.saved(actions, change, "permitDrills", label, role)
                    self.assertEqual(api.send(actions, change, role=role), drill)
                    api.unchanged()
                self.assertEqual((drill["status"], drill["version"]), ("archived", 9))
                self.assertEqual(api.send(path, body), drill)
                self.assertEqual(api.send(target, role=api.reader)["history"], drill["history"])
                self.assertEqual(api.request("manager", "/stations/S2/permit-drills")["items"], [])
                api.check_pages(3, "permitDrills")
                self.permit_receipt(receipts, filters, first["snapshot"])
            self.check_copy(demo)

    def permit_receipt(self, path, filters, previous):
        api = self.api
        view = api.send(path + filters, role=api.reader)
        self.assertEqual((view["recordCount"], view["stepCount"]), (1, 9))
        item, = view["items"]
        pair, = item["corrections"]
        self.assertEqual([pair[k]["deviceId"] for k in ("before", "returned", "after")],
                         ["S1-D1", "S1-D1", "S1-D2"])
        self.assertFalse(any("actorId" in step or "requestId" in step for step in item["history"]))
        self.assertEqual(api.send(path + "?deviceId=S1-D1")["items"], [])
        self.assertEqual(api.send(path + "?deviceId=S1-D2")["items"], [item])
        download = path + "/export" + filters + "&snapshot="
        api.send(download + previous, status=409, role=api.reader)
        api.send(download + view["snapshot"] + "&type=work", status=400)
        api.request("operator", "/stations/S2/" + download + view["snapshot"], status=403)
        api.send(path + "?id=" + item["id"] + "&status=unknown", status=400)
        url = "/api/stations/S1/" + download + view["snapshot"]
        with closing(HTTPConnection("127.0.0.1", api.port, timeout=10)) as client:
            client.request("GET", url, headers=api.headers[api.reader])
            response = client.getresponse()
            content = response.read()
            self.assertEqual(response.status, 200)
            self.assertEqual(response.getheader("Cache-Control"), "no-store")
            self.assertTrue(response.getheader("Content-Type").startswith("text/csv"))
            digest = sha256(content).digest()
            self.assertEqual(digest.hex(), view["csvSha256"])
            self.assertEqual(response.getheader("Content-Digest"), f"sha-256=:{b64encode(digest).decode()}:")
        rows = list(csv.DictReader(StringIO(content.decode("utf-8-sig"))))
        self.assertEqual(len(rows), 9)
        self.assertTrue(all(r["记录号"] == item["id"] and "不构成作业许可" in r["演练声明"] for r in rows))
        self.assertEqual((rows[1]["更正前设备编号"], rows[1]["更正后设备编号"]), ("S1-D1", "S1-D2"))
        self.assertEqual(rows[-1]["演练动作"], "演练归档")
        api.unchanged()

    def test_restore_rejects_even_two_identical_incomplete_copies(self):
        with self.api.station(True):
            self.saved("permit-drills", dict(requestId="sample", type="operation",
                       deviceId="S1-D1", title="虚构演练"), "permitDrills", "演练填票送审")
        source = self.api.demo
        with database.session(source, "demo", write=True) as db:
            self.assertEqual(db.execute("DELETE FROM permit_drill_steps").rowcount, 1)
        copy = testkit.clone(self, source)
        with self.assertRaisesRegex(Mismatch, "permit-drills"):
            compare(source, copy)

    def test_aerial_device_alerts_progress_and_review(self):
        api = self.api
        for demo in (True, False):
            with self.subTest(demo=demo), api.station(demo):
                nest = dict(code="N-1", name="虚构甲巢")
                api.send("aerial/nests", nest, 403, role=api.reader)
                api.request("operator", "/stations/S2/aerial/nests", nest, 403)
                n = self.saved("aerial/nests", nest, "aerial", "登记虚构机巢")["id"]
                d = self.saved("aerial/drones", dict(code="D-1", name="虚构巡查机", nestId=n),
                               "aerial", "登记虚构无人机")["id"]
                path = f"aerial/drones/{d}/telemetry"
                low = dict(version=1, messageId="sample-1", sequence=1, online=True, battery=20, signal=90)
                event = self.saved(path, low, "aerial", "录入无人机模拟回执")
                self.assertEqual(event["activeAlerts"], ["lowBattery"])
                api.send(path, dict(low, battery=92), 409)
                clear = dict(low, messageId="sample-2", sequence=2, version=2, battery=92)
                self.saved(path, clear, "aerial", "录入无人机模拟回执")
                self.assertEqual(api.send(path, low), event)
                self.assertEqual(api.send("aerial/alerts", role=api.reader)[0]["status"], "recovered")
                task = self.saved("aerial/tasks", dict(code="T-1", name="虚构任务", nestId=n, droneId=d),
                                  "aerial", "登记航巡演练任务")
                base = "aerial/tasks/" + task["id"]
                for index, status, progress in [(1, "inProgress", 30), (2, "completed", 100)]:
                    self.saved(base + "/receipts", dict(version=index, messageId=f"task-{index}", sequence=index,
                               status=status, progress=progress, note="虚构进度"), "aerial", "录入航巡进度回执")
                review = dict(version=3, note="虚构复核")
                api.send(base + "/review", review, 403)
                self.saved(base + "/review", review, "aerial", "记录航巡复核说明", "reviewer")
                self.assertEqual(len(api.send(base + "/history", role=api.reader)), 4)
                self.assertEqual(api.request("manager", "/stations/S2/aerial")["tasks"], [])
                api.check_pages(2, "aerial")
            self.check_copy(demo)

    def test_planned_aerial_receipts_and_imagery_use_device_order_at_registration(self):
        api = self.api

        def aerial(path, body, label):
            return self.saved("aerial/" + path, body, "aerial", label)["id"]

        for demo in (True, False):
            with self.subTest(demo=demo), api.station(demo):
                n = aerial("nests", dict(code="N", name="虚构机巢"), "登记虚构机巢")
                d = aerial("drones", dict(code="D", name="虚构巡查机", nestId=n), "登记虚构无人机")
                route = dict(name="虚构设备次序", deviceIds=["S1-D1", "S1-D3"])
                template = aerial("templates", dict(route, code="R"), "登记航巡设备次序")
                fields = dict(name="虚构周期巡查", templateId=template, templateVersion=1, nestId=n,
                              droneId=d, schedule="interval", startDate="2028-02-27", endDate="2028-03-04",
                              intervalDays=2, enabled=True)
                plan = aerial("plans", dict(fields, code="P"), "登记航巡计划")
                issue = "plans/" + plan + "/tasks"
                day = "aerial/planning?date=2028-02-29"
                body = dict(version=1, date="2028-02-29", code="T", name="虚构当日任务")
                self.assertEqual(api.send(day, role=api.reader)["due"][0]["status"], "ready")
                api.send("aerial/" + issue, body, 403, role="reviewer")
                api.request("operator", "/stations/S2/" + issue, body, 403)
                task = aerial(issue, body, "按计划登记航巡任务")
                self.assertEqual(api.send("aerial/" + issue, body)["id"], task)
                self.assertEqual(api.send(day)["due"][0]["taskId"], task)
                aerial("templates/" + template + "/revisions", dict(route, deviceIds=["S1-D2"], version=1),
                       "调整航巡设备次序")
                aerial("plans/" + plan + "/revisions", dict(fields, templateVersion=2, version=1), "修订航巡计划")
                api.send("aerial/" + issue, dict(body, version=2, code="T2"), 409)
                base = "tasks/" + task
                for i, device in enumerate(route["deviceIds"], 1):
                    point = dict(version=i, sequence=i, messageId="pt-" + str(i), deviceId=device, note="虚构到点")
                    api.send("aerial/" + base + "/arrivals", dict(point, deviceId="S1-D2"), 409)
                    aerial(base + "/arrivals", point, "登记航巡设备到点")
                    self.assertEqual(api.send("aerial/" + base + "/arrivals", point)["version"], i+1)
                api.send("imagery", batch(task), 404)
                finish = dict(version=3, sequence=3, messageId="done", status="completed", progress=100, note="虚构完成")
                aerial(base + "/receipts", finish, "录入航巡进度回执")
                # 现行计划只含设备二，旧任务仍然仅属设备一、三。
                api.send("imagery", dict(batch(task), deviceId="S1-D2"), 409)
                shot = self.saved("imagery", batch(task), "imagery", "登记航巡首批影像")
                self.assertEqual(shot["taskId"], task)
                next_task = aerial(issue, dict(body, version=2, date="2028-03-02", code="T2"), "按计划登记航巡任务")
                prefix = "tasks/" + next_task
                aerial(prefix + "/arrivals", dict(version=1, sequence=1, messageId="pt-3", deviceId="S1-D2",
                                                   note="虚构到点"), "登记航巡设备到点")
                aerial(prefix + "/receipts", dict(finish, version=2, sequence=2, messageId="done-2"), "录入航巡进度回执")
                case = "imagery/" + shot["id"]
                self.saved(case + "/actions", step(1, "interpret"), "imagery", "标注航巡初判")
                api.send(case + "/recapture", batch(next_task, 2), 409)
                self.saved(case + "/recapture", batch(task, 2), "imagery", "登记航巡复检影像")
                report = api.send("survey-reports/tasks/" + task, role=api.reader)
                self.assertEqual(report["items"][0]["id"], shot["id"])
                saved = next(row for row in report["tasks"] if row["id"] == task)
                self.assertEqual((saved["deviceIds"], saved["planVersion"], saved["templateVersion"]),
                                 (route["deviceIds"], 1, 1))
                url = f"/api/stations/S1/survey-reports/tasks/{task}/export?snapshot=" + report["snapshot"]
                with closing(HTTPConnection("127.0.0.1", api.port, timeout=10)) as client:
                    client.request("GET", url, headers=api.headers[api.reader])
                    response = client.getresponse()
                    self.assertEqual(response.status, 200)
                    with ZipFile(BytesIO(response.read())) as package:
                        for name in ("index.html", "details.csv"):
                            content = package.read(name).decode("utf-8-sig")
                            self.assertIn("S1-D1 → S1-D3", content)
                            self.assertIn(plan, content)
                            self.assertIn("2028-02-29", content)
            self.check_copy(demo)

    def test_exchange_rejection_correction_failed_delivery_retry_and_replay(self):
        api = self.api
        for demo in (True, False):
            with self.subTest(demo=demo), api.station(demo):
                initial = api.send("exchange")
                day = initial["days"][0]
                path = "exchange/messages"
                sample = dict(source=initial["sources"][0], deviceId="S1-D1", messageNo="bad-sample",
                              date=day["date"], dailyVersion=day["version"], kwh="虚构异常读数")
                api.send(path, sample, 403, role=api.reader)
                api.request("operator", "/stations/S2/" + path, sample, 403)
                rejected = self.saved(path, sample, "exchange", "拒收模拟读数")
                self.assertIsNone(rejected["kwh"])
                self.assertNotIn("虚构异常读数", str(api.send("exchange")))
                retry = dict(sample, messageNo="corrected", kwh=38, correctsId=rejected["id"])
                accepted = self.saved(path, retry, "exchange", "纠正模拟读数")
                self.assertTrue(api.send(path, retry)["replayed"])
                api.send(path, dict(retry, kwh=39), 409)
                sub = self.saved("exchange/subscriptions", dict(source=sample["source"],
                                 subscriber=initial["subscribers"][0]), "exchange", "订阅本地收件箱")
                body = dict(messageId=accepted["id"], subscriptionId=sub["id"], simulateFailure=True)
                failed = self.saved("exchange/publications", body, "exchange", "本地投递失败")
                self.assertEqual(api.send("exchange/inbox"), [])
                path = "exchange/publications/" + failed["id"] + "/retry"
                change = dict(version=1, simulateFailure=False)
                self.saved(path, change, "exchange", "重试本地投递成功")
                api.send(path, change, 409)
                self.assertTrue(api.send("exchange/publications", body)["replayed"])
                final = api.send("exchange", role=api.reader)
                self.assertEqual([p["messageId"] for p in final["inbox"]], [accepted["id"]])
                self.assertEqual([row["status"] for row in final["alerts"]], ["recovered", "recovered"])
                self.assertEqual(final["days"], initial["days"])
                self.assertEqual(api.request("manager", "/stations/S2/exchange/inbox"), [])
                api.check_pages(2, "exchange")
            self.check_copy(demo)

    def test_five_sources_of_records_preserve_receipts_and_delay_recovery(self):
        api = self.api
        for demo in (True, False):
            with self.subTest(demo=demo), api.station(demo):
                task = api.send("tasks", {"planId": "S1-P1"})
                api.changed("task", ("巡检派单", task["id"], task["version"], "operator"))
                overview = "exchange/overview"
                payloads = {}
                initial = api.send(overview)
                for choice in initial["candidates"]:
                    payloads.setdefault(choice["kind"], choice)
                day = initial["days"][0]
                payloads["energy"] = dict(kind="energy", deviceId="S1-D1", date=day["date"],
                                          dailyVersion=day["version"], kwh=21)
                labels = {"station": "模拟站点消息", "device": "模拟设备消息", "defect": "模拟缺陷消息",
                          "inspection": "模拟巡检消息", "energy": "模拟读数"}
                self.assertEqual(set(labels), set(payloads))
                late = (datetime.fromisoformat(initial["serverTime"]) - timedelta(
                    seconds=initial["delayThresholdSeconds"] + 1)).isoformat()
                messages = "exchange/messages"
                accepted = {}
                for kind, body in payloads.items():
                    sample = dict(body, messageNo=kind, source=initial["sources"][0], occurredAt=late)
                    api.request("operator", "/stations/S2/" + messages, sample, 403)
                    api.send(messages, sample, status=403, role=api.reader)
                    row = self.saved(messages, sample, "exchange", "接收" + labels[kind])
                    self.assertTrue(row["delayed"])
                    self.assertTrue(api.send(messages, sample)["replayed"])
                    accepted[kind] = row["id"]
                current = api.send(overview, role=api.reader)
                self.assertEqual({a["subjectId"] for a in current["alerts"]}, set(accepted.values()))
                self.assertEqual(api.send("exchange/messages"), [])
                # 不同来源的同类别及时数据不应恢复原迟到告警。
                good = dict(payloads["station"], occurredAt=current["serverTime"], source=initial["sources"][1],
                            messageNo="other-source")
                self.saved(messages, good, "exchange", "接收模拟站点消息")
                bad = dict(good, source=initial["sources"][0], value="invalid", messageNo="bad-value")
                rejected = self.saved(messages, bad, "exchange", "拒收模拟站点消息")
                self.assertTrue(all(a["status"] == "open" for a in api.send(overview + "/alerts")))
                fixed = dict(good, source=initial["sources"][0], messageNo="corrected", correctsId=rejected["id"])
                repair = self.saved(messages, fixed, "exchange", "纠正模拟站点消息")
                alerts = api.send(overview + "/alerts", role=api.reader)
                recovered = {a["subjectId"] for a in alerts if a["recoveryId"] == repair["id"]}
                self.assertEqual(recovered, {accepted["station"], rejected["id"]})
                self.assertEqual(sum(a["status"] == "open" for a in alerts), 4)
            self.check_copy(demo)

    def test_recording_failure_rolls_back_all_three_writes(self):
        api = self.api
        with api.station(True):
            before = {path: api.send(path) for path in ("permit-drills", "exchange", "aerial")}
            with database.session(api.demo, "demo", write=True) as db:
                testkit.reject_write(db, "stop_activity", "activity_records")
            api.send("permit-drills", dict(requestId="sample", type="work",
                     deviceId="S1-D1", title="虚构演练"), 503)
            api.send("exchange/subscriptions", dict(source="meter-a", subscriber="local-ops"), 503)
            api.send("aerial/nests", dict(code="N-1", name="虚构甲巢"), 503)
            self.assertEqual({path: api.send(path) for path in before}, before)
            with database.session(api.demo, "demo", write=True) as db:
                testkit.allow_write(db, "stop_activity")
        with skip_activity(), api.station(True):
            api.send("aerial/nests", dict(code="N-2", name="虚构乙巢"), 503)
            api.send("tasks", dict(planId="S1-P1"), 503)
            self.assertEqual(api.send("aerial"), before["aerial"])
            self.assertEqual(api.send("tasks"), [])

    def test_deactivated_station_keeps_history_and_rejects_requests(self):
        api = self.api
        with api.service(demo=True):
            trials = "/stations/S1/sites/trials"
            details = api.request("operator", trials, dict(name="青渠", projectMode="shared", capacityMW=2,
                                                         requestId="sample-drill-station"))
            sid = details["stationId"]
            base = f"/stations/{sid}/"
            api.request("operator", base + "exchange/subscriptions", dict(source="meter-a", subscriber="local-ops"))
            api.request("operator", base + "aerial/nests", dict(code="N-1", name="虚构甲巢"))
            api.request("operator", base + "permit-drills", dict(requestId="sample", type="operation",
                        deviceId=sid + "-D1", title="虚构演练"))
            events = api.request("manager", base + "activity")["items"]
            self.assertEqual({row["resource"] for row in events}, {"aerial", "exchange", "permitDrills"})
            change = dict(version=1, ownerAlias="虚构", description="虚构演练", status="inactive")
            api.request("operator", trials + "/" + sid, change, method="PUT")
            for role in ("operator", "reviewer", "manager"):
                for resource in ("permit-drills", "aerial", "exchange"):
                    api.request(role, base + resource, status=403)
        self.check_copy(True)
        with database.session(api.demo, "demo", write=True) as db:
            self.assertEqual(db.execute("DELETE FROM activity_records WHERE resource='aerial'").rowcount, 1)
        copy = testkit.clone(self, api.demo)
        with self.assertRaisesRegex(Mismatch, "站内操作记录"):
            compare(api.demo, copy)
