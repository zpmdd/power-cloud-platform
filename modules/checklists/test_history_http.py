"""在临时业务库通过真实 HTTP 回查虚构的月检快照、筛选与导出。"""
import csv
import io
import json
import secrets
import unittest
from contextlib import closing
from http.client import HTTPConnection
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
from urllib.parse import urlencode

import server
from identity import create_account


class SilentHandler(server.Handler):
    def log_message(self, *args):
        pass


class ChecklistHistoryHttpTests(unittest.TestCase):
    def start(self, accounts=False):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        identity = root / "identity.sqlite" if accounts else None
        self.http = server.create_server(root / "data.sqlite", accounts_path=identity)
        self.http.RequestHandlerClass = SilentHandler
        worker = Thread(target=self.http.serve_forever, args=(0.05,), daemon=True)
        worker.start()
        self.addCleanup(self.http.server_close)
        self.addCleanup(worker.join)
        self.addCleanup(self.http.shutdown)
        self.headers = {}
        for role in ("operator", "reviewer", "manager"):
            if not accounts:
                self.headers[role] = {"X-Demo-Role": role}
                continue
            self.login(identity, role, role, ["S1", "S2"] if role == "manager" else ["S1"])
        if accounts:
            self.login(identity, "limited", "manager", ["S2"])

    def login(self, identity, label, role, stations):
        credentials = dict(username=secrets.token_hex(10), password=secrets.token_urlsafe(24))
        create_account(identity, **credentials, role=role, stations=stations)
        token = self.request("/api/login", credentials, role=None)["token"]
        self.headers[label] = {"Authorization": "Bearer " + token}

    def request(self, path, body=None, *, role="operator", site="S1", status=200):
        url = path if role is None else f"/api/stations/{site}/checklists/{path}"
        method = "GET" if body is None else "PUT" if role and path.count("/") == 1 else "POST"
        data = json.dumps(body).encode() if body is not None else None
        headers = {"Content-Type": "application/json", **self.headers.get(role, {})}
        with closing(HTTPConnection(*self.http.server_address, timeout=5)) as conn:
            conn.request(method, url, data, headers)
            response = conn.getresponse()
            self.assertEqual(response.status, status, (method, path, role))
            if response.headers.get_content_type() == "text/csv":
                raw = response.read()
                self.assertTrue(raw.startswith(b"\xef\xbb\xbf"))
                return list(csv.DictReader(io.StringIO(raw.decode("utf-8-sig"), newline="")))
            result = json.load(response)
            if status >= 400:
                self.assertTrue(result["error"].strip())
            return result

    def revise(self, kind, obj, **changes):
        body = {key: obj[key] for key in ("name", "enabled", "categoryId", "version") if key in obj}
        return self.request(kind + "/" + obj["id"], {**body, **changes})

    def test_demo_history(self):
        self.start()
        self.compare_months()

    def test_account_history(self):
        self.start(accounts=True)
        self.compare_months()
        self.request("history", role="limited", status=403)
        self.request("export", role="limited", status=403)
        self.request("export?snapshot=" + self.request("history")["snapshot"], role="limited", status=403)
        self.assertEqual(self.request("history", role="limited", site="S2")["stationId"], "S2")

    def test_stage_filtered_history_and_export(self):
        for accounts in (False, True):
            with self.subTest(accounts=accounts):
                self.start(accounts=accounts)
                form = self.request("form?month=2026-10")
                review = "reports/" + form["id"] + "/review"
                query = "?month=2026-10&itemId=S1-CKI2&reviewStatus="
                initial = self.request("history" + query + "pending")
                download = "export" + query + "pending&snapshot=" + initial["snapshot"]
                csv_rows = self.request(download, role="manager")
                self.assertEqual(len(csv_rows), 1)
                self.assertEqual(csv_rows[0]["项目编号"], "S1-CKI2")
                self.request(download, site="S2", status=403)
                self.request(download, site="S2", role="manager", status=409)
                if accounts:
                    self.request(download, role="limited", status=403)
                for n, (action, role, stage) in enumerate((
                    ("return", "reviewer", "returned"), ("supplement", "operator", "pending"),
                    ("confirm", "reviewer", "confirmed")
                )):
                    self.request(review, dict(action=action, requestId=secrets.token_hex(16), version=n,
                                              reportVersion=form["version"], sourceDigest=form["review"]["sourceDigest"],
                                              note="虚构复核说明"), role=role)
                    current = self.request("history" + query + stage, role="manager")
                    self.assertEqual(current["reports"][0]["review"]["version"], n + 1)
                    self.assertEqual(current["summary"]["total"], 1)
                    self.request(download, status=409)
                    self.assertEqual(self.request("export" + query + stage + "&snapshot=" + current["snapshot"]), csv_rows)

    def compare_months(self):
        get = self.request
        first, second = get("categories")
        item = get("items")[0]
        form = get("form?month=2026-11")
        key = "itemId=" + item["id"]
        before = get("history?" + key, role="reviewer")
        pinned = "export?" + key + "&snapshot=" + before["snapshot"]
        october = key + "&month=2026-10"
        fixed = "export?" + october + "&snapshot=" + get("history?" + october)["snapshot"]
        single = "reports/" + before["reports"][0]["id"] + "/export"
        frozen = get(single)
        original = get(pinned, role="manager")
        self.assertEqual(original, get(fixed))
        self.assertEqual(original, get("export?" + key))
        get(pinned, role="manager", site="S2", status=409)
        get(pinned, site="S2", status=403)
        get(pinned + "&snapshot=" + before["snapshot"], status=400)
        get("export?snapshot=", status=400)
        answer = dict(id=item["id"], result="issue", note='示例 ABC,"缺页"\n待核对（虚构）')
        draft = get("reports", dict(month=form["month"], templateVersion=form["templateVersion"],
                                    action="save", answers=[answer]))
        path = "reports/" + draft["id"]
        self.assertEqual(get(pinned), original)
        history = get("history?status=draft&" + key)
        self.assertEqual(history["reports"][0]["matchingItems"], draft["items"][:1])
        self.assertEqual(history["summary"]["reportCount"], 0)
        get("export?status=draft&" + key, status=409)
        get(path + "/export", status=409)

        first = self.revise("categories", first, name="归档新版（虚构）", enabled=False)
        moved = self.revise("items", item, categoryId=second["id"], name="目录 ABC（虚构）", enabled=False)
        self.assertNotIn(item["id"], [r["id"] for r in get("form?month=2026-12")["items"]])
        self.assertEqual(get("history?q=abc")["reports"], [])  # 备注与现行目录均不参与匹配。
        second = self.revise("categories", second, enabled=False)
        empty = get("form?month=2026-12")
        self.assertEqual((empty["status"], empty["id"], empty["items"]), ("pending", None, []))
        get("reports", dict(month=empty["month"], templateVersion=empty["templateVersion"],
                            action="save", answers=[]), status=409)
        self.assertEqual(get("history?month=2026-12")["reports"], [])
        get("export?month=2026-12", status=404)
        self.assertEqual(get(path), draft)

        self.revise("categories", first, enabled=True)
        self.revise("categories", second, enabled=True)
        self.revise("items", moved, enabled=True)
        remaining = [dict(id=r["id"], result="ok", note="") for r in draft["items"][1:]]
        finish = dict(version=draft["version"], action="submit", answers=remaining)
        get(path, {**finish, "version": 99}, status=409)
        submitted = get(path, finish)
        self.assertIn("刷新", get(pinned, role="reviewer", status=409)["error"])
        self.assertEqual(get(fixed), original)
        self.assertEqual(get(single), frozen)
        refreshed = get("history?" + key, role="reviewer")
        current = get("export?" + key + "&snapshot=" + refreshed["snapshot"], role="reviewer")
        self.assertEqual([r["年月"] for r in current], ["2026-11", "2026-10"])
        self.assertEqual(current, get("export?" + key, role="manager"))
        self.assertEqual(current[0]["备注"], answer["note"])
        self.assertEqual(submitted["items"][0], draft["items"][0])
        get(path, dict(version=submitted["version"], action="save", answers=[]), status=409)
        self.assertEqual(get(path), submitted)
        new = get("form?month=2026-12")
        december = get("reports", dict(month=new["month"], templateVersion=new["templateVersion"],
                                       action="submit", answers=[dict(id=i["id"], result="ok", note="")
                                                                 for i in new["items"]]))

        reports = get("history?" + key, role="reviewer")["reports"]
        self.assertEqual([r["month"] for r in reports], ["2026-12", "2026-11", "2026-10"])
        self.assertEqual([r["matchingItems"][0]["result"] for r in reports], ["ok", "issue", "ok"])
        self.assertEqual([r["matchingItems"][0]["name"] for r in reports], [moved["name"], item["name"], item["name"]])
        for report in reports:
            original = get("reports/" + report["id"])
            self.assertEqual(report["matchingItems"], [r for r in original["items"] if r["id"] == item["id"]])
        self.assertEqual(get("reports?q=abc")[0]["id"], december["id"])
        self.assertEqual(get("history?q=abc")["options"]["months"], ["2026-12"])
        self.assertEqual(get("export?q=abc")[0]["检查项目"], moved["name"])
        old_query = urlencode(dict(q="资料归档", categoryId=first["id"], itemId=item["id"],
                                    project=draft["project"], status="submitted"))
        selected = get("history?" + old_query, role="manager")
        self.assertEqual(selected["options"]["months"], ["2026-11", "2026-10"])
        self.assertEqual((selected["summary"]["total"], selected["summary"]["issues"]), (2, 1))
        exported = get("export?" + old_query, role="reviewer")
        self.assertEqual([r["年月"] for r in exported], selected["options"]["months"])
        self.assertEqual(exported[0]["备注"], answer["note"])
        self.assertEqual(exported[0]["检查类别"], "资料归档")
        self.assertEqual(exported[0]["检查结果"], "异常")
        self.assertEqual(get(path + "/export")[0], exported[0])
        self.assertEqual(len(get(path + "/export")), submitted["total"])
        self.assertEqual(get("history?" + old_query, role="manager", site="S2")["reports"], [])
        get(path + "/export", role="manager", site="S2", status=404)
        get("history?q=abc", site="S2", status=403)
        for role in ("manager", "reviewer"):
            get(path, finish, role=role, status=403)
