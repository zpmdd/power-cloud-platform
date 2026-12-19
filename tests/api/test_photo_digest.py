"""在独立本机 HTTP 服务上核对虚构巡检照片、消缺附图及原有下载响应。"""
import base64
import hashlib
import json
import secrets
import unittest
from contextlib import closing
from http.client import HTTPConnection
from urllib.parse import unquote

if __package__:
    from . import test_asset_register, test_defect_photos
else:
    import test_asset_register
    import test_defect_photos

from identity import create_account, test_business
from modules.evidence.test_evidence import jpeg, png, upload


STATION = "/stations/S1"
ADMIN = "http://127.0.0.1:3100"


class PhotoDigestTest(unittest.TestCase):
    setUp = test_business.BusinessTest.setUp
    service = test_business.BusinessTest.service
    request = test_business.BusinessTest.request

    def observer(self, demo):
        if demo:
            return "manager"
        # 夹具中的管理者只读二站。另建可读两站的临时管理者，对照同一文件。
        fields = dict(username=secrets.token_hex(12), password=secrets.token_urlsafe(32))
        create_account(self.accounts, **fields, role="manager", stations=["S1", "S2"])
        account = self.request(None, "/login", fields)
        self.assertEqual((account["role"], account["stations"]), ("manager", ["S1", "S2"]))
        self.headers["both"] = {"Authorization": "Bearer " + account["token"]}
        return "both"

    def read(self, role, path, status=200, origin=ADMIN):
        headers = dict(self.headers[role], Origin=origin)
        with closing(HTTPConnection("127.0.0.1", self.port, timeout=5)) as client:
            client.request("GET", "/api" + path, headers=headers)
            response = client.getresponse()
            raw = response.read()
        self.assertEqual(response.status, status, path)
        self.assertEqual(response.headers["Content-Length"], str(len(raw)))
        self.assertEqual(response.headers["Cache-Control"], "no-store")
        self.assertEqual(response.headers["Access-Control-Allow-Origin"], origin)
        if status != 200:
            self.assertEqual(response.headers.get_content_type(), "application/json")
            self.assertTrue(json.loads(raw)["error"].strip())
            self.assertNotIn("Content-Digest", response.headers)
            self.assertNotIn("Content-Disposition", response.headers)
        return response.headers, raw

    def check_file(self, role, path, mime, disposition, expected, origin=ADMIN):
        headers, raw = self.read(role, path, origin=origin)
        self.assertEqual(raw, expected)
        self.assertEqual(headers["Content-Type"], mime)
        self.assertEqual(unquote(headers["Content-Disposition"]), disposition)
        exposed = {key.strip().lower() for key in headers["Access-Control-Expose-Headers"].split(",")}
        self.assertTrue({"content-digest", "content-disposition"} <= exposed)
        digest = base64.b64encode(hashlib.sha256(raw).digest()).decode("ascii")
        self.assertEqual(headers.get_all("Content-Digest"), [f"sha-256=:{digest}:"])

    def attach(self, inspection, pictures):
        if inspection:
            base = STATION + "/tasks"
            item = self.request("operator", base, dict(planId="S1-P1"))
            prefix = f"{STATION}/evidence/{item['id']}/"
        else:
            base = test_defect_photos.DEFECTS
            item = self.request("operator", base, test_defect_photos.REPORT)
            prefix = f"{base}/{item['id']}/photos/"
        path = f"{base}/{item['id']}/actions"
        if not inspection:
            item = self.request("operator", path, dict(action="start", version=item["version"], note="虚构开始"))
        body = dict(action="submit" if inspection else "progress", version=item["version"],
                    note="虚构色块", photos=pictures)
        saved = self.request("operator", path, body)
        self.request("operator", path, body, 409)
        refs = saved["history"][-1]["photos"]
        if inspection:
            self.assertEqual(saved["photos"], refs)
        return prefix, refs

    def check_photos(self, inspection, reader, pad):
        # 两张同名、同尺寸、同字节数的虚构色块。每个摘要都应来自对应的实际文件。
        files = [("png", png(size=128)), ("png", png(size=128, pixels=b"\0\xab\x29\x13")), ("jpeg", jpeg())]
        self.assertEqual(len(files[0][1]), len(files[1][1]))
        self.assertNotEqual(files[0][1], files[1][1])
        pictures = [upload(raw, kind) for kind, raw in files]
        prefix, refs = self.attach(inspection, pictures)
        self.assertEqual(len(refs), len(files))
        self.assertEqual(len({ref["id"] for ref in refs}), len(files))
        for ref, picture, (kind, raw) in zip(refs, pictures, files):
            pid, mime = ref["id"], "image/" + kind
            expected = dict(id=pid, name=picture["name"], mime=mime, size=len(raw))
            if inspection:
                expected["sha256"] = hashlib.sha256(raw).hexdigest()
            self.assertEqual(ref, expected)
            extension = "jpg" if kind == "jpeg" else "png"
            disposition = f'attachment; filename="{pid}.{extension}"'
            for role, origin in (("operator", pad), ("reviewer", ADMIN), (reader, ADMIN)):
                with self.subTest(role=role, kind=kind):
                    self.check_file(role, prefix + pid, mime, disposition, raw, origin)

        path = prefix + refs[0]["id"]
        other = path.replace("/S1/", "/S2/")
        self.read("operator", path + "?extra=1", 400)
        self.read("operator", other, 403)
        self.read(reader, other, 404)
        if reader != "manager":
            self.read("manager", path, 403)

    def test_original_files_by_station_and_role(self):
        for demo in (True, False):
            with self.subTest(demo=demo), self.service(demo=demo):
                reader = self.observer(demo)
                pad = "http://127.0.0.1:5180" if demo else "http://127.0.0.1:3101"
                for inspection in (True, False):
                    with self.subTest(inspection=inspection):
                        self.check_photos(inspection, reader, pad)

    def test_register_csv_and_other_downloads(self):
        for demo in (True, False):
            with self.subTest(demo=demo), self.service(demo=demo):
                for role, base in (("operator", test_asset_register.BASE), ("manager", test_asset_register.OTHER)):
                    rows = self.request(role, base)
                    self.assertTrue(rows)
                    self.assertEqual(len(test_asset_register.HEADER), 7)
                    csv = test_asset_register.worksheet(*rows).encode("utf-8")
                    filename = f"电力云平台-设备台账-{rows[0]['stationId']}（虚构样表）.csv"
                    self.check_file(role, base + "/export", "text/csv; charset=utf-8",
                                    "attachment; filename*=UTF-8''" + filename, csv)
                for path, mime in (("/tasks", "application/json"), ("/attachments/S1-F1", "text/plain"),
                                   ("/tickets/S1-W-20261126/attachments/S1-W-20261126-PDF", "application/pdf")):
                    headers, raw = self.read("reviewer", STATION + path)
                    self.assertTrue(raw)
                    self.assertEqual(headers.get_content_type(), mime)
                    self.assertNotIn("Content-Digest", headers)


if __name__ == "__main__":
    unittest.main()
