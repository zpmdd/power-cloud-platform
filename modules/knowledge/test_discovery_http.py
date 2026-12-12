"""在独立 HTTP 服务中核对虚构缺陷的发现日期、恢复历时与本站共享范围。"""
import json
import unittest
from urllib.parse import urlencode

from identity import test_business
from modules.evidence.test_evidence import png, upload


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
        for key in ("discoveredAt", "recoveredAt", "recoverySeconds", "reportedAt", "archivedAt", "elapsedSeconds"):
            self.assertEqual(case[key], archived[key])
        return case

    def resubmit(self, recovered):
        report = dict(deviceId="S1-D1", categoryId="INV-COMM", description="虚构跨日复测",
                      discoveredAt="2024-02-29T23:59:59")
        record = self.request("operator", DEFECTS, report)
        path = DEFECTS + "/" + record["id"] + "/actions"
        photo = upload(png())
        initial = dict(action="submit", version=1, note="虚构初报", recoveredAt="2024-03-01T00:30",
                       photos=[photo])
        self.request("operator", path, initial)
        self.request("reviewer", path, dict(action="return", version=2, note="虚构补充要求"))
        self.request("operator", path, dict(action="progress", version=3, note="虚构复核中"))
        revised = dict(action="submit", version=4, note="虚构更正结果", photos=[photo])
        if recovered:
            revised["recoveredAt"] = recovered
        self.request("operator", path, revised)
        return self.request("reviewer", path, dict(action="archive", version=5))

    def test_final_submission_on_both_lists_details_and_preview(self):
        for demo in (True, False):
            with self.subTest(demo=demo), self.service(demo=demo):
                sources = [self.resubmit(at) for at in (None, "2024-02-29T23:59:59", "2024-03-01T00:00:01")]
                rows = [self.request("reviewer", SHARES + "/" + item["id"]) for item in sources]
                for source, row, seconds in zip(sources, rows, (None, 0, 2)):
                    self.assertEqual(source["history"][1]["recoverySeconds"], 1801)
                    self.assertEqual(row["sourceVersion"], source["version"])
                    self.assertEqual(row["recoverySeconds"], seconds)
                    for key in ("stationId", "id", "discoveredAt", "recoveredAt", "recoverySeconds",
                                "elapsedSeconds", "result"):
                        self.assertEqual(row[key], source[key], key)
                    encoded = json.dumps(row, ensure_ascii=False)
                    for event in (source["history"][1], source["history"][-2]):
                        photo, = event["photos"]
                        for value in (photo["id"], photo["name"], '"photos"', '"dataUrl"'):
                            self.assertNotIn(value, encoded)
                self.assertCountEqual(self.request("operator", SHARES + "?shared=false"), rows)
                query = "?" + urlencode(dict(keyword="虚构跨日复测"))
                self.assertEqual(self.request("operator", KNOWLEDGE + query), [])
                for version, shared in enumerate((True, False, True), 1):
                    body = dict(selection(rows, {}), shared=shared)
                    preview = self.request("operator", SHARES + "/preview", body)
                    self.assertEqual(preview["items"], rows)
                    saved = self.request("operator", SHARES, body)
                    self.request("operator", SHARES, body, 409)
                    rows = [dict(r, shared=shared, version=version, changedAt=saved["changedAt"]) for r in rows]
                    self.assertCountEqual(self.request("reviewer", SHARES + query), rows)
                    self.assertCountEqual(self.request("reviewer", KNOWLEDGE + query), rows if shared else [])
                    for row in rows:
                        self.assertEqual(self.request("operator", SHARES + "/" + row["id"]), row)
                        visible = self.request("reviewer", KNOWLEDGE + "/" + row["id"], status=200 if shared else 404)
                        if shared:
                            self.assertEqual(visible, row)
                for source in sources:
                    self.assertEqual(self.request("operator", DEFECTS + "/" + source["id"]), source)
                    history = self.request("operator", SHARES + "/" + source["id"] + "/history")
                    self.assertEqual([entry["action"] for entry in history], ["share", "withdraw", "share"])
                    for entry in history:
                        self.assertEqual(set(entry),
                                         {"version", "sourceVersion", "action", "changedAt", "role", "note"})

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
