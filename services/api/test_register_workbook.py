"""虚构设备台账。用真实回环服务核对 Excel 样表与既有 CSV 的整批操作。"""
import base64
import csv
import io
import unittest
from contextlib import closing
from hashlib import sha256
from http.client import HTTPConnection
from urllib.parse import unquote

from identity import test_business
from modules.assets import register_xlsx

ROOT = "/stations/S1/assets/register"
XLSX = ROOT + "/import.xlsx"
HEADER = ("设备编号", "版本", "资产编号", "投运日期", "登记日期", "运维单位", "备注")


def encode(raw):
    return base64.b64encode(raw).decode("ascii")


def sample(*rows):
    return {"preview": True, "xlsx": encode(register_xlsx.write(HEADER, rows))}


def as_csv(*rows):
    stream = io.StringIO(newline="")
    csv.writer(stream).writerows([HEADER, *rows])
    return {"preview": True, "csv": stream.getvalue()}


class RegisterWorkbookTest(unittest.TestCase):
    setUp = test_business.BusinessTest.setUp
    service = test_business.BusinessTest.service
    request = test_business.BusinessTest.request

    def download(self, role="operator", sid="S1"):
        with closing(HTTPConnection("127.0.0.1", self.port, timeout=5)) as connection:
            connection.request("GET", f"/api/stations/{sid}/assets/register/export.xlsx", headers=self.headers[role])
            response = connection.getresponse()
            self.assertEqual(response.status, 200)
            raw = response.read()
        self.assertEqual(response.headers.get_content_type(),
                         "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
        self.assertEqual(unquote(response.getheader("Content-Disposition")),
                         f"attachment; filename*=UTF-8''电力云平台-设备台账-{sid}（虚构样表）.xlsx")
        self.assertEqual(response.getheader("Content-Digest"), f"sha-256=:{encode(sha256(raw).digest())}:")
        self.assertEqual(response.getheader("Cache-Control"), "no-store")
        return raw

    def rows(self):
        result = register_xlsx.read(self.download(), HEADER)
        self.assertEqual([line for line, _ in result], list(range(2, 10)))
        return [[row[0], int(row[1]), *row[2:]] for _, row in result]

    def test_download_preview_confirm_original_lines_and_restart(self):
        for demo in (True, False):
            with self.subTest(demo=demo), self.service(demo=demo):
                original = self.request("operator", ROOT)
                self.assertEqual(self.request("reviewer", ROOT), original)
                before = self.request("operator", ROOT + "/imports")
                raw = self.download("reviewer")
                unchanged = self.request("operator", XLSX, {"preview": True, "xlsx": encode(raw)})
                self.assertEqual((unchanged["unchanged"], unchanged["previewId"]), (len(original), None))
                rows = self.rows()
                rows[0][2] = "000015"
                rows[0][-1] = '虚构说明，"一"\n下一行'
                rows[2][3:5] = ["", "2026-02-28"]
                body = sample(*rows[:3])
                report = self.request("operator", XLSX, body)
                self.assertEqual((report["changed"], report["unchanged"], report["invalid"]), (2, 1, 0))
                self.assertEqual([r["line"] for r in report["rows"]], [2, 3, 4])
                self.assertEqual([r.get("nextVersion") for r in report["rows"]], [2, None, 2])
                self.assertEqual(report["previewId"], sha256(b"S1\0xlsx\0" + base64.b64decode(body["xlsx"])).hexdigest())
                self.assertEqual(self.request("operator", ROOT), original)
                self.assertEqual(self.request("operator", ROOT + "/imports"), before)
                confirm = dict(body, preview=False, previewId=report["previewId"])
                batch = self.request("operator", XLSX, confirm)
                self.assertEqual((batch["imported"], batch["unchanged"]), (2, 1))
                self.assertEqual([(r["line"], r["id"], r["version"]) for r in batch["rows"]],
                                 [(2, "S1-D1", 2), (4, "S1-D3", 2)])
                self.request("operator", XLSX, confirm, status=409)
                self.assertEqual(len(self.request("operator", ROOT + "/imports")), 1)
                if demo:
                    log = self.request("manager", "/stations/S1/activity?resource=asset")
                    self.assertCountEqual([(r["subjectId"], r["version"], r["action"]) for r in log["items"]],
                                          [(id_, 2, "导入设备台账资料") for id_ in ("S1-D1", "S1-D3")])
            with self.service(demo=demo):
                self.assertEqual(self.request("reviewer", ROOT + "/imports/" + batch["id"]), batch)
                rows[0][1] = rows[2][1] = 2
                self.assertEqual(self.rows(), rows)
                rows[0][-1] = "只有备注改变"
                for path, form in ((XLSX, sample), (ROOT + "/import", as_csv)):
                    revision = self.request("operator", path, form(rows[0]))
                    self.assertEqual(revision["rows"][0]["nextVersion"], 3)

    def test_role_and_file_boundaries_and_original_line_errors(self):
        with self.service(demo=True):
            original = self.request("operator", ROOT)
            first, second = self.rows()[:2]
            first[-1] = "虚构\n多行说明"
            other = ["S2-D1", 1, "虚构编号", "", "", "", ""]
            body = sample(first, second, other, first)
            report = self.request("operator", XLSX, body)
            self.assertEqual([r["line"] for r in report["rows"] if r["errors"]], [2, 4, 5])
            self.assertIsNone(report["previewId"])
            for role in ("manager", "reviewer"):
                self.request(role, XLSX, body, status=403)
            for key in ("/export.xlsx", "/import.xlsx"):
                self.request("operator", ROOT.replace("/S1/", "/S2/") + key,
                             body if "import" in key else None, status=403)
            self.assertTrue(all(r[0].startswith("S2-") for _, r in register_xlsx.read(
                self.download("manager", "S2"), HEADER)))
            for bad in (None, True, "", "完好", "AA!A", encode(b"example"), encode(b"." * (256 * 1024 + 1))):
                self.request("operator", XLSX, dict(body, xlsx=bad), status=400)
            self.request("operator", XLSX, dict(body, csv=""), status=400)
            self.request("operator", ROOT + "/import", body, status=400)
            self.request("operator", XLSX, as_csv(first), status=400)
            large = sample(*([first[:-1] + ["甲" * 300]] * 30))
            self.request("operator", XLSX, large, status=400)
            self.assertEqual(self.request("operator", ROOT), original)
            self.assertEqual(self.request("operator", ROOT + "/imports"), [])

    def test_csv_and_excel_conflict_on_unchanged_row_rejects_whole_batch(self):
        with self.service(demo=False):
            first, second = self.rows()[:2]
            first[-1] = "虚构 Excel 变更"
            body = sample(first, second)
            preview = self.request("operator", XLSX, body)
            confirm = dict(body, preview=False, previewId=preview["previewId"])
            changed = sample(first)
            self.request("operator", XLSX, dict(confirm, xlsx=changed["xlsx"]), status=409)
            csv_path = ROOT + "/import"
            self.request("operator", csv_path, dict(as_csv(first, second), preview=False,
                                                     previewId=preview["previewId"]), status=409)
            second[-1] = "虚构 CSV 变更"
            csv_body = as_csv(second)
            csv_preview = self.request("operator", csv_path, csv_body)
            receipt = self.request("operator", csv_path, dict(csv_body, preview=False, previewId=csv_preview["previewId"]))
            self.assertEqual(receipt["imported"], 1)
            self.request("operator", XLSX, confirm, status=409)
            self.assertEqual(self.request("operator", ROOT + "/S1-D1/history"), [])
            self.assertEqual(self.request("operator", ROOT + "/S1-D2")["note"], second[-1])
            self.assertEqual([r["id"] for r in self.request("operator", ROOT + "/imports")], [receipt["id"]])
