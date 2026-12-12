"""虚构同名设备的跨年缺陷，经真实服务归档、共享、按发现日撤回并重启回读。"""
import unittest
from urllib.parse import urlencode

if __package__:
    from . import test_defect_recovery
    from .test_defect_recovery import DEFECTS, KNOWLEDGE, SHARES, reference
else:
    import test_defect_recovery
    from test_defect_recovery import DEFECTS, KNOWLEDGE, SHARES, reference


OTHER = "/stations/S2/knowledge"
DECEMBER = "2023-12-31T23:59:59+08:00"
JANUARY = "2024-01-01T00:00:00+08:00"


class KnowledgeDatesTest(unittest.TestCase):
    fixture = test_defect_recovery.DefectRecoveryTest
    setUp = fixture.setUp
    service = fixture.service
    request = fixture.request
    action = fixture.action
    check_source = fixture.check_source

    def archive(self, discovered=None):
        body = dict(deviceId="S1-D2", categoryId="INV-TEMP", description="虚构跨年记录")
        times = {}
        if discovered:
            body["discoveredAt"] = discovered
            times["recoveredAt"] = "2024-01-01T01:00:00+08:00"
        report = self.request("operator", DEFECTS, body)
        self.assertEqual(report["discoveredAt"], discovered)
        if discovered:
            self.assertNotEqual(report["reportedAt"][:7], discovered[:7])
        submitted = self.action(report, "submit", "虚构处理结果", **times)
        return self.action(submitted, "archive", "虚构归档")

    def history(self, case):
        return self.request("reviewer", SHARES + "/" + case["id"] + "/history")

    def publish(self, sources, name, query):
        self.assertEqual(self.request("reviewer", KNOWLEDGE + query), [])
        # 旧式发布只传编号和共享版本，随后用带筛选条件的新接口管理。
        refs = [dict(id=item["id"], version=0) for item in sources]
        self.request("operator", SHARES, dict(shared=True, items=refs))
        rows = self.request("operator", SHARES + query + "&shared=true")
        self.assertCountEqual([c["id"] for c in rows], [s["id"] for s in sources])
        by_id = {c["id"]: c for c in rows}
        for source in sources:
            case = by_id[source["id"]]
            self.assertEqual((case["stationId"], case["deviceId"], case["deviceName"]), ("S1", "S1-D2", name))
            self.assertEqual((case["sourceVersion"], case["version"]), (source["version"], 1))
            for key in ("reportedAt", "discoveredAt", "archivedAt"):
                self.assertEqual(case[key], source[key], key)
        return [by_id[s["id"]] for s in sources]

    def check_stations(self, demo, query, other, local):
        self.assertCountEqual(self.request("reviewer", KNOWLEDGE + query), local)
        self.assertEqual(self.request("manager", OTHER + query), [other])
        other_shares = OTHER + "/shares" + query
        self.assertEqual(self.request("manager", other_shares), [other])
        self.assertEqual(self.request("manager", other_shares + "&discoveredFrom=" + DECEMBER[:10]), [])
        self.request("operator", OTHER + query, status=403)
        self.request("manager", OTHER + "/shares/" + local[0]["id"] + "/history", status=404)
        if demo:
            self.assertCountEqual(self.request("manager", KNOWLEDGE + query), local)
        else:
            self.request("manager", KNOWLEDGE + query, status=403)
            self.request("manager", SHARES + query, status=403)

    def check_filters(self, query, year_end, new_year, rows):
        december, january, unknown = rows
        self.assertEqual(self.request("reviewer", KNOWLEDGE + query + "&month=" + DECEMBER[:7]), [])
        self.request("reviewer", KNOWLEDGE + query + "&discoveredTo=" + DECEMBER[:10], status=400)
        month = unknown["reportedAt"][:7]
        results = self.request("reviewer", KNOWLEDGE + query + "&month=" + month)
        self.assertCountEqual(results, [c for c in rows if c["reportedAt"][:7] == month])
        # 两张都有次年恢复记录，单边发现日条件仍须准确分开，且均排除旧单。
        for filters, expected in ((year_end, december), (new_year, january)):
            path = SHARES + "?" + urlencode(filters)
            self.assertEqual(self.request("reviewer", path), [expected])
            self.assertEqual(self.request("operator", path + "&month=" + expected["discoveredAt"][:7]), [])
            reported = self.request("operator", path + "&month=" + expected["reportedAt"][:7])
            self.assertEqual(reported, [expected])

    def exercise(self, demo):
        with self.service(demo=demo):
            other, = [c for c in self.request("manager", OTHER) if c["deviceId"] == "S2-D2"]
            self.assertEqual((other["stationId"], other["discoveredAt"]), ("S2", None))
            name = other["deviceName"]
            query = "?" + urlencode(dict(keyword=name))
            sources = [self.archive(DECEMBER), self.archive(JANUARY), self.archive()]
            rows = self.publish(sources, name, query)
            december, january, unknown = rows
            self.check_stations(demo, query, other, rows)
            year_end = dict(keyword=name, shared="true", discoveredTo=DECEMBER[:10])
            new_year = dict(keyword=name, shared="true", discoveredFrom=JANUARY[:10])
            self.check_filters(query, year_end, new_year, rows)

            history = {c["id"]: self.history(c) for c in rows}
            for case in rows:
                event, = history[case["id"]]
                self.assertEqual((event["action"], event["version"], event["sourceVersion"]),
                                 ("share", 1, case["sourceVersion"]))
            dates = dict(keyword=name, shared="true", discoveredFrom=DECEMBER[:10], discoveredTo=JANUARY[:10])
            batch = dict(shared=False, items=[reference(january), reference(december)], filters=dates)
            preview = self.request("operator", SHARES + "/preview", batch)
            self.assertEqual(preview["items"], [january, december])
            single = dict(batch, items=[reference(december)], filters=year_end, note="虚构年末复核")
            for path in (SHARES + "/preview", SHARES):
                self.request("reviewer", path, single, 403)
                self.request("operator", path, dict(batch, items=[reference(december), reference(other)]), 404)
                for hidden in (unknown, january):
                    mixed = dict(single, items=[reference(december), reference(hidden)])
                    self.assertIn("筛选", self.request("operator", path, mixed, 409)["error"])
            self.assertEqual(self.request("operator", SHARES + "/preview", single)["items"], [december])
            self.assertEqual({c["id"]: self.history(c) for c in rows}, history)
            saved = self.request("operator", SHARES, single)
            self.assertEqual(saved["items"], [dict(id=december["id"], version=2)])
            withdrawn = dict(december, version=2, shared=False, changedAt=saved["changedAt"])

        with self.service(demo=demo):
            self.check_stations(demo, query, other, [january, unknown])
            self.request("reviewer", KNOWLEDGE + "/" + december["id"], status=404)
            self.assertEqual(self.request("operator", SHARES + "?" + urlencode(year_end)), [])
            hidden = dict(year_end, shared="false")
            self.assertEqual(self.request("operator", SHARES + "?" + urlencode(hidden)), [withdrawn])
            # 重新共享后两条又同时命中筛选，旧预览必须因第二条的版本过期而整批失败。
            restore = dict(shared=True, items=[reference(withdrawn)], filters=hidden)
            restored = self.request("operator", SHARES, restore)
            self.assertEqual(restored["items"], [dict(id=december["id"], version=3)])
            stale = self.request("operator", SHARES, batch, 409)
            self.assertIn("刷新", stale["error"])
            current = dict(december, version=3, changedAt=restored["changedAt"])
            self.assertCountEqual(self.request("reviewer", SHARES + "?" + urlencode(dates)), [current, january])
            self.check_stations(demo, query, other, [current, january, unknown])
            events = self.history(current)
            self.assertEqual([(e["action"], e["version"], e["note"]) for e in events[:2]],
                             [("share", 3, ""), ("withdraw", 2, single["note"])])
            self.assertEqual(events[2:], history[december["id"]])
            for case in (january, unknown):
                self.assertEqual(self.history(case), history[case["id"]])
            for source in sources:
                self.check_source(source)

    def test_demo_roles(self):
        self.exercise(demo=True)

    def test_station_accounts(self):
        self.exercise(demo=False)


if __name__ == "__main__":
    unittest.main()
