"""在独立 HTTP 服务中核对虚构缺陷的发现日期与本站共享范围。"""
import unittest
from urllib.parse import urlencode

from identity import test_business


DEFECTS = "/stations/S1/defects"
KNOWLEDGE = "/stations/S1/knowledge"
SHARES = KNOWLEDGE + "/shares"
OTHER = "/stations/S2/knowledge/shares"


def selection(rows, filters):
    keys = ("id", "version", "sourceVersion", "categoryVersion")
    return dict(shared=True, items=[{k: row[k] for k in keys} for row in rows], filters=filters)


class DiscoveryTest(unittest.TestCase):
    setUp = test_business.BusinessTest.setUp
    service = test_business.BusinessTest.service
    request = test_business.BusinessTest.request

    def archive(self, **fields):
        report = dict(deviceId="S1-D1", categoryId="INV-COMM", description="虚构月末样例", **fields)
        record = self.request("operator", DEFECTS, report)
        path = DEFECTS + "/" + record["id"] + "/actions"
        self.request("operator", path, dict(action="submit", version=1, note="虚构结果"))
        archived = self.request("reviewer", path, dict(action="archive", version=2))
        case = self.request("reviewer", SHARES + "/" + record["id"])
        for key in ("discoveredAt", "reportedAt", "archivedAt", "elapsedSeconds"):
            self.assertEqual(case[key], archived[key])
        return case

    def test_only_visible_cases_can_be_previewed_and_published(self):
        for demo in (True, False):
            with self.subTest(demo=demo), self.service(demo=demo):
                other = self.request("manager", OTHER)
                dates = dict(discoveredFrom="2024-02-29", discoveredTo="2024-02-29")
                query = "?" + urlencode(dates)
                self.assertEqual(self.request("reviewer", SHARES + query), [])
                self.request("operator", OTHER + query, status=403)
                if not demo:
                    self.request("manager", SHARES + query, status=403)
                bad = self.request("operator", SHARES + "?discoveredTo=2025-02-29", status=400)
                self.assertIn("发现日期", bad["error"])
                visible = self.archive(discoveredAt="2024-02-29T23:59:59")
                hidden = self.archive(discoveredAt="2024-03-01T00:00")
                unknown = self.archive()
                self.assertIsNone(unknown["discoveredAt"])
                self.assertEqual(self.request("reviewer", SHARES + query), [visible])
                self.assertEqual(self.request("manager", OTHER + query), [])
                self.assertEqual(self.request("operator", SHARES + query + "&month=" + visible["reportedAt"][:7]),
                                 [visible])
                filters = dict(dates, shared="false", location="")
                payload = selection([visible], filters)
                for path in (SHARES + "/preview", SHARES):
                    self.request("reviewer", path, payload, 403)
                    self.request("manager", path.replace("/S1/", "/S2/"), payload, 403)
                    for excluded in (hidden, unknown):
                        conflict = self.request("operator", path, selection([visible, excluded], filters), 409)
                        self.assertIn("筛选", conflict["error"])
                before = self.request("operator", SHARES)
                preview = self.request("operator", SHARES + "/preview", payload)
                self.assertEqual(preview["items"], [visible])
                self.assertEqual(self.request("operator", SHARES), before)
                saved = self.request("operator", SHARES, selection(preview["items"], filters))
                self.assertEqual(saved["items"], [dict(id=visible["id"], version=1)])
                self.request("operator", SHARES, payload, 409)
                published = self.request("reviewer", KNOWLEDGE + "/" + visible["id"])
                self.assertEqual(published["discoveredAt"], visible["discoveredAt"])
                self.assertEqual(self.request("operator", SHARES + query + "&shared=true"), [published])
                self.assertCountEqual(self.request("operator", SHARES + "?shared=false"), [hidden, unknown])
                self.assertEqual(self.request("manager", OTHER), other)
