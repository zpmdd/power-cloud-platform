"""用虚构工单核对类别改版、消缺归档和站内知识共享之间的关联。"""

import unittest
from datetime import datetime
from urllib.parse import urlencode

if __package__:
    from . import test_http
else:
    import test_http


DEFECTS = "/S1/defects"
CATEGORIES = DEFECTS + "/categories"
KNOWLEDGE = "/S1/knowledge"
SHARES = KNOWLEDGE + "/shares"


def reference(case):
    return {key: case[key] for key in ("id", "version", "sourceVersion", "categoryVersion")}


class DefectSharingTest(unittest.TestCase):
    setUp = test_http.ApiTest.setUp
    start_server = test_http.ApiTest.start_server
    stop_server = staticmethod(test_http.ApiTest.stop_server)
    request = test_http.ApiTest.request
    get = test_http.ApiTest.get
    evidence = test_http.ApiTest.evidence

    def other_station(self):
        return [self.get("/S2/" + path, role="manager") for path in (
            "defects/categories/manage", "defects", "defects/stats",
            "knowledge/categories/manage", "knowledge/shares", "knowledge")]

    def create_category(self):
        self.device = self.get("/S1/devices")[0]
        category = self.request("POST", CATEGORIES, dict(
            deviceType=self.device["type"], name="虚构波形断点", limitHours=6))
        self.category_path = CATEGORIES + "/" + category["id"]
        self.query = "?" + urlencode(dict(categoryId=category["id"], deviceType=self.device["type"]))
        return category

    def update_category(self, category, name, hours, enabled):
        body = dict(version=category["version"], name=name, limitHours=hours,
                    enabled=enabled, reason="虚构分类调整")
        saved = self.request("PUT", self.category_path, body)
        self.assertEqual(saved, dict(category, version=category["version"] + 1,
                                     name=name, limitHours=hours, enabled=enabled))
        return saved

    def report(self, category, location, shutdown=False, status=200):
        if status == 200:
            query = "?" + urlencode(dict(deviceId=self.device["id"], keyword=category["name"]))
            choice = {key: category[key] for key in ("id", "name", "deviceType", "limitHours")}
            self.assertEqual(self.get(CATEGORIES + query), [choice])
            self.assertEqual(self.get(KNOWLEDGE + "/categories" + query), [dict(choice, enabled=True)])
        body = dict(deviceId=self.device["id"], categoryId=category["id"], location=location,
                    description="虚构样例 · 记录不连续", shutdown=shutdown)
        return self.request("POST", DEFECTS, body, status=status)

    def archive(self, item, *, returned=False):
        path = DEFECTS + "/" + item["id"]
        steps = [("operator", "submit", "虚构初次处理")]
        if returned:
            steps.extend([("reviewer", "return", "虚构补充要求"),
                          ("operator", "submit", "虚构复测结果")])
        steps.append(("reviewer", "archive", "虚构归档说明"))
        for role, action, note in steps:
            item = self.request("POST", path + "/actions",
                                dict(version=item["version"], action=action, note=note), role=role)
        self.assertEqual(item["status"], "archived")
        self.assertEqual(item["version"], len(steps) + 1)
        self.assertEqual(item["result"], steps[-2][2])
        events = self.get(path + "/history", role="reviewer")
        self.assertEqual(events, item["history"])
        self.assertEqual([(e["role"], e["action"], e["note"]) for e in events[1:]], steps)
        return item

    def case(self, item, category):
        case = self.get(SHARES + "/" + item["id"])
        for key in ("id", "stationId", "deviceId", "deviceType", "categoryId", "categoryName",
                    "location", "description", "result", "reportedAt", "archivedAt", "elapsedSeconds"):
            self.assertEqual(case[key], item[key], key)
        self.assertEqual((case["source"], case["sourceVersion"]), ("defect", item["version"]))
        self.assertEqual((case["currentCategoryName"], case["categoryVersion"],
                          case["categoryEnabled"], case["limitHours"]),
                         (category["name"], category["version"], category["enabled"], category["limitHours"]))
        elapsed = datetime.fromisoformat(item["archivedAt"]) - datetime.fromisoformat(item["reportedAt"])
        self.assertEqual(case["elapsedSeconds"], int(elapsed.total_seconds()))
        within = elapsed.total_seconds() <= category["limitHours"] * 3600
        self.assertEqual(case["limitStatus"], "within" if within else "over")
        return case

    def preview(self, cases, shared):
        body = dict(shared=shared, items=[reference(c) for c in cases],
                    note="虚构案例发布" if shared else "虚构案例撤销")
        preview = self.request("POST", SHARES + "/preview", body)
        self.assertEqual(preview, dict(stationId="S1", shared=shared, items=cases, note=body["note"]))
        for case in cases:
            self.assertEqual(self.get(SHARES + "/" + case["id"]), case)
        return dict(body, items=[reference(c) for c in preview["items"]])

    def test_old_and_new_names_survive_disable_share_and_withdrawal(self):
        other = self.other_station()
        initial = self.create_category()
        cid = initial["id"]
        old = self.report(initial, "虚构甲区", shutdown=True)
        renamed = self.update_category(initial, "虚构采集延迟", 12, True)
        new = self.report(renamed, "虚构乙区")
        disabled = self.update_category(renamed, renamed["name"], 12, False)
        self.assertEqual((old["categoryName"], new["categoryName"]), (initial["name"], renamed["name"]))
        for root in (DEFECTS, KNOWLEDGE):
            choices = root + "/categories"
            self.assertNotIn(cid, [row["id"] for row in self.get(choices)])
            self.assertIn(disabled, self.get(choices + "/manage?enabled=false"))
        versions = self.get(self.category_path + "/history")
        self.assertEqual([{key: row[key] for key in initial} for row in versions],
                         [initial, renamed, disabled])
        self.report(disabled, "虚构新区", status=409)

        old = self.archive(old, returned=True)
        stats = self.get(DEFECTS + "/stats" + self.query)
        self.assertEqual((stats["total"], stats["open"], stats["byCategory"]), (2, 1, {cid: 2}))
        self.assertEqual(stats["byShutdown"], {"true": 1, "false": 1})
        self.assertEqual(stats["byElapsed"]["unknown"], 1)
        self.assertEqual(stats["averageElapsedSeconds"], old["elapsedSeconds"])
        for filters, expected in (("shutdown=true&elapsed=known", old), ("elapsed=unknown", new)):
            rows = self.get(DEFECTS + self.query + "&" + filters)
            self.assertEqual([row["id"] for row in rows], [expected["id"]])
        self.assertEqual([c["id"] for c in self.get(SHARES + self.query)], [old["id"]])
        new = self.archive(new)
        self.assertEqual((old["categoryName"], new["categoryName"]), (initial["name"], renamed["name"]))
        stats = self.get(DEFECTS + "/stats" + self.query)
        self.assertEqual((stats["open"], stats["byStatus"]["archived"]), (0, 2))
        self.assertEqual(self.get(KNOWLEDGE + self.query), [])
        cases = [self.case(item, disabled) for item in (old, new)]
        self.assertCountEqual(self.get(SHARES + self.query + "&shared=false"), cases)
        publish = self.preview(cases, True)
        self.assertEqual(self.get(KNOWLEDGE + self.query), [])
        result = self.request("POST", SHARES, publish)
        self.assertEqual(result["items"], [dict(id=c["id"], version=1) for c in cases])

        published = []
        for item in (old, new):
            case = self.case(item, disabled)
            self.assertTrue(case["shared"])
            published.append(case)
            for root in (DEFECTS, KNOWLEDGE):
                matches = self.get(root + self.query + "&" + urlencode(dict(keyword=item["categoryName"])))
                self.assertEqual([r["id"] for r in matches], [item["id"]])
            extra = urlencode(dict(location=item["location"], month=item["reportedAt"][:7], keyword=item["result"]))
            self.assertEqual(self.get(KNOWLEDGE + self.query + "&" + extra, role="reviewer"), [case])
            self.assertEqual(self.get(KNOWLEDGE + "/" + item["id"], role="manager"), case)
            self.get("/S2/defects/" + item["id"], role="manager", status=404)
            self.get("/S2/knowledge/shares/" + item["id"], role="manager", status=404)
        self.assertEqual(self.other_station(), other)

        withdrawal = self.preview(published[:1], False)
        self.assertCountEqual(self.get(KNOWLEDGE + self.query), published)
        changed = self.request("POST", SHARES, withdrawal)
        self.assertEqual(changed["items"], [dict(id=old["id"], version=2)])
        self.stop_server(self.server)
        self.start_server()
        self.assertEqual(self.get(KNOWLEDGE + self.query), published[1:])
        self.assertNotIn(cid, [c["id"] for c in self.get(CATEGORIES)])
        self.get(KNOWLEDGE + "/" + old["id"], status=404)
        withdrawn = self.case(old, disabled)
        self.assertEqual(withdrawn, dict(published[0], shared=False, version=2, changedAt=changed["changedAt"]))
        history = self.get(SHARES + "/" + old["id"] + "/history")
        self.assertEqual([(h["action"], h["version"], h["sourceVersion"], h["note"]) for h in history],
                         [("withdraw", 2, 5, withdrawal["note"]), ("share", 1, 5, publish["note"])])
        for item in (old, new):
            self.assertEqual(self.get(DEFECTS + "/" + item["id"]), item)
        self.assertEqual(self.get(DEFECTS + "/stats" + self.query), stats)
        self.assertEqual(self.get(self.category_path + "/history"), versions)
        self.assertEqual(self.other_station(), other)
        self.evidence(categoryVersions=len(versions), archived=stats["byStatus"]["archived"],
                      published=len(published), withdrawn=len(changed["items"]))

    def test_category_changed_between_preview_and_confirmation(self):
        initial = self.create_category()
        item = self.archive(self.report(initial, "虚构观察区"))
        case = self.case(item, initial)
        stale = self.preview([case], True)
        updated = self.update_category(initial, "虚构曲线间断", 2, False)
        self.request("POST", SHARES, stale, status=409)
        current = self.case(item, updated)
        self.assertEqual((current["version"], current["shared"]), (0, False))
        self.assertEqual(self.get(SHARES + "/" + item["id"] + "/history"), [])
        self.assertEqual(self.get(KNOWLEDGE + self.query), [])
        fresh = self.preview([current], True)
        for role in ("manager", "reviewer"):
            self.request("POST", SHARES, fresh, role=role, status=403)
        self.request("POST", SHARES, fresh)
        self.assertEqual(self.get(KNOWLEDGE + self.query), [self.case(item, updated)])
        self.assertEqual(self.get(DEFECTS + "/" + item["id"]), item)
        self.evidence(sourceVersion=item["version"], categoryVersion=updated["version"])


if __name__ == "__main__":
    unittest.main()
