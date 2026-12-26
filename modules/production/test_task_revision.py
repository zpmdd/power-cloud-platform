"""通过独立回环 HTTP 核对虚构生产工单。两份合法同版历史不得混写。"""
import json
import sqlite3
import unittest
from contextlib import closing
from copy import deepcopy
from hashlib import sha256
from threading import Thread
from unittest.mock import patch

import server
import test_accounts_http
from domain import _snapshot_digest
from modules import production
from modules.evidence.test_evidence import png, upload


class TaskRevisionTest(unittest.TestCase):
    request = test_accounts_http.AccountServerTest.request
    login = test_accounts_http.AccountServerTest.login

    def setUp(self):
        test_accounts_http.AccountServerTest.setUp(self)
        quiet = patch.object(server.Handler, "log_message", lambda *args: None)
        quiet.start()
        self.addCleanup(quiet.stop)
        self.tokens = {}

    def start(self, signed=False):
        self.http = server.create_server(self.business, accounts_path=self.accounts if signed else None)
        self.port = self.http.server_port
        worker = Thread(target=self.http.serve_forever, args=(0.02,))
        worker.start()
        self.addCleanup(self.http.server_close)
        self.addCleanup(worker.join)
        self.addCleanup(self.http.shutdown)
        if signed:
            self.tokens = {role: self.login(role, "S1") for role in ("operator", "reviewer", "manager")}

    def call(self, path, body=None, role="operator", status=200, *, method=None, sid="S1"):
        resource = f"stations/{sid}/production" + ("/" + path if path else "")
        result = self.request(resource, self.tokens.get(role), body=body, status=status,
                              method=method or ("POST" if body else "GET"),
                              headers={} if self.tokens else {"X-Demo-Role": role})
        if status != 200:
            self.assertTrue(result["error"])
        return result

    def state(self):
        with closing(sqlite3.connect(self.http.db_path.as_uri() + "?mode=ro", uri=True)) as db:
            return {table: db.execute(f"SELECT * FROM {table} ORDER BY rowid").fetchall()
                    for table in ("production_tasks", "production_photos", "production_photo_refs",
                                  "production_dispatch_requests", "activity_records")}

    def check_task(self, row):
        raw = row.copy()
        revision = raw.pop("taskRevision")
        self.assertEqual(revision, _snapshot_digest(raw))
        self.assertEqual(self.call("tasks/" + row["id"], role="reviewer"), row)
        self.assertIn(row, self.call("tasks"))
        self.assertIn(row, self.call("")["tasks"])
        self.assertNotIn("taskRevision", repr(self.state()))
        return raw

    def test_same_version_other_history(self):
        self.start()
        with patch.object(production, "now", return_value="2026-11-15T10:00:00+08:00"):
            for old_photo in (False, True):
                with self.subTest(old_photo=old_photo):
                    self.check_replicas(old_photo)

    def check_replicas(self, old_photo):
        self.http.db_path = self.business
        first = self.call("tasks", dict(planId="S1-PP1", startDate="2026-11-14", endDate="2026-11-24"))
        self.check_task(first)
        path = "tasks/" + first["id"]
        replica = self.business.with_suffix(".photos" if old_photo else ".notes")
        with closing(sqlite3.connect(self.business)) as source, closing(sqlite3.connect(replica)) as target:
            source.backup(target)

        def submit_to(file, side):
            self.http.db_path = file
            body = dict(action="submit", version=1, note="虚构首报", itemResults={"summary": "虚构原答案"},
                        taskRevision=first["taskRevision"])
            if old_photo:
                body["photos"] = [upload(png(348, pixels=bytes([0, 1, 2, side])))]
            sent = self.call(path + ("/submissions" if old_photo else "/actions"), body)
            self.check_task(sent)
            note = "虚构甲退回补正" if old_photo or not side else "虚构乙退回补正"
            return self.call(path + "/actions", dict(action="return", version=2, note=note,
                                                       taskRevision=sent["taskRevision"]), "reviewer")

        left = submit_to(self.business, 0)
        original = self.check_task(left)
        right = submit_to(replica, 1)
        other = deepcopy(self.check_task(right))
        self.assertNotEqual(left["taskRevision"], right["taskRevision"])
        if old_photo:
            for key in ("id", "sha256"):
                ref = other["history"][1]["photos"][0]
                self.assertNotEqual(ref[key], original["history"][1]["photos"][0][key])
                ref[key] = original["history"][1]["photos"][0][key]
        else:
            other["history"][2]["note"] = original["history"][2]["note"]
        self.assertEqual(other, original)

        before = self.state()
        image = png(348, pixels=b"\0\x04\x05\x06")
        body = dict(action="submit", version=3, note="虚构甲补报", itemResults={"summary": "虚构甲实填"},
                    taskRevision=left["taskRevision"])
        with patch.object(production.photos, "save", side_effect=AssertionError("冲突前不保存照片")), \
                patch.object(production, "_save_task", side_effect=AssertionError("冲突前不保存工单")):
            for suffix, payload in (("/actions", body), ("/submissions", dict(body, photos=[upload(image)]))):
                with self.subTest(route=suffix):
                    self.assertIn("内容已变更", self.call(path + suffix, payload, status=409)["error"])
                    self.assertEqual(before, self.state())
                    self.assertEqual(self.call(path), right)
        self.http.db_path = self.business
        self.assertEqual(self.call(path), left)
        if old_photo:
            saved = self.call(path + "/submissions", dict(body, photos=[upload(image)]))
            self.assertEqual(saved["history"][-1]["photos"][0]["sha256"], sha256(image).hexdigest())
        else:
            saved = self.call(path + "/actions", body)
        self.assertEqual(saved["version"], 4)
        self.assertEqual(saved["history"][:-1], left["history"])
        self.check_task(saved)

    def test_schedule_submit_and_individual_review(self):
        self.start(signed=True)
        order = dict(planId="S1-PP1", requestId="fictional-retry")
        task = self.call("tasks", order)
        self.check_task(task)
        path = "tasks/" + task["id"]
        url = path + "/actions"
        change = dict(startDate="2026-11-30", endDate="2026-12-01", version=1, reason="虚构调期")
        body = dict(action="submit", version=1, note="虚构填报")
        before = self.state()
        for value in (None, "", 1, False, [], {}, "a"*63, "A"*64, "f"*65, "0"*64+"\n"):
            self.call(path, dict(change, taskRevision=value), status=400, method="PUT")
            self.call(url, dict(body, taskRevision=value), status=400)
            self.call(path + "/submissions", dict(body, photos=[upload(png())], taskRevision=value), status=400)
        self.call(path, dict(change, taskRevision="a"*64), status=409, method="PUT")
        self.call(url, dict(body, taskRevision="a"*64), "manager", 403)
        self.call(url, dict(body, taskRevision="a"*64), sid="S2", status=403)
        self.assertEqual(self.state(), before)
        moved = self.call(path, dict(change, taskRevision=task["taskRevision"]), method="PUT")
        self.check_task(moved)
        self.assertEqual(self.call("tasks", order), task)
        self.call(url, dict(body, taskRevision=moved["taskRevision"]), status=409)
        submitted = self.call(url, dict(body, version=2, taskRevision=moved["taskRevision"]))
        self.check_task(submitted)
        review = dict(version=3, action="archive")
        self.call(url, dict(review, taskRevision=moved["taskRevision"]), "reviewer", 409)
        self.assertEqual(self.call(path), submitted)
        done = self.call(url, dict(review, taskRevision=submitted["taskRevision"]), "reviewer")
        self.assertEqual(done["status"], "archived")
        self.assertNotIn("taskRevision", done)
        self.assertEqual(self.call(path), done)
        self.assertEqual(self.call("tasks", order), task)

    def test_batch_preflight_and_legacy_items(self):
        self.start()
        items = []
        for _ in range(2):
            initial = self.call("tasks", dict(planId="S1-PP1"))
            row = self.call("tasks/" + initial["id"] + "/actions", dict(action="submit", version=1, note="虚构结果"))
            self.check_task(row)
            items.append({k: row[k] for k in ("id", "version", "taskRevision")})
        before = self.state()
        batch = dict(action="return", note="虚构退回", items=items)
        self.call("review", dict(batch, taskRevision=items[0]["taskRevision"]), "reviewer", 400)
        with patch.object(production, "_save_task", side_effect=AssertionError("整批通过后才能写入")):
            for value, status in ((None, 400), ("X"*64, 400), (items[0]["taskRevision"], 409)):
                changed = [items[0], dict(items[1], taskRevision=value)]
                result = self.call("review", dict(batch, items=changed), "reviewer", status)
                self.assertIn("第 2 项", result["error"])
                self.assertEqual(self.state(), before)
        del items[0]["taskRevision"]
        returned = self.call("review", batch, "reviewer")["tasks"]
        self.assertEqual([r["id"] for r in returned], [t["id"] for t in items])
        for row in returned:
            self.assertEqual((row["status"], row["version"]), ("returned", 3))
            self.check_task(row)

    def test_frozen_project_receipt_and_current_tasks(self):
        self.start()
        headers = {"X-Demo-Role": "operator"}
        site = self.request("stations/S1/sites/trials", method="POST", headers=headers, body=dict(
            name="纸鸢甲", projectMode="shared", capacityMW=2, requestId="fixture-station-01"))
        path = "production/dispatch"
        draft = dict(preview=True, projectId="PROJECT-S1", items=[
            dict(stationId=sid, planId=sid + "-PP1", planVersion=1,
                 startDate="2026-11-10", endDate="2026-11-15") for sid in ("S1", site["stationId"])])
        preview = self.request(path, method="POST", headers=headers, body=draft)
        self.assertEqual(preview["snapshot"], _snapshot_digest([draft["projectId"], preview["tasks"]]))
        order = dict(draft, preview=False, snapshot=preview["snapshot"], requestId="fictional-cross-dispatch")
        receipt = self.request(path, method="POST", headers=headers, body=order)
        self.assertEqual(receipt["snapshot"], preview["snapshot"])
        self.assertNotIn("taskRevision", repr(receipt))
        self.assertEqual([t["stationId"] for t in receipt["tasks"]], ["S1", site["stationId"]])
        for i, raw in enumerate(receipt["tasks"], 1):
            self.assertEqual(dict(raw, id=f"preview-{i}", version=0, history=[]), preview["tasks"][i-1])
            current = dict(raw, taskRevision=_snapshot_digest(raw))
            self.assertEqual(self.call("tasks", sid=raw["stationId"]), [current])
            self.assertEqual(self.call("tasks/" + raw["id"], sid=raw["stationId"]), current)
        first = receipt["tasks"][0]
        updated = self.call("tasks/" + first["id"], dict(
            version=1, taskRevision=_snapshot_digest(first), reason="虚构调期",
            startDate="2026-11-14", endDate="2026-11-24"), method="PUT")
        self.check_task(updated)
        self.assertEqual(self.request(path + "/" + order["requestId"], headers=headers), receipt)
        self.assertEqual(self.request(path, method="POST", headers=headers, body=order), receipt)
        with closing(sqlite3.connect(self.business)) as db:
            rows = db.execute("SELECT receipt FROM production_project_batches").fetchall()
            self.assertEqual([json.loads(r[0]) for r in rows], [receipt])
