"""两种身份模式下的真实回环下载，使用独立虚构站库。"""
from contextlib import closing
from http.client import HTTPConnection
from io import BytesIO
import unittest
from unittest.mock import patch
from zipfile import ZipFile

import server
import test_accounts_http
from modules import survey_reports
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
                conn.request("GET", "/api/stations/S1/" + download, headers=headers["manager"])
                response = conn.getresponse()
                package = response.read()
                self.assertEqual(response.status, 200)
                self.assertEqual(response.getheader("Content-Type"), "application/zip")
                self.assertIn('attachment; filename="survey-report.zip"', response.getheader("Content-Disposition"))
                self.assertEqual(int(response.getheader("Content-Length")), len(package))
                self.assertEqual(response.getheader("Cache-Control"), "no-store")
            with ZipFile(BytesIO(package)) as archive:
                self.assertIn(report["snapshot"], archive.read("index.html").decode())
                self.assertEqual(len([p for p in archive.namelist() if p.startswith("images/")]), 4)
            send("defects/" + item["defectId"] + "/actions", dict(version=1, action="start"))
            self.assertIn("刷新", send(download, role="manager", status=409)["error"])
            self.assertEqual(send(detail + q)["items"][0]["defect"]["version"], 2)
        finally:
            api.doCleanups()

    def test_authenticated_and_demo_downloads(self):
        # 集成路由由站点入口单独注册。独立测试时只在本进程临时挂入该模块。
        temporary = {} if "survey-reports" in server.REGISTRY else {"survey-reports": survey_reports}
        with patch.dict(server.REGISTRY, temporary), patch.object(server.Handler, "log_message", lambda *args: None):
            for local in (False, True):
                with self.subTest(local=local):
                    self.exercise(local)
