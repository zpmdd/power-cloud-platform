"""导出名称、文件内容和归档附件分别核对。"""
import base64
import hashlib
import unittest
from contextlib import closing
from http.client import HTTPConnection
from urllib.parse import unquote

import test_accounts_http
from server import content_disposition


class DownloadNameTest(unittest.TestCase):
    def test_export_preserves_ascii_fallback(self):
        header = content_disposition("S1-2026-11.csv", "text/csv")
        self.assertTrue(header.isascii())
        self.assertEqual(unquote(header), 'attachment; filename="S1-2026-11.csv"; '
                         "filename*=UTF-8''电力云平台-S1-2026-11.csv")

    def test_export_prefix_once(self):
        for name in ("巡检派单（虚构样表）.csv", "电力云平台-巡检派单（虚构样表）.csv"):
            header = content_disposition(name, "text/csv")
            self.assertTrue(header.isascii())
            self.assertEqual(unquote(header), "attachment; filename*=UTF-8''电力云平台-巡检派单（虚构样表）.csv")

    def test_original_filenames(self):
        self.assertEqual(content_disposition("demo.pdf", "application/pdf"), 'attachment; filename="demo.pdf"')
        name = "示例图（虚构）.png"
        self.assertEqual(unquote(content_disposition(name, "image/png")), "attachment; filename*=UTF-8''" + name)


class DownloadContentTest(unittest.TestCase):
    setUp = test_accounts_http.AccountServerTest.setUp
    start = test_accounts_http.AccountServerTest.start

    def test_csv_digest_includes_original_bom_and_line_breaks(self):
        self.start(local=False)
        for path in ("export?month=2026-11", "tickets/export?month=2026-11"):
            with self.subTest(path=path), closing(HTTPConnection("127.0.0.1", self.port, timeout=5)) as client:
                client.request("GET", "/api/stations/S1/" + path, headers={"Origin": "http://127.0.0.1:3100"})
                response = client.getresponse()
                self.assertEqual(response.status, 200)
                body = response.read()
                self.assertTrue(body.startswith(b"\xef\xbb\xbf"))
                self.assertTrue(body.endswith(b"\r\n"))
                digest = base64.b64encode(hashlib.sha256(body).digest()).decode("ascii")
                self.assertEqual(response.getheader("Content-Digest"), f"sha-256=:{digest}:")
                exposed = response.getheader("Access-Control-Expose-Headers")
                self.assertIn("Content-Digest", exposed)
                self.assertIn("Content-Disposition", exposed)
