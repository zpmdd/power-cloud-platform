"""在本机临时业务库核对站内操作记录与业务操作的一一对应关系。"""
import json
import secrets
import sqlite3
import unittest
from contextlib import closing

import test_accounts_http
from identity import create_account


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
