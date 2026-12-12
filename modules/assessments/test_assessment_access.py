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
