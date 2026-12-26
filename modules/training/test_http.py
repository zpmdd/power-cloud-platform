"""在独立临时库和系统分配的回环端口上复验 HTTP 事务边界。"""
import base64
import csv
import hashlib
import io
import json
import sqlite3
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from urllib.parse import urlencode

import server
import test_accounts_http
from modules import activity, training
from modules.evidence.test_evidence import jpeg, png, upload


class QuietHandler(server.Handler):
    def log_message(self, *args):
        pass


class TrainingHTTPTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.database = Path(temp.name) / "test.sqlite"
        self.initialize()
        # 单独检出业务模块时也可运行。仅替换测试进程里的分发表。
        registry = patch.object(server, "REGISTRY", {"training": training})
        registry.start()
        self.addCleanup(registry.stop)
        httpd = ThreadingHTTPServer(("127.0.0.1", 0), QuietHandler)
        self.addCleanup(httpd.server_close)
        httpd.db_path = self.database
        self.address = httpd.server_address
        thread = threading.Thread(target=httpd.serve_forever, args=(0.02,), daemon=True)
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(httpd.shutdown)

    def initialize(self):
        with closing(sqlite3.connect(self.database)) as db, db:
            db.row_factory = sqlite3.Row
            training.initialize(db)
            activity.initialize(db)

    def http(self, tail, method="GET", data=None, role="operator", sid="S1"):
        with closing(HTTPConnection(*self.address, timeout=5)) as client:
            client.request(method, f"/api/stations/{sid}/training/{tail}",
                           None if data is None else json.dumps(data),
                           {"X-Demo-Role": role, "Content-Type": "application/json"})
            response = client.getresponse()
            payload = response.read().decode("utf-8-sig")
            if response.getheader("Content-Type").startswith("application/json"):
                payload = json.loads(payload)
            return response.status, payload

    def test_parallel_revision_single_winner_and_restart(self):
        body = dict(date="2026-10-31", project="虚构项目", title="虚构课堂", owner="虚构讲师",
                    content="签到复核", attendees=0)
        status, created = self.http("records", "POST", body)
        self.assertEqual(status, 200)
        path = "records/" + created["id"]
        barrier = threading.Barrier(2, timeout=5)

        def revise(count):
            barrier.wait()
            return self.http(path, "PUT", dict(body, version=1, attendees=count))

        with ThreadPoolExecutor(2) as pool:
            results = sorted(pool.map(revise, (2, 3)))
        self.assertEqual([status for status, _ in results], [200, 409])
        self.initialize()
        status, current = self.http(path, role="reviewer")
        self.assertEqual((status, current["version"], current["attendees"]),
                         (200, 2, results[0][1]["attendees"]))
        self.assertEqual([a["mime"] for a in current["attachments"]], ["image/svg+xml", "application/pdf"])
        self.assertEqual(self.http(path, role="manager", sid="S2")[0], 404)
        self.assertEqual(self.http(path, "PUT", body, role="manager")[0], 403)

    def test_parallel_void_has_one_history_entry_and_invalidates_export(self):
        path = "certificates/S1-C1"
        _, ledger = self.http("certificates")
        query = "?" + urlencode(dict(asOf=ledger["asOf"], snapshot=ledger["snapshot"], groupBy="person"))
        self.assertEqual(self.http("certificates/export" + query)[0], 200)
        scoped = "certificates/export" + query + "&includeScope=1"
        self.assertEqual(self.http(scoped)[0], 200)
        self.assertEqual(self.http(scoped, sid="S2")[0], 403)
        for value in ("", "0", "01", "+1", "1&includeScope=1"):
            self.assertEqual(self.http("certificates/export" + query + "&includeScope=" + value)[0], 400)
        for path_bad in ("certificates?", "certificates/export?", "certificates/export?groupBy=other&"):
            self.assertEqual(self.http(path_bad + "includeScope=1")[0], 400)
        barrier = threading.Barrier(2, timeout=5)

        def submit(reason):
            barrier.wait()
            return self.http(path + "/void", "POST", dict(version=1, reason=reason, confirm=True))

        with ThreadPoolExecutor(2) as pool:
            results = list(pool.map(submit, ("重复录入（虚构）", "资料变更（虚构）")))
        self.assertEqual(sorted(status for status, _ in results), [200, 409])
        winner = next(row for status, row in results if status == 200)
        self.initialize()
        self.assertEqual(self.http("certificates/export" + query)[0], 409)
        self.assertEqual(self.http(scoped)[0], 409)
        self.assertEqual(self.http("certificates")[1]["summary"]["total"], 4)
        history = self.http(path + "/history", role="manager")[1]
        self.assertEqual([row["action"] for row in history], ["void", "baseline"])
        self.assertEqual(history[0]["reason"], winner["voidReason"])
        self.assertEqual(self.http("certificates/voided", role="reviewer")[1], history[:1])

    def test_ledger_write_filter_and_export(self):
        body = dict(personId="DEMO-A", person="虚构讲师", department="虚构培训部", project="虚构项目",
                    category="虚构培训证", number="DEMO-A1", reviewDate="2026-12-01")
        self.assertEqual(self.http("certificates", "POST", body, role="reviewer")[0], 403)
        status, created = self.http("certificates", "POST", body)
        self.assertEqual(status, 200)
        path = "certificates/" + created["id"]
        status, changed = self.http(path, "PUT", dict(body, version=1, reviewDate="2026-12-08"))
        self.assertEqual((status, changed["version"]), (200, 2))
        query = "?" + urlencode(dict(person="讲师", asOf="2026-12-01", status="due"))
        status, data = self.http("certificates" + query, role="manager")
        self.assertEqual((status, data["summary"]["urgent"]), (200, 1))
        status, text = self.http("certificates/export" + query, role="manager")
        header, row = list(csv.reader(io.StringIO(text)))
        self.assertEqual((status, len(row)), (200, len(header)))
        self.assertEqual(row[6], data["certificates"][0]["number"])
        self.assertEqual(self.http("certificates/export" + query, sid="S2")[0], 403)


class TrainingProjectHTTPTests(unittest.TestCase):
    # 真实注册表、独立服务和临时身份库。只借用夹具，不重复执行身份模块用例。
    setUp = test_accounts_http.AccountServerTest.setUp
    start = test_accounts_http.AccountServerTest.start
    login = test_accounts_http.AccountServerTest.login
    request = test_accounts_http.AccountServerTest.request

    def connect(self, local):
        with patch.object(server, "Handler", QuietHandler):
            self.start(local=local)
        auth = {role: dict(token=self.login(role, sid)) if local else dict(headers={"X-Demo-Role": role})
                for role, sid in (("operator", "S1"), ("reviewer", "S1"), ("manager", "S2"))}

        def call(path, role="reviewer", status=200, **options):
            result = self.request(path, status=status, **auth[role], **options)
            if status >= 400:
                self.assertTrue(result["error"].strip())
            return result

        return call

    def check_photo_storage(self, local):
        call = self.connect(local)
        path = "stations/S1/training/records/S1-T1118"
        limit = 512 * 1024
        raw = png(limit)
        body = dict(version=1, photos=[upload(raw)] * 3)
        saved = call(path + "/photos", "operator", method="POST", body=body)
        self.assertEqual(call(path), saved)
        refs = saved["photos"]
        self.assertEqual(len({item["id"] for item in refs}), 3)
        self.assertEqual([(item["version"], item["position"], item["size"]) for item in refs],
                         [(2, n, limit) for n in (1, 2, 3)])
        target = refs[0]["id"]
        url = path + "/photos/" + target
        # 仅破坏临时业务库的一张图，连长度与摘要也一并改对时，仍须核对文件结构。
        digest = hashlib.sha256(raw).hexdigest()
        broken = [
            (b"", 0, hashlib.sha256(b"").hexdigest(), "image/png", "虚构.png"),
            ("缺失", limit, digest, "image/png", "虚构.png"),
            (raw, limit - 1, digest, "image/png", "虚构.png"),
            (raw, limit, "0" * 64, "image/png", "虚构.png"),
            (raw, limit, digest, "image/gif", "虚构.png"),
            (raw, limit, digest, "image/jpeg", "虚构.jpg"),
        ]
        for data, mime, name in ((png()[:-1], "image/png", "虚构.png"),
                                 (jpeg()[:-2], "image/jpeg", "虚构.jpg")):
            broken.append((data, len(data), hashlib.sha256(data).hexdigest(), mime, name))
        with closing(sqlite3.connect(self.business if local else self.demo)) as db:
            for values in broken:
                with db:
                    db.execute("UPDATE training_photos SET content=?,size=?,sha256=?,mime=?,name=? WHERE id=?",
                               values + (target,))
                self.assertIn("培训图片缺失或损坏", call(url, status=409)["error"])
            detail = call(path)
            self.assertEqual(detail["attachments"], saved["attachments"])
            self.assertEqual(detail["photos"][1:], refs[1:])
            with db:
                db.execute("DELETE FROM training_photos WHERE id=?", (target,))
            call(url, status=404)

    def test_photo_storage_with_demo_roles(self):
        self.check_photo_storage(local=False)

    def test_photo_storage_with_local_accounts(self):
        self.check_photo_storage(local=True)

    def check_filters(self, local):
        call = self.connect(local)
        base = "stations/S1/training/records"
        project = "虚构甲部"
        exact = base + "?" + urlencode(dict(month="2024-02", projectExact=project))
        partial = base + "?" + urlencode(dict(month="2024-02", project=project))
        other = exact.replace("/S1/", "/S2/")
        if local:
            self.request(exact, status=401)
            call(exact, "manager", 403)
        call(other, "operator", 403)
        call(other, "reviewer", 403)
        self.assertEqual(call(exact)["projects"], [])
        body = dict(date="2024-02-26", project=project, title="虚构交流", owner="虚构讲师",
                    content="虚构资料", attendees=3)
        call(base, status=403, method="POST", body=body)
        first = call(base, "operator", method="POST", body=body)
        planned = call(base, "operator", method="POST",
                       body=dict(body, date="2024-02-29", attendees=0, title="虚构待签到"))
        call(base, "operator", method="POST", body=dict(body, project=project + "二组", attendees=5))
        self.assertEqual(call(partial)["attendees"], 8)
        report = call(exact)
        self.assertEqual((report["records"], report["attendees"]), ([planned, first], 3))
        self.assertEqual(report["projects"], [project, project + "二组"])
        self.assertEqual(call(exact, "operator"), report)
        if not local:
            self.assertEqual(call(exact, "manager"), report)
        self.assertEqual(call(other, "manager")["projects"], [])
        keyword = "&" + urlencode(dict(keyword="交流"))
        self.assertEqual(call(exact + keyword)["records"], [first])
        self.assertEqual(call(partial + keyword)["attendees"], 8)
        call(exact + "&project=demo", status=400)
        edit = dict(body, version=1, project=project + "二组")
        path = base + "/" + first["id"]
        call(path, "operator", method="PUT", body=edit)
        call(path, "operator", 409, method="PUT", body=edit)
        self.assertEqual(call(exact)["records"], [planned])
        self.assertEqual(call(exact)["attendees"], 0)
        self.assertEqual(call(exact + keyword)["records"], [])
        self.assertEqual(call(partial)["attendees"], 8)

    def test_project_filters_with_demo_roles(self):
        self.check_filters(local=False)

    def test_project_filters_with_local_accounts(self):
        self.check_filters(local=True)

    def check_period(self, local):
        call = self.connect(local)
        base = "stations/S1/training/records"
        certificates = "stations/S1/training/certificates"
        call(certificates + "/S1-C1/void", "operator", method="POST",
             body=dict(version=1, confirm=True, reason="虚构复核样例"))
        evidence = [certificates + path for path in ("?asOf=2024-02-29", "/voided", "/S1-C1/history")]
        before = [call(path) for path in evidence]
        self.assertEqual((before[0]["summary"]["people"], len(before[1]), before[2][0]["action"]), (4, 1, "void"))

        fields = dict(project="虚构甲部", title="虚构月度培训", owner="虚构讲师")
        feb = dict(fields, date="2024-02-29", content="闰日交流", attendees=3)
        mar = dict(fields, date="2024-03-01", content="月初交流", attendees=5)
        first = call(base, "operator", method="POST", body=feb)
        second = call(base, "operator", method="POST", body=mar)
        call(base, "operator", method="POST", body=dict(mar, project="虚构甲部二组", attendees=7))
        scope = dict(dateFrom=feb["date"], dateTo=mar["date"], projectExact=fields["project"], title="月度")
        path = base + "?" + urlencode(scope)
        result = call(path)
        self.assertEqual((result["records"], result["attendees"]), ([second, first], 8))
        self.assertEqual(call(path, "operator"), result)
        self.assertEqual(call(path + "&" + urlencode(dict(content="月初", keyword="讲师")))["records"], [second])
        self.assertEqual(call(path + "&" + urlencode(dict(content="月度")))["records"], [])
        self.assertEqual(call(base + "?" + urlencode(dict(month="2024-02", keyword="闰日")))["records"], [first])
        call(base + "?dateFrom=2024-03-01&dateTo=2024-02-29", status=400)
        call(path + "&month=2024-02", status=400)
        other = path.replace("/S1/", "/S2/")
        call(other, "operator", 403)
        self.assertEqual(call(other, "manager")["records"], [])
        if local:
            call(path, "manager", 403)
        else:
            self.assertEqual(call(path, "manager"), result)

        pdfs = []
        for record in result["records"]:
            detail = call(base + "/" + record["id"])
            pdf = detail["attachments"][1]
            self.assertIn(record["id"], pdf["name"])
            text = dict(pair for page in pdf["pages"] for pair in page["fields"])
            self.assertIn(record["date"], text["培训日期"])
            self.assertEqual(text["培训内容"], record["content"])
            pdfs.append(base64.b64decode(pdf["base64"], validate=True))
            self.assertTrue(pdfs[-1].startswith(b"%PDF-"))
        self.assertNotEqual(*pdfs)
        edit = dict(mar, version=1, attendees=6)
        detail_path = base + "/" + second["id"]
        call(detail_path, status=403, method="PUT", body=edit)
        call(detail_path, "operator", method="PUT", body=edit)
        call(detail_path, "operator", 409, method="PUT", body=edit)
        self.assertEqual(call(path)["attendees"], 9)
        self.assertEqual([call(key) for key in evidence], before)

    def test_training_period_with_demo_roles(self):
        self.check_period(local=False)

    def test_training_period_with_local_accounts(self):
        self.check_period(local=True)

    def check_title(self, local):
        call = self.connect(local)
        base = "stations/S1/training/records"
        fields = dict(date="2024-02-29", project="虚构项目部", title="虚构专题 & 回顾",
                      owner="虚构讲师", content="虚构课堂", attendees=3)
        title, project = fields["title"], fields["project"]
        other = title + "续篇"
        first = call(base, "operator", method="POST", body=fields)
        march = dict(fields, date="2024-03-01", attendees=0)
        planned = call(base, "operator", method="POST", body=march)
        call(base, "operator", method="POST", body=dict(march, title=other, attendees=5))
        call(base, "operator", method="POST", body=dict(march, project=project + "二组", title="虚构组会"))
        period = dict(dateFrom=fields["date"], dateTo=march["date"], projectExact=project)
        query = dict(period, titleExact=title, title="专题", content="课堂", keyword="讲师")
        path = base + "?" + urlencode(query)
        report = call(path)
        self.assertEqual(report["titles"], [title, other])
        self.assertEqual((report["records"], report["attendees"]), ([planned, first], 3))
        self.assertEqual(call(path, "operator"), report)
        self.assertEqual(call(base + "?" + urlencode(dict(period, title=title)))["attendees"], 8)
        day = dict(period, dateTo=fields["date"])
        self.assertEqual(call(base + "?" + urlencode(day))["titles"], [title])
        self.assertEqual(call(base + "?month=2024-04")["titles"], [])
        self.assertEqual(call(path.replace("/S1/", "/S2/"), "manager")["titles"], [])
        # 两站同日均有样例培训，额外写入的全称只在本站候选中出现。
        date = "2026-11-06"
        unique = call(base, "operator", method="POST", body=dict(fields, date=date))
        single = base + "?" + urlencode(dict(dateFrom=date, dateTo=date, titleExact=title))
        station = call(single)
        second = call(single.replace("/S1/", "/S2/"), "manager")
        self.assertEqual(station["records"], [unique])
        self.assertTrue(second["titles"])
        self.assertNotIn(title, second["titles"])
        self.assertEqual(second["records"], [])
        self.assertEqual(call(single), station)
        download = base + "/export?" + urlencode(dict(query, snapshot=report["snapshot"]))
        contents = call(download)
        rows = list(csv.DictReader(io.StringIO(contents)))
        self.assertEqual([r["记录编号"] for r in rows], [planned["id"], first["id"]])
        self.assertEqual([r["状态"] for r in rows], ["待签到", "待评估"])
        self.assertEqual(sum(int(r["签到人数"]) for r in rows), report["attendees"])
        for row, record in zip(rows, report["records"]):
            detail = call(base + "/" + record["id"])
            self.assertEqual({k: detail[k] for k in record}, record)
            self.assertEqual([row[k] for k in ("培训日期", "培训项目", "项目部", "培训内容", "版本")],
                             [record["date"], title, project, record["content"], str(record["version"])])
        self.assertEqual(call(download, "operator"), contents)
        foreign = download.replace("/S1/", "/S2/")
        call(foreign, "operator", 403)
        call(foreign, "reviewer", 403)
        call(foreign, "manager", 409)
        if local:
            self.request(download, status=401)
            call(download, "manager", 403)
        else:
            self.assertEqual(call(download, "manager"), contents)
        change = dict(fields, version=1, title=other)
        url = base + "/" + first["id"]
        call(url, status=403, method="PUT", body=change)
        call(url, "operator", method="PUT", body=change)
        call(url, "operator", 409, method="PUT", body=change)
        call(download, status=409)
        revised = call(path)
        self.assertEqual((revised["records"], revised["attendees"]), ([planned], 0))
        self.assertEqual(call(base + "?" + urlencode(day))["titles"], [other])
        fresh = call(base + "/export?" + urlencode(dict(query, snapshot=revised["snapshot"])))
        self.assertEqual(list(csv.DictReader(io.StringIO(fresh))), rows[:1])

    def test_training_title_and_export_with_demo_roles(self):
        self.check_title(local=False)

    def test_training_title_and_export_with_local_accounts(self):
        self.check_title(local=True)


if __name__ == "__main__":
    unittest.main()
