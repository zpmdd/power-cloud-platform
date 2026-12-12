"""在本机临时业务库核对站内操作记录与业务操作的一一对应关系。"""
import json
import secrets
import sqlite3
import unittest
from contextlib import closing

import test_accounts_http
from identity import create_account
from modules.evidence.test_evidence import png, upload


class StationActivityTest(unittest.TestCase):
    setUp = test_accounts_http.AccountServerTest.setUp
    start = test_accounts_http.AccountServerTest.start
    request = test_accounts_http.AccountServerTest.request
    base = "stations/S1/"

    def account(self, role, site="S1"):
        details = dict(username=secrets.token_hex(12), password=secrets.token_urlsafe(32))
        create_account(self.accounts, details["username"], details["password"], role, [site])
        session = self.request("login", method="POST", body=details)
        return session["token"], session["actorId"]

    def test_account_actor_and_rollback(self):
        self.start()
        writer, first = self.account("operator")
        submitter, second = self.account("operator")
        approver, third = self.account("reviewer")
        reader, _ = self.account("manager")
        other_site, _ = self.account("manager", "S2")
        self.assertEqual(len({first, second, third}), 3)
        log, tasks = self.base + "activity", self.base + "tasks"
        self.assertEqual(self.request(log, reader)["items"], [])
        original = self.request(tasks, writer, method="POST", body={"planId": "S1-P1"})
        actions = tasks + "/" + original["id"] + "/actions"
        result = dict(action="submit", version=1, note="虚构填报，仅进入业务历史")
        self.request(actions, submitter, method="POST", body=result)
        self.request(actions, submitter, method="POST", body=result, status=409)
        self.request(actions, approver, method="POST", body=dict(action="archive", version=2))
        self.request(log, status=401)
        for token in [writer, submitter, approver, other_site]:
            self.request(log, token, status=403)
        self.assertEqual(self.request("stations/S2/activity", other_site)["items"], [])
        first_page = self.request(log + "?limit=2&resource=task", reader)
        cursor = first_page["nextBefore"]
        last_page = self.request(log + f"?before={cursor}&resource=task", reader)
        self.assertIsNone(last_page["nextBefore"])
        events = first_page["items"] + last_page["items"]
        self.assertEqual([(e["actorId"], e["role"], e["version"]) for e in events],
                         [(third, "reviewer", 3), (second, "operator", 2), (first, "operator", 1)])
        self.assertTrue(all(e["subjectId"] == original["id"] for e in events))
        self.assertEqual(set(events[0]), {"id", "stationId", "at", "role", "actorId",
                                          "resource", "action", "subjectId", "version"})
        self.assertNotIn(result["note"], json.dumps(events, ensure_ascii=False))
        # 记录写入失败时，业务行也不能落库。
        with closing(sqlite3.connect(self.business)) as db, db:
            db.execute("""CREATE TRIGGER stop_log BEFORE INSERT ON activity_records
                          BEGIN SELECT RAISE(ABORT, '事务回滚测试'); END""")
        self.request(tasks, writer, method="POST", body={"planId": "S1-P2"}, status=503)
        self.assertEqual(len(self.request(tasks, reader)), 1)
        self.assertEqual(self.request(log, reader)["items"], events)

    def test_configuration_and_metering_records_have_independent_versions(self):
        self.start()
        writer, operator = self.account("operator")
        reader, _ = self.account("manager")
        path = self.base + "standards/plans/S1-P1"
        plan = self.request(path, writer)
        standard = plan["standards"][0]
        edit = {k: standard[k] for k in ("version", "name", "items", "deviceType", "sortOrder", "inspectionType")}
        edit.update(reason="虚构标准修订", sortOrder=91)
        self.request(self.base + "standards/" + standard["id"], writer, method="PUT", body=edit)
        refs = dict(version=1, reason="虚构引用调整", bindings=[dict(id=standard["id"], version=2)])
        self.request(path + "/references", writer, method="PUT", body=refs)
        self.request(path + "/references", writer, method="PUT", body=refs, status=409)
        self.request(path + "/impact", reader)
        for slug, values in (("plans/2026-11", {"kwh": 0}), ("daily/2026-11-01", {"exportKwh": 0})):
            change = dict(version=1, reason="虚构读数修订", **values)
            self.request(self.base + "metering/" + slug, writer, method="PUT", body=change)
            self.request(self.base + "metering/" + slug, writer, method="PUT", body=change, status=409)
        log = self.base + "activity"
        events = self.request(log, reader)["items"]
        self.assertEqual([(r["resource"], r["subjectId"]) for r in events],
                         [("reading", "2026-11-01"), ("gridPlan", "2026-11"),
                          ("inspectionPlan", "S1-P1"), ("standard", standard["id"])])
        for event in events:
            self.assertEqual((event["actorId"], event["version"]), (operator, 2))
            self.assertEqual(self.request(log + "?resource=" + event["resource"], reader)["items"], [event])
        self.assertNotIn("虚构", json.dumps(events, ensure_ascii=False))

    def test_only_committed_attachment_has_one_device_event(self):
        self.start()
        writer, actor = self.account("operator")
        reader, _ = self.account("manager")
        path = self.base + "assets/register/S1-D1/attachments"
        log = self.base + "activity?resource=asset"
        body = dict(upload(png()), registerVersion=1, version=0, requestId=secrets.token_hex(16))
        original = self.request(path, writer)
        self.request(path, reader, method="POST", body=body, status=403)
        with closing(sqlite3.connect(self.business)) as db, db:
            db.execute("""CREATE TRIGGER check_attachment BEFORE INSERT ON activity_records
                          WHEN NEW.resource='asset'
                          BEGIN SELECT RAISE(ABORT, '事务回滚测试'); END""")
        self.request(path, writer, method="POST", body=body, status=503)
        self.assertEqual(self.request(path, reader), original)
        self.assertEqual(self.request(log, reader)["items"], [])
        with closing(sqlite3.connect(self.business)) as db, db:
            db.execute("DROP TRIGGER check_attachment")
        receipt = self.request(path, writer, method="POST", body=body)
        self.assertEqual(self.request(path, writer, method="POST", body=body), receipt)
        self.request(path, writer, method="POST", body=dict(body, requestId=secrets.token_hex(16)), status=409)
        self.assertEqual(self.request(path, reader)["items"], [receipt])
        event, = self.request(log, reader)["items"]
        self.assertEqual((event["subjectId"], event["version"], event["action"], event["actorId"]),
                         ("S1-D1", 1, "追加设备台账资料", actor))
        for private in [body["name"], body["dataUrl"], receipt["requestId"], receipt["id"], receipt["sha256"]]:
            self.assertNotIn(private, json.dumps(event, ensure_ascii=False))

    def test_correction_has_one_metadata_record_and_preserves_original_actor(self):
        self.start()
        first, author = self.account("operator")
        second, editor = self.account("operator")
        reader, _ = self.account("manager")
        events = self.base + "equipment/events"
        report = dict(type="other", project="示例一部（虚构）", description="虚构标牌说明",
                      occurredAt="2025-11-30T23:59")
        original = self.request(events, first, method="POST", body=report)
        path = events + "/" + original["id"]
        correction = dict(version=1, reason="核对后补全虚构描述", description="虚构标牌文案",
                          foundAt="2025-12-01T00:01")
        self.request(path, reader, method="PUT", body=correction, status=403)
        updated = self.request(path, second, method="PUT", body=correction)
        self.assertEqual(updated["version"], 2)
        self.assertEqual(updated["history"][-1]["before"]["description"], report["description"])
        self.request(path, first, method="PUT", body=correction, status=409)
        self.assertEqual(updated["actions"], ["analyze"])
        self.assertEqual(self.request(path, reader), dict(updated, actions=[]))
        log = self.request(self.base + "activity?resource=event", reader)["items"]
        self.assertEqual([(r["action"], r["subjectId"], r["actorId"], r["version"]) for r in log],
                         [("更正不安全事件", original["id"], editor, 2),
                          ("登记不安全事件", original["id"], author, 1)])
        self.assertNotIn("虚构", json.dumps(log, ensure_ascii=False))

    def test_created_plan_and_status_changes_are_recorded_once(self):
        self.start()
        writer, operator = self.account("operator")
        reader, _ = self.account("manager")
        collection = self.base + "standards/plans"
        config = dict(workPlan="虚构站内周检", cycle="每周", enabled=False,
                      bindings=[dict(id="S1-STD1", version=1)], reason="虚构检查")
        body = dict(config, name="虚构新增方案")
        created = self.request(collection, writer, method="POST", body=body)
        self.request(collection, writer, method="POST", body=body, status=409)
        self.request(collection, reader, method="POST", body=body, status=403)
        subject = created["id"]
        task = dict(planId=subject, planVersion=1)
        self.request(self.base + "tasks", writer, method="POST", body=task, status=409)
        self.request(collection + "/" + subject, writer, method="PUT",
                     body=dict(config, version=1, enabled=True))
        saved = self.request(self.base + "tasks", writer, method="POST", body=dict(task, planVersion=2))
        events = self.request(self.base + "activity", reader)["items"]
        self.assertEqual([(e["resource"], e["subjectId"], e["version"]) for e in events],
                         [("task", saved["id"], 1), ("inspectionPlan", subject, 2),
                          ("inspectionPlan", subject, 1)])
        self.assertTrue(all(e["actorId"] == operator for e in events))
        self.assertNotIn(body["name"], json.dumps(events, ensure_ascii=False))

    def test_approval_dispatch_and_previews(self):
        self.start(local=False)

        def send(path, body=None, role="operator"):
            return self.request(self.base + path, method="POST" if body else "GET",
                                body=body, headers={"X-Demo-Role": role})

        production = "production/"
        plan = next(item for item in send("production")["plans"] if 11 in item["months"])
        fields = dict(planId=plan["id"], planVersion=plan["version"],
                      startDate="2026-11-03", endDate="2026-11-05")
        send(production + "dispatch", dict(preview=True, items=[fields]))
        self.assertEqual(send("activity", role="manager")["items"], [])
        body = dict(fields, requestId="demo-monthly", note="虚构计划")
        request = send(production + "requests", body)
        self.assertEqual(send(production + "requests", body), request)
        path = production + "requests/" + request["id"] + "/actions"
        approval = dict(action="approve", version=1, note="虚构复核")
        done = send(path, approval, "reviewer")
        self.assertEqual(send(path, approval, "reviewer"), done)
        batch = dict(preview=False, requestId="demo-direct",
                     items=[fields, dict(fields, startDate="2026-11-04")])
        direct = send(production + "dispatch", batch)
        self.assertEqual(send(production + "dispatch", batch), direct)
        events = list(reversed(send("activity", role="manager")["items"]))
        self.assertEqual([(e["resource"], e["subjectId"], e["version"]) for e in events],
                         [("request", request["id"], 1), ("request", request["id"], 2),
                          ("production", done["taskId"], 1)] +
                         [("production", row["id"], 1) for row in direct["tasks"]])
        self.assertTrue(all(item["actorId"] is None for item in events))
        self.assertEqual(events[2]["role"], "reviewer")
