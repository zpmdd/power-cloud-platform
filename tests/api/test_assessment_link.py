"""以独立本机服务核对虚构考核项快照、奖惩明细及年度双维汇总。"""
import csv
import io
import sys
import unittest
from contextlib import closing
from decimal import Decimal
from http.client import HTTPConnection
from pathlib import Path
from urllib.parse import urlencode

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "services" / "api"))
import database
from identity import test_business


BASE = "/stations/S1/assessments"
OTHER = "/stations/S2/assessments"
YEAR = "2031"
KINDS = {"reward": "奖励", "penalty": "惩罚"}
STATUSES = {"pending": "待处理", "confirmed": "已确认"}


def yuan(fen):
    return format(Decimal(fen).scaleb(-2), ".2f")


def totals(records):
    """仅根据本测试登记并核过的逐笔原值计数，不从分组接口倒推。"""
    rewards = [r["amountFen"] for r in records if r["kind"] == "reward"]
    penalties = [r["amountFen"] for r in records if r["kind"] == "penalty"]
    return dict(count=len(records), rewardCount=len(rewards), rewardFen=sum(rewards),
                penaltyCount=len(penalties), penaltyFen=sum(penalties),
                pendingCount=sum(r["status"] == "pending" for r in records),
                confirmedCount=sum(r["status"] == "confirmed" for r in records))


class AssessmentLinkTest(unittest.TestCase):
    # 共用独立子进程、随机端口和临时身份库，不继承其他业务测试。
    setUp = test_business.BusinessTest.setUp
    service = test_business.BusinessTest.service
    request = test_business.BusinessTest.request

    def download(self, path, role="reviewer"):
        with closing(HTTPConnection("127.0.0.1", self.port, timeout=5)) as client:
            client.request("GET", "/api" + path, headers=self.headers[role])
            response = client.getresponse()
            self.assertEqual(response.status, 200, path)
            self.assertEqual(response.headers.get_content_type(), "text/csv")
            self.assertEqual(response.headers.get_content_disposition(), "attachment")
            data = response.read()
        self.assertTrue(data.startswith(b"\xef\xbb\xbf"))
        header, *lines = csv.reader(io.StringIO(data.decode("utf-8-sig"), newline=""))
        self.assertIn("虚构", header[0])
        return header, lines

    def register(self, item, month, kind, fen, value=7):
        body = dict(month=month, itemId=item["id"], kind=kind, value=value,
                    amountFen=fen, note="虚构登记 · " + month)
        row = self.request("operator", BASE, body)
        expected = dict(stationId="S1", itemName=item["name"], unit=item["unit"],
                        status="pending", version=1, **body)
        note = expected.pop("note")
        self.assertEqual({k: row[k] for k in expected}, expected)
        self.assertEqual(row["history"], [dict(version=1, action="register", role="operator",
                                               at=row["registeredAt"], note=note)])
        return row

    def confirm(self, row):
        path = BASE + "/" + row["id"] + "/confirm"
        body = dict(version=row["version"], note="虚构复核 · 已确认")
        saved = self.request("reviewer", path, body)
        change = dict(action="confirm", role="reviewer", version=2,
                      note=body["note"], at=saved["history"][-1]["at"])
        self.assertEqual(saved, dict(row, status="confirmed", version=2,
                                     history=[*row["history"], change]))
        return saved

    def check_details(self, records, **filters):
        query = "?" + urlencode(filters)
        view = self.request("operator", BASE + query)
        period = "month" if "month" in filters else "year"
        self.assertEqual((view["stationId"], view[period]), ("S1", filters[period]))
        expected = list(reversed(records))
        self.assertEqual(view["records"], [
            {k: v for k, v in row.items() if k not in ("notice", "history")} for row in expected])
        amounts = totals(records)
        for key in ("rewardFen", "penaltyFen"):
            self.assertEqual(view[key], amounts[key])
        header, lines = self.download(BASE + "/export" + query)
        self.assertEqual(header[1:], ["考核月份", "考核项", "考核单位", "考核值", "奖惩类型",
                                     "金额（元）", "处理状态", "登记时间", "版本", "记录编号"])
        self.assertEqual(lines, [
            ["S1", r["month"], r["itemName"], r["unit"], str(r["value"]), KINDS[r["kind"]],
             yuan(r["amountFen"]), STATUSES[r["status"]], r["registeredAt"], str(r["version"]), r["id"]]
            for r in expected])

    def check_annual(self, records):
        self.check_details(records, year=YEAR)
        annual = self.request("reviewer", BASE + "/annual?year=" + YEAR)
        self.assertEqual((annual["stationId"], annual["year"]), ("S1", YEAR))
        total = totals(records)
        self.assertEqual(annual["total"], total)
        months = [f"{YEAR}-{i:02}" for i in range(1, 13)]
        units = sorted({row["unit"] for row in records})
        for field, title, keys in (("month", "考核月份", months), ("unit", "考核单位", units)):
            with self.subTest(group=field):
                groups = [{field: key, **totals([r for r in records if r[field] == key])} for key in keys]
                self.assertEqual(annual[field + "s"], groups)
                header, lines = self.download(BASE + f"/annual/export?year={YEAR}&group={field}")
                self.assertEqual(header[1:], ["年度", title, "奖励笔数", "奖励金额（元）", "惩罚笔数",
                                              "惩罚金额（元）", "待处理笔数", "已确认笔数", "合计笔数"])
                self.assertEqual(lines, [
                    ["S1", YEAR, g.get(field, "全年合计"), str(g["rewardCount"]), yuan(g["rewardFen"]),
                     str(g["penaltyCount"]), yuan(g["penaltyFen"]), str(g["pendingCount"]),
                     str(g["confirmedCount"]), str(g["count"])] for g in [*groups, total]])

    def check_drilldowns(self, records):
        # 逐一还原年度表中非零笔数的下钻。核对记录编号及顺序，避免同额记录相互替代。
        groups = [dict(year=YEAR)]
        groups.extend(dict(month=m) for m in sorted({r["month"] for r in records}))
        groups.extend(dict(year=YEAR, unit=u) for u in sorted({r["unit"] for r in records}))
        columns = [{}, *[dict(kind=k) for k in KINDS], *[dict(status=s) for s in STATUSES]]
        for group in groups:
            for column in columns:
                filters = {**group, **column}
                selection = [row for row in records if all(
                    row[key] == value for key, value in filters.items() if key != "year")]
                if selection:
                    with self.subTest(drill=filters):
                        self.check_details(selection, **filters)

    def test_old_and_current_units_for_one_item(self):
        month = YEAR + "-12"
        with self.service(demo=True):
            catalog = self.request("operator", BASE + "?month=" + month)["items"]
            item = catalog[0]
            original = self.register(item, month, "reward", 107)
        # 当前目录只读。停服后仅在临时库构造一笔旧版名称和计量单位快照。
        old = dict(original, itemName='虚构旧项 "甲",乙', unit="旧单位,甲 & 乙")
        with database.session(self.demo, "demo", write=True) as db:
            db.execute("UPDATE assessments_records SET itemName=?,unit=? WHERE stationId=? AND id=?",
                       (old["itemName"], old["unit"], old["stationId"], old["id"]))

        with self.service(demo=True):
            self.assertEqual(self.request("reviewer", BASE + "/" + old["id"]), old)
            current = self.register(item, month, "reward", 107)
            view = self.request("operator", BASE + "?month=" + month)
            self.assertEqual(view["items"], catalog)
            self.assertIn(old["unit"], view["availableUnits"])
            self.assertNotIn(old["unit"], {i["unit"] for i in catalog})
            self.check_annual([old, current])
            approved = self.confirm(old)
            self.check_details([approved], year=YEAR, unit=old["unit"], kind="reward", status="confirmed")
            self.check_details([], month=month, unit=old["unit"], status="pending")
            self.check_details([current], month=month, unit=item["unit"], status="pending")
            # 本站的历史单位不可成为另一站的筛选选项。
            self.assertNotIn(old["unit"], self.request("manager", OTHER)["availableUnits"])
            query = "?" + urlencode(dict(year=YEAR, unit=old["unit"]))
            for path in (OTHER, OTHER + "/export"):
                self.request("manager", path + query, status=400)
            self.request("manager", OTHER + "/" + old["id"], status=404)

        with self.service(demo=True):
            self.check_annual([approved, current])
            for row in (approved, current):
                self.assertEqual(self.request("operator", BASE + "/" + row["id"]), row)

    def test_account_confirmation_reconciles_each_month_and_unit(self):
        january, december = YEAR + "-01", YEAR + "-12"
        with self.service():
            self.check_annual([])
            first, second = self.request("operator", BASE + "?year=" + YEAR)["items"][:2]
            other_path = OTHER + "/annual/export?group=unit&year=" + YEAR
            before = self.download(other_path, "manager")
            # 同值同金额分笔登记，合计超过 32 位有符号整数。分组以考核月份为准。
            rows = [
                self.register(first, january, "reward", 999999999),
                self.register(first, january, "reward", 999999999),
                self.register(second, december, "reward", 999999999),
                self.register(second, january, "penalty", 1),
                self.register(first, december, "penalty", 109, value=3),
            ]
            self.assertEqual(len({r["id"] for r in rows}), len(rows))
            boundary = self.register(first, "2032-01", "reward", 107)
            self.check_annual(rows)
            path = BASE + "/" + rows[0]["id"]
            action = path + "/confirm"
            body = dict(version=1, note="虚构未生效意见")
            self.request("operator", action, body, status=403)
            self.request("reviewer", action, dict(body, version=2), status=409)
            rows[0] = self.confirm(rows[0])
            rows[-1] = self.confirm(rows[-1])
            self.request("reviewer", action, body, status=409)
            self.assertEqual(self.request("operator", path), rows[0])
            self.check_details([rows[0]], month=january, status="confirmed", kind="reward")
            self.check_details([rows[1]], year=YEAR, unit=first["unit"], status="pending")
            self.check_details([rows[-1]], year=YEAR, unit=first["unit"], kind="penalty")
            self.check_details([boundary], year="2032")
            self.check_annual(rows)
            self.check_drilldowns(rows)
            self.assertEqual(self.download(other_path, "manager"), before)
            self.request("operator", other_path, status=403)
            self.request("manager", BASE + "/annual?year=" + YEAR, status=403)
            self.request("manager", OTHER + "/" + rows[0]["id"], status=404)
            self.request(None, BASE + "/export?year=" + YEAR, status=401)

        with self.service():
            self.check_annual(rows)
            for row in [*rows, boundary]:
                self.assertEqual(self.request("reviewer", BASE + "/" + row["id"]), row)


if __name__ == "__main__":
    unittest.main()
