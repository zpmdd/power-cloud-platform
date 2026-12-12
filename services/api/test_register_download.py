"""用独立回环服务验证虚构设备台账附件。"""
import base64
import hashlib
import unittest
from contextlib import closing
from http.client import HTTPConnection
from urllib.parse import unquote
from uuid import uuid4

from identity import test_business
from modules.evidence.test_evidence import jpeg, png


class RegisterFilesTest(unittest.TestCase):
    setUp = test_business.BusinessTest.setUp
    service = test_business.BusinessTest.service
    request = test_business.BusinessTest.request

    def check_download(self, path, item, raw, extension):
        origin = "http://127.0.0.1:3100"
        headers = dict(self.headers["reviewer"], Origin=origin)
        with closing(HTTPConnection("127.0.0.1", self.port, timeout=5)) as connection:
            connection.request("GET", "/api" + path + "/" + item["id"], headers=headers)
            response = connection.getresponse()
            self.assertEqual(response.status, 200)
            self.assertEqual(response.read(), raw)
        self.assertEqual(response.headers.get_content_type(), item["mime"])
        self.assertEqual(response.getheader("Cache-Control"), "no-store")
        self.assertEqual(response.getheader("Access-Control-Allow-Origin"), origin)
        self.assertIn("Content-Digest", response.getheader("Access-Control-Expose-Headers"))
        checksum = hashlib.sha256(raw)
        self.assertEqual(item["sha256"], checksum.hexdigest())
        digest = base64.b64encode(checksum.digest()).decode("ascii")
        self.assertEqual(response.getheader("Content-Digest"), f"sha-256=:{digest}:")
        self.assertEqual(unquote(response.getheader("Content-Disposition")),
                         f"attachment; filename*=UTF-8''电力云平台-设备资料-{item['id']}.{extension}")

    def test_originals_survive_restart_and_cannot_cross_devices(self):
        path = "/stations/S1/assets/register/S1-D1/attachments"
        # 恰好达到单件上限，保留 BOM、中文及原始换行。
        text = "\ufeff虚构设备资料\r\n".encode().ljust(512 * 1024, b".")
        samples = [(text, "text/plain", "txt"), (png(), "image/png", "png"), (jpeg(), "image/jpeg", "jpg")]
        for demo in (True, False):
            with self.subTest(demo=demo), self.service(demo=demo):
                receipts = []
                for i, (raw, mime, ext) in enumerate(samples):
                    body = dict(name="示例设备." + ext, registerVersion=1, version=i, requestId=uuid4().hex,
                                dataUrl=f"data:{mime};base64," + base64.b64encode(raw).decode("ascii"))
                    self.request("reviewer", path, body, status=403)
                    item = self.request("operator", path, body)
                    receipts.append(item)
                    self.assertEqual((item["version"], item["size"], item["mime"]), (i + 1, len(raw), mime))
                    link = path + "/" + item["id"]
                    self.request("reviewer", link.replace("S1-D1", "S1-D2"), status=404)
                    self.request("operator", link.replace("/S1/", "/S2/"), status=403)
                    if not demo:
                        self.request("manager", link, status=403)
            with self.service(demo=demo):
                manifest = self.request("reviewer", path)
                self.assertEqual(manifest["items"], receipts)
                self.assertEqual((manifest["registerVersion"], manifest["version"]), (1, len(samples)))
                for item, (raw, _, ext) in zip(receipts, samples):
                    self.check_download(path, item, raw, ext)
