"""两个细则虚构台账在两种本机访问模式中的查询和导出。"""

import csv
import io
import unittest
from urllib.parse import urlencode

import test_accounts_http


class AssessmentAccessTests(unittest.TestCase):
    # 使用现有测试夹具的随机端口、临时业务库和一次性虚构身份。
    setUp = test_accounts_http.AccountServerTest.setUp
    start = test_accounts_http.AccountServerTest.start
    request = test_accounts_http.AccountServerTest.request
    login = test_accounts_http.AccountServerTest.login

    def test_range_summary_drilldown_and_confirmation_in_both_modes(self):
        base = "stations/S1/assessments"
        other = "stations/S2/assessments"
        period = "?year=2026&startMonth=9&endMonth=11"
        filter_query = period + "&" + urlencode(dict(unit="分钟", kind="penalty", status="pending"))
        for local in (False, True):
            with self.subTest(local=local):
                self.start(local=local)
                access = {}
                for role, site in (("operator", "S1"), ("reviewer", "S1"), ("manager", "S2")):
                    access[role] = (dict(token=self.login(role, site)) if local
                                    else dict(headers={"X-Demo-Role": role}))

                def read(suffix, role="operator", station=base, status=200):
                    result = self.request(station + suffix, **access[role], status=status)
                    if status >= 400:
                        self.assertTrue(result["error"].strip())
                    return result

                for path in ("", "/export", "/annual", "/annual/export"):
                    read(path + "?year=2026&startMonth=11&endMonth=9", status=400)
                    read(path + "?year=2026&startMonth=10", status=400)
                    read(path + period, "operator", other, 403)
                    read(path + period, "reviewer", other, 403)
                    if local:
                        self.request(base + path + period, status=401)
                        read(path + period, "manager", base, 403)
                second = read("/annual" + period, "manager", other)
                self.assertEqual(second["total"]["rewardFen"], 261200)
                summary = read("/annual" + period, "reviewer")
                self.assertEqual([row["count"] for row in summary["months"]], [0, 3, 3])
                self.assertEqual(summary["total"], dict(count=6, rewardCount=4, penaltyCount=2,
                                                        rewardFen=330100, penaltyFen=38730,
                                                        pendingCount=4, confirmedCount=2))
                pending = read(filter_query)
                self.assertEqual([row["month"] for row in pending["records"]], ["2026-11", "2026-10"])
                self.assertEqual(pending["penaltyFen"], 38730)
                downloads = [("/export" + filter_query, pending["snapshot"])]
                for group in ("month", "unit"):
                    downloads.append(("/annual/export" + period + "&group=" + group, summary["snapshot"]))
                for url, snapshot in downloads:
                    checked = url + "&snapshot=" + snapshot
                    self.assertEqual(read(checked, "reviewer"), read(url))
                    read(checked + "&snapshot=" + snapshot, status=400)
                    read(checked, "operator", other, 403)
                    read(checked, "manager", other, 409)
                    if local:
                        read(checked, "manager", base, 403)
                        self.request(base + checked, status=401)
                row = pending["records"][0]
                path = base + "/" + row["id"] + "/confirm"
                body = dict(note="虚构月份范围核对", version=row["version"])
                for role, status in (("operator", 403), ("reviewer", 200), ("reviewer", 409)):
                    self.request(path, **access[role], method="POST", body=body, status=status)
                for url, snapshot in downloads:
                    self.assertIn("刷新", read(url + "&snapshot=" + snapshot, status=409)["error"])
                details = list(csv.reader(io.StringIO(read("/export" + filter_query, "reviewer"))))
                self.assertEqual(len(details), 2)
                self.assertEqual(details[1][1:4], ["2026-10", "调节响应", "分钟"])
                self.assertEqual(details[1][6:8], ["180.25", "待处理"])
                self.assertEqual(read(filter_query)["records"], pending["records"][1:])
                after = read("/annual" + period)
                self.assertEqual(after["total"], dict(summary["total"], pendingCount=3, confirmedCount=3))
                for group in ("month", "unit"):
                    url = "/annual/export" + period + "&group=" + group
                    lines = list(csv.reader(io.StringIO(read(url + "&snapshot=" + after["snapshot"]))))
                    self.assertEqual(lines[-1], ["S1", "2026-09 至 2026-11", "区间合计", "4", "3301.00",
                                                 "2", "387.30", "3", "3", "6"])
                # 登记同值新单，待处理列表的笔数和金额恢复原值，编号已经改变。
                entry = {key: row[key] for key in ("month", "itemId", "kind", "value", "amountFen")}
                saved = self.request(base, **access["operator"], method="POST",
                                     body=dict(entry, note="虚构样例 · 同额新登记"))
                current = read(filter_query)
                self.assertEqual((len(current["records"]), current["penaltyFen"]), (2, 38730))
                self.assertNotEqual(saved["id"], row["id"])
                url = "/export" + filter_query + "&snapshot="
                read(url + pending["snapshot"], status=409)
                rows = list(csv.reader(io.StringIO(read(url + current["snapshot"]))))
                self.assertEqual([r[-1] for r in rows[1:]], [r["id"] for r in current["records"]])
                self.assertIn(saved["id"], {r[-1] for r in rows[1:]})
                self.assertEqual(read("/annual" + period, "manager", other), second)

    def test_access_modes_and_filtered_downloads(self):
        base = "stations/S1/assessments"
        other = "stations/S2/assessments"
        query = "?" + urlencode(dict(year="2027", unit="分钟", status="confirmed"))
        self.start(local=False)
        demo = self.request(base + "/annual?year=2026")
        self.request(other + "/export?year=2026", status=403)
        csv_text = self.request(other + "/annual/export?year=2026&group=unit", headers={"X-Demo-Role": "manager"})
        self.assertEqual(list(csv.reader(io.StringIO(csv_text)))[-1][0], "S2")

        self.start()
        operator = self.login("operator", "S1")
        reviewer = self.login("reviewer", "S1")
        manager = self.login("manager", "S2")
        self.assertEqual(self.request(base + "/annual?year=2026", operator), demo)
        for suffix in ("/annual", "/export" + query, "/annual/export?year=2026&group=month"):
            self.request(base + suffix, status=401)
            self.request(base + suffix, manager, status=403)
            self.request(other + suffix, operator, status=403)
            self.request(other + suffix, reviewer, status=403)
            self.request(other + suffix, manager)
        entry = dict(month="2027-01", itemId="S1-I2", value=3, kind="reward", amountFen=29, note="虚构登记")
        self.request(other, manager, method="POST", body=dict(entry, itemId="S2-I2"), status=403)
        row = self.request(base, operator, method="POST", body=entry)
        path = base + "/" + row["id"] + "/confirm"
        confirm = dict(version=row["version"], note="虚构核对")
        self.request(path, operator, method="POST", body=confirm, status=403)
        self.request(path, reviewer, method="POST", body=confirm)
        self.request(path, reviewer, method="POST", body=confirm, status=409)
        details = list(csv.reader(io.StringIO(self.request(base + "/export" + query, reviewer))))
        self.assertEqual(len(details), 2)
        self.assertEqual(details[1][5:8], ["奖励", "0.29", "已确认"])
        self.assertEqual(details[1][-1], row["id"])
        self.assertEqual(self.request(base + "/annual?year=2027", operator)["total"]["confirmedCount"], 1)
        self.request("logout", reviewer, method="POST", body={})
        self.request(base + "/export" + query, reviewer, status=401)
