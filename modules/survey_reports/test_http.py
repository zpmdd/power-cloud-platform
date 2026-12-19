"""两种身份模式下的真实回环下载，使用独立虚构站库。"""
from base64 import b64encode
from contextlib import closing
from hashlib import sha256
from http.client import HTTPConnection
from io import BytesIO
import json
import unittest
from unittest.mock import patch
from urllib.parse import quote
from zipfile import ZipFile

import server
import test_accounts_http
from modules.imagery.test_imagery import step, submit


class SurveyHTTPTest(unittest.TestCase):
    def exercise(self, local):
        api = test_accounts_http.AccountServerTest()
        api.setUp()
        try:
            api.start(local)
            roles = ("operator", "reviewer", "manager")
            headers = {r: ({"Authorization": "Bearer " + api.login(r, "S1")} if local else {"X-Demo-Role": r})
                       for r in roles}
            def send(path, body=None, role="operator", status=200, sid="S1"):
                return api.request(f"stations/{sid}/" + path, method="GET" if body is None else "POST",
                                   headers=headers[role], body=body, status=status)

            path = submit(send)
            item = send(path + "/actions", step(4, "approve"), "reviewer")
            root = "survey-reports"
            detail = root + "/tasks/" + item["taskId"]
            q = "?finding=abnormal&status=approved"
            report = send(detail + q, role="manager")
            for role in roles:
                self.assertEqual(send(detail + q, role=role), report)
            self.assertEqual(report["items"][0]["defectId"], item["defectId"])
            download = detail + "/export" + q + "&snapshot=" + report["snapshot"]
            for other in (root, detail, download):
                send(other, role="operator", sid="S2", status=403)
                if local:
                    send(other, role="manager", sid="S2", status=403)
            if not local:
                self.assertFalse(send(root, role="manager", sid="S2")["items"])
                send(detail, role="manager", sid="S2", status=404)
            send(root, {}, status=405)
            with closing(HTTPConnection("127.0.0.1", api.port, timeout=10)) as conn:
                conn.request("GET", "/api/stations/S1/" + detail + q, headers=headers["manager"])
                response = conn.getresponse()
                self.assertEqual(response.status, 200)
                encoded = response.read()
                self.assertEqual(encoded, json.dumps(report).encode())
                self.assertEqual(int(response.getheader("Content-Length")), len(encoded))
                conn.request("GET", "/api/stations/S1/" + download, headers=headers["manager"])
                response = conn.getresponse()
                package = response.read()
                self.assertEqual(response.status, 200)
                self.assertEqual(response.getheader("Content-Type"), "application/zip")
                disposition = response.getheader("Content-Disposition")
                self.assertIn('attachment; filename="survey-report.zip"', disposition)
                self.assertIn("filename*=UTF-8''" + quote("电力云平台-survey-report.zip"), disposition)
                digest = b64encode(sha256(package).digest()).decode("ascii")
                self.assertEqual(response.getheader("Content-Digest"), f"sha-256=:{digest}:")
                self.assertEqual(int(response.getheader("Content-Length")), len(package))
                self.assertEqual(response.getheader("Cache-Control"), "no-store")
            with ZipFile(BytesIO(package)) as archive:
                self.assertEqual(archive.comment, report["snapshot"].encode("ascii"))
                self.assertIn(report["snapshot"], archive.read("index.html").decode())
                self.assertEqual(len([p for p in archive.namelist() if p.startswith("images/")]), 4)
            send("defects/" + item["defectId"] + "/actions", dict(version=1, action="start"))
            self.assertIn("刷新", send(download, role="manager", status=409)["error"])
            self.assertEqual(send(detail + q)["items"][0]["defect"]["version"], 2)
        finally:
            api.doCleanups()

    def test_authenticated_and_demo_downloads(self):
        with patch.object(server.Handler, "log_message", lambda *args: None):
            for local in (False, True):
                with self.subTest(local=local):
                    self.exercise(local)
