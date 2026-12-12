"""通过独立 HTTP 服务核对虚构设备的台账修订、导入和原始资料。"""
import csv
import io
import json
import sys
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from http.client import HTTPConnection
from pathlib import Path
from threading import Barrier

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "services" / "api"))
from identity import test_business


BASE = "/stations/S1/assets/register"
OTHER = "/stations/S2/assets/register"
HEADER = ["设备编号", "版本", "资产编号", "投运日期", "登记日期", "运维单位", "备注"]
FIELDS = ("id", "version", "assetCode", "commissionedAt", "registeredAt", "organization", "note")


def worksheet(*rows):
    output = io.StringIO(newline="")
    output.write("\ufeff")
    writer = csv.writer(output)
    writer.writerow(HEADER)
    for row in rows:
        writer.writerow([row[field] for field in FIELDS])
    return output.getvalue()


def edit(row, **changes):
    return dict({key: row[key] for key in FIELDS[1:]}, **changes)


class AssetRegisterTest(unittest.TestCase):
    # 共用临时进程与登录流程。账号模式下管理者仅获授权读取第二站。
    setUp = test_business.BusinessTest.setUp
    service = test_business.BusinessTest.service

    def request(self, role, path, body=None, status=200, *, method=None, mime="application/json"):
        method = method or ("POST" if body is not None else "GET")
        headers = dict(self.headers[role]) if role else {}
        if body is not None:
            headers["Content-Type"] = "application/json"
            body = json.dumps(body, ensure_ascii=False).encode()
        with closing(HTTPConnection("127.0.0.1", self.port, timeout=5)) as client:
            client.request(method, "/api" + path, body, headers)
            response = client.getresponse()
            data = response.read()
            self.assertIn(response.status, status if isinstance(status, tuple) else (status,), path)
            self.assertEqual(response.headers.get_content_type(), mime, path)
            if mime != "application/json":
                self.assertEqual(response.headers.get_content_disposition(), "attachment")
                if mime == "text/csv":
                    self.assertTrue(data.startswith(b"\xef\xbb\xbf"))
                return data.decode("utf-8")
            result = json.loads(data)
            if response.status >= 400:
                self.assertTrue(isinstance(result.get("error"), str) and result["error"].strip(), path)
            elif isinstance(result, dict):
                self.assertNotIn("error", result)
            return result

    def download(self, base=BASE):
        role, sid = ("reviewer", "S1") if base == BASE else ("manager", "S2")
        text = self.request(role, base + "/export", mime="text/csv")
        reader = csv.reader(io.StringIO(text.removeprefix("\ufeff"), newline=""), strict=True)
        self.assertEqual(next(reader), HEADER)
        rows = []
        for values in reader:
            self.assertEqual(len(values), len(HEADER))
            row = dict(zip(FIELDS, values), stationId=sid)
            row["version"] = int(row["version"])
            for field in ("commissionedAt", "registeredAt"):
                row[field] = row[field] or None
            rows.append(row)
        self.assertCountEqual(rows, self.request(role, base))
        return rows

    def confirmation(self, *rows):
        text = worksheet(*rows)
        report = self.request("operator", BASE + "/import", dict(preview=True, csv=text))
        self.assertEqual((report["stationId"], report["total"], report["invalid"]), ("S1", len(rows), 0))
        self.assertTrue(report["previewId"], report["rows"])
        return dict(preview=False, csv=text, previewId=report["previewId"])

    def catalog(self, sid, role):
        prefix = "/stations/" + sid
        devices = self.request(role, prefix + "/devices")
        stats = self.request(role, prefix + "/assets/stats")
        self.assertEqual(stats["total"], len(devices))
        details = {}
        for device in devices:
            did = device["id"]
            self.assertEqual(self.request(role, prefix + "/devices/" + did), device)
            asset = self.request(role, prefix + "/assets/" + did)
            self.assertEqual({key: asset[key] for key in device}, device)
            attachment = self.request(role, prefix + "/attachments/" + device["attachmentId"], mime="text/plain")
            for value in (sid, device["name"], device["model"]):
                self.assertIn(value, attachment)
            details[did] = (asset, attachment)
        return stats, details

    def test_import_then_edit_preserves_batch_and_device_links(self):
        for demo in (True, False):
            with self.subTest(demo=demo):
                self.check_round_trip(demo)

    def check_round_trip(self, demo):
        with self.service(demo=demo):
            local, other = self.download(), self.download(OTHER)
            before = self.catalog("S1", "reviewer"), self.catalog("S2", "manager")
            for rows, (_, devices) in zip((local, other), before):
                self.assertCountEqual([r["id"] for r in rows], devices)
            # 表中顺序与目录不同。带换行的备注使第三条从物理第 5 行开始。
            a, b, c = local[:3]
            first = dict(c, assetCode=other[0]["assetCode"], registeredAt="2028-02-29",
                         organization="虚构资料组,甲", note='虚构样例,"初稿"\n复核')
            second = dict(a, commissionedAt=None, registeredAt=None, note="虚构批量归档")
            body = self.confirmation(first, b, second)
            self.assertEqual(self.request("reviewer", BASE + "/imports"), [])
            self.assertEqual(self.download(), local)
            batch = self.request("operator", BASE + "/import", body)
            self.assertEqual((batch["stationId"], batch["role"], batch["total"],
                              batch["imported"], batch["unchanged"]), ("S1", "operator", 3, 2, 1))
            imported = dict(first, version=c["version"] + 1)
            cleared = dict(second, version=a["version"] + 1)
            self.assertEqual(batch["rows"], [dict(imported, line=2), dict(cleared, line=5)])
            self.assertCountEqual(self.download(), [cleared, b, imported, *local[3:]])
            path = BASE + "/" + c["id"]
            self.assertEqual(self.request("reviewer", path), imported)
            self.request("operator", path, edit(c, note="虚构旧版"), status=409, method="PUT")
            update = edit(imported, organization="虚构资料组乙", note="虚构单笔修订")
            latest = self.request("operator", path, update, method="PUT")
            self.assertEqual(latest, {**imported, **update, "version": imported["version"] + 1})
            self.assertEqual(self.catalog("S1", "reviewer"), before[0])

        with self.service(demo=demo):
            summary = {k: v for k, v in batch.items() if k != "rows"}
            batches = BASE + "/imports"
            self.assertEqual(self.request("reviewer", batches), [summary])
            self.assertEqual(self.request("reviewer", batches + "/" + batch["id"]), batch)
            self.assertEqual(self.request("reviewer", path), latest)
            newest, earlier = self.request("reviewer", path + "/history")
            self.assertEqual(earlier, dict(imported, batchId=batch["id"], role="operator", at=batch["at"]))
            self.assertTrue(newest["at"])
            self.assertEqual(newest, dict(latest, batchId=None, role="operator", at=newest["at"]))
            self.assertEqual(self.request("reviewer", BASE + "/" + b["id"] + "/history"), [])
            rows = self.download()
            self.assertCountEqual(rows, [cleared, b, latest, *local[3:]])
            clean = self.request("operator", BASE + "/import", dict(preview=True, csv=worksheet(*rows)))
            self.assertEqual((clean["previewId"], clean["unchanged"]), (None, len(rows)))
            self.assertEqual(self.download(OTHER), other)
            self.assertEqual(self.request("manager", OTHER + "/imports"), [])
            self.request("manager", OTHER + "/imports/" + batch["id"], status=404)
            self.request("manager", OTHER + "/" + c["id"] + "/history", status=404)
            self.assertEqual((self.catalog("S1", "reviewer"), self.catalog("S2", "manager")), before)

    def test_invalid_sheet_and_intervening_edit_require_new_preview(self):
        for demo in (True, False):
            with self.subTest(demo=demo), self.service(demo=demo):
                local, other = self.download(), self.download(OTHER)
                a, b, c = local[:3]
                changed = dict(a, note="虚构资料\n补充说明")
                last = dict(c, note="虚构资料末行")
                body = self.confirmation(changed, b, last)
                bad = worksheet(changed, other[0], dict(last, registeredAt="2027-02-29"))
                endpoint = BASE + "/import"
                report = self.request("operator", endpoint, dict(preview=True, csv=bad))
                self.assertEqual((report["changed"], report["invalid"], report["previewId"]), (1, 2, None))
                self.assertEqual([(r["line"], r["id"]) for r in report["rows"] if r["errors"]],
                                 [(4, other[0]["id"]), (5, c["id"])])
                for row in report["rows"][1:]:
                    self.assertTrue(all(error.strip() for error in row["errors"]))
                self.request("operator", endpoint, dict(body, csv=bad), status=409)
                self.request("operator", endpoint, dict(preview=True, csv=worksheet()), status=400)
                self.request("operator", OTHER + "/export", status=403)
                self.request("operator", OTHER + "/import", body, status=403)
                self.request("reviewer", endpoint, body, status=403)
                self.request("manager", OTHER + "/import", dict(preview=True, csv=worksheet(*other)), status=403)
                if not demo:
                    self.request("manager", BASE, status=403)
                self.assertEqual(self.download(), local)

                # 另一客户端只修订了预检中标为未变化的行，原文件也必须整体失效。
                path = BASE + "/" + b["id"]
                update = edit(b, note="虚构单笔补记")
                self.request("reviewer", path, update, status=403, method="PUT")
                saved = self.request("operator", path, update, method="PUT")
                self.assertEqual(saved, dict(b, version=b["version"] + 1, note=update["note"]))
                self.request("operator", endpoint, body, status=409)
                stale = self.request("operator", endpoint, dict(preview=True, csv=body["csv"]))
                self.assertEqual([r["id"] for r in stale["rows"] if r["errors"]], [b["id"]])
                self.assertIsNone(stale["previewId"])
                self.assertCountEqual(self.download(), [a, saved, *local[2:]])
                self.assertEqual(self.request("reviewer", BASE + "/imports"), [])
                for row in (a, c):
                    self.assertEqual(self.request("reviewer", BASE + "/" + row["id"] + "/history"), [])
                fresh = self.confirmation(changed, saved, last)
                batch = self.request("operator", endpoint, fresh)
                self.assertEqual([r["id"] for r in batch["rows"]], [a["id"], c["id"]])
                self.assertEqual(self.request("reviewer", path), saved)
                self.assertEqual(self.download(OTHER), other)

    def test_overlapping_confirmations_commit_exactly_one_whole_batch(self):
        for demo in (True, False):
            with self.subTest(demo=demo), self.service(demo=demo):
                local = self.download()
                a, b, shared = local[:3]
                pairs = [[dict(row, note="虚构批次" + mark) for row in (unique, shared)]
                         for mark, unique in (("甲", a), ("乙", b))]
                bodies = [self.confirmation(*pair) for pair in pairs]
                ready = Barrier(2, timeout=5)

                def submit(body):
                    ready.wait()
                    return self.request("operator", BASE + "/import", body, status=(200, 409))

                with ThreadPoolExecutor(max_workers=2) as workers:
                    results = list(workers.map(submit, bodies))
                self.assertEqual(sum("error" in result for result in results), 1)
                winner = next(i for i, result in enumerate(results) if "id" in result)
                batch = results[winner]
                saved = [dict(r, version=r["version"] + 1) for r in pairs[winner]]
                self.assertEqual(batch["rows"], [dict(r, line=i) for i, r in enumerate(saved, 2)])
                self.request("operator", BASE + "/import", bodies[winner], status=409)
                self.assertEqual(self.request("reviewer", BASE + "/imports"),
                                 [{k: v for k, v in batch.items() if k != "rows"}])
                untouched = local[1 - winner]
                self.assertCountEqual(self.download(), [*saved, untouched, *local[3:]])
                for row in [*saved, untouched]:
                    history = self.request("reviewer", BASE + "/" + row["id"] + "/history")
                    expected = dict(row, batchId=batch["id"], at=batch["at"], role="operator")
                    self.assertEqual(history, [] if row == untouched else [expected])


if __name__ == "__main__":
    unittest.main()
