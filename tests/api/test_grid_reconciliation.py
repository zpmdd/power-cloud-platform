"""用独立的虚构站点 HTTP 实例，从逐日读数核对发电与上下网报表。"""
import csv
import io
import unittest

if __package__:
    from . import test_http
else:
    import test_http


MONTH = "2026-11"
NOVEMBER = "year=2026&startMonth=11&endMonth=11"


def rate(actual, plan):
    """仅用整数校验百分数末位，避免依赖被测模块的舍入函数。"""
    if actual is None or not plan:
        return None
    hundredths, remainder = divmod(actual * 10000, plan)
    return (hundredths + int(2 * remainder >= plan)) / 100


def expected_metrics(months):
    """独立按每天、每月的原值求和，完成率排除计划非正或无实报的月份。"""
    metrics = {}
    for kind in ("generation", "export", "import", "auxiliary"):
        field = kind + "Kwh"
        readings, plans = [], []
        paired_actual = paired_plan = 0
        same_months = True
        for month in months:
            daily = [day[field] for day in month["days"] if day[field] is not None]
            plan = month["metrics"][kind]["planKwh"]
            readings.extend(daily)
            if plan is not None:
                plans.append(plan)
            if bool(daily) != (plan is not None):
                same_months = False
            if plan and daily:
                paired_actual += sum(daily)
                paired_plan += plan
        total = sum(readings) if readings else None
        target = sum(plans) if plans else None
        metrics[kind] = dict(actualKwh=total, planKwh=target, dayCount=len(readings),
                             deviationKwh=total - target if same_months and plans else None,
                             completionRate=rate(paired_actual, paired_plan))
    return metrics


class GridReconciliationTest(unittest.TestCase):
    # 复用真实服务进程、随机端口与临时库，不继承或重复运行基础用例。
    setUp = test_http.ApiTest.setUp
    start_server = test_http.ApiTest.start_server
    stop_server = staticmethod(test_http.ApiTest.stop_server)
    request = test_http.ApiTest.request
    get = test_http.ApiTest.get
    evidence = test_http.ApiTest.evidence
    check_export = test_http.ApiTest.check_export

    def grid(self, query="year=2026", sid="S1", role="reviewer"):
        base = f"/{sid}/reports/grid"
        result = self.get(base + "?" + query, role=role)
        self.assertEqual((result["stationId"], result["year"]), (sid, "2026"))
        text = self.get(base + "/export?" + query, role=role, mime="text/csv")
        header, *rows = csv.reader(io.StringIO(text))
        self.assertIn("虚构", header[0])
        expected = []
        if result["months"]:
            for row in [*result["months"], result["total"]]:
                export = row["metrics"]["export"]
                imported = row["metrics"]["import"]
                plan, actual = export["planKwh"], export["actualKwh"]
                status = ""
                if "month" in row:
                    status = "不可比" if not plan or actual is None else ("已完成" if actual >= plan else "未完成")
                percent = export["completionRate"]
                cells = [sid, row.get("month", "合计"), plan, actual, imported["actualKwh"],
                         export["deviationKwh"], None if percent is None else f"{percent:.2f}",
                         status, export["dayCount"], imported["dayCount"], row["calendarDays"]]
                expected.append(["" if value is None else str(value) for value in cells])
        self.assertEqual(rows, expected, query)
        return result

    def read_baseline(self):
        # 参考数据只取初始计划和逐日值。后续仅在本地按成功的输入调整对应字段。
        self.months = [self.get(f"/S1/metering?month=2026-{n:02}") for n in range(1, 13)]
        self.nov = self.months[10]
        self.other = self.grid(sid="S2", role="manager")
        self.other_days = self.get("/S2/metering?month=" + MONTH, role="manager")["days"]
        self.energy = self.get("/S1/energy?month=" + MONTH)
        self.assertEqual(self.nov["metrics"]["generation"]["planKwh"], self.energy["planKwh"])
        self.assertEqual([dict(date=d["date"], kwh=d["generationKwh"], version=d["generationVersion"])
                          for d in self.nov["days"]], self.energy["days"])

    def revise(self, day, **values):
        path = "/S1/metering/daily/" + day["date"]
        body = dict(version=day["version"], reason="虚构分项读数复核", **values)
        self.request("PUT", path, body, role="reviewer", status=403)
        self.request("PUT", path, body)
        self.request("PUT", path, body, status=409)
        day.update(version=day["version"] + 1, **values)

    def set_plan(self, plan):
        path = "/S1/metering/plans/" + MONTH
        body = dict(version=self.nov["exportPlanVersion"], kwh=plan, reason="虚构上网计划复核")
        self.request("PUT", path, body)
        self.request("PUT", path, body, status=409)
        self.nov["metrics"]["export"]["planKwh"] = plan
        self.nov["exportPlanVersion"] += 1

    def check_station_and_daily_export(self):
        self.assertEqual(self.grid(sid="S2", role="manager"), self.other)
        self.assertEqual(self.get("/S2/metering?month=" + MONTH, role="manager")["days"], self.other_days)
        text = self.get("/S1/metering/daily/export?month=" + MONTH + "&unit=kwh",
                        role="reviewer", mime="text/csv")
        _, *rows = csv.reader(io.StringIO(text))
        fields = ("date", "generationKwh", "exportKwh", "importKwh", "auxiliaryKwh")
        expected = [["S1", *("" if d[k] is None else str(d[k]) for k in fields)] for d in self.nov["days"]]
        self.assertEqual([row[:6] for row in rows], expected)

    def reconcile(self):
        monthly = self.get("/S1/metering?month=" + MONTH)
        self.assertEqual(monthly["days"], self.nov["days"])
        expected = expected_metrics([self.nov])
        self.assertEqual(monthly["metrics"], expected)
        single = self.grid(NOVEMBER)
        self.assertEqual(len(single["months"]), 1)
        self.assertEqual(single["months"][0]["month"], MONTH)
        self.assertEqual(single["months"][0]["exportPlanVersion"], self.nov["exportPlanVersion"])
        self.assertEqual(single["months"][0]["metrics"], expected)
        self.assertEqual(single["total"]["metrics"], expected)

        generation = self.get("/S1/reports?month=" + MONTH)
        yearly = self.get("/S1/reports/annual?year=2026")
        for row, metrics in ((generation, expected),
                             (yearly["months"][10], expected),
                             (yearly["months"][10]["cumulative"], expected_metrics(self.months[:11])),
                             (yearly["total"], expected_metrics(self.months))):
            self.assertEqual({k: row[k] for k in expected["generation"]}, metrics["generation"])

        annual = self.grid()
        self.assertEqual([m["month"] for m in annual["months"]], [m["month"] for m in self.months])
        for month, row in zip(self.months, annual["months"]):
            self.assertEqual(row["metrics"], expected_metrics([month]), month["month"])
        self.assertEqual(annual["total"]["metrics"], expected_metrics(self.months))
        self.assertEqual(annual, self.get("/S1/metering/annual?year=2026"))
        self.check_station_and_daily_export()
        return annual

    def test_same_day_independent_corrections_and_half_up(self):
        self.read_baseline()
        # 两份计划分别能精确表示 3889 / 4000 = 97.225%，无需浮点逼近。
        export_plan = 4_720_000
        self.set_plan(export_plan)
        before = self.reconcile()
        day = self.nov["days"][0]
        target = self.energy["planKwh"] * 3889 // 4000
        self.assertEqual(target * 4000, self.energy["planKwh"] * 3889)
        change = target - sum(r["kwh"] for r in self.energy["days"])
        body = dict(version=day["generationVersion"], kwh=day["generationKwh"] + change,
                    reason="虚构发电日值复核")
        path = "/S1/energy/" + day["date"]
        self.request("PUT", path, body, role="reviewer", status=403)
        updated = self.request("PUT", path, body)
        self.request("PUT", path, body, status=409)
        day.update(generationKwh=body["kwh"], generationVersion=body["version"] + 1)
        self.assertEqual(updated["actualKwh"], target)
        corrected = self.reconcile()
        self.assertEqual(corrected["months"][10]["metrics"]["generation"]["completionRate"], 97.23)
        for kind in ("export", "import", "auxiliary"):
            self.assertEqual(before["total"]["metrics"][kind], corrected["total"]["metrics"][kind])

        export_target = export_plan * 3889 // 4000
        self.assertEqual(export_target * 4000, export_plan * 3889)
        self.revise(day, exportKwh=export_target - sum(d["exportKwh"] for d in self.nov["days"][1:]))
        final = self.reconcile()
        self.assertEqual(final["months"][10]["metrics"]["export"]["completionRate"], 97.23)
        self.assertEqual(self.get("/S1/energy?month=" + MONTH), updated)
        self.check_export(updated, "reviewer")
        self.assertEqual(self.grid(NOVEMBER + "&status=behind")["months"], [final["months"][10]])
        self.assertEqual(self.grid(NOVEMBER + "&status=reached")["months"], [])
        for path in ("/S2/reports/grid", "/S2/reports/grid/export"):
            self.get(path + "?" + NOVEMBER, status=403)
        for path in ("/S1/reports/grid", "/S1/reports/grid/export"):
            self.get(path + "?year=2026&startMonth=12&endMonth=11", status=400)
        self.evidence(generationKwh=target, exportKwh=export_target, rate=97.23,
                      generationYear=final["total"]["metrics"]["generation"]["actualKwh"],
                      exportYear=final["total"]["metrics"]["export"]["actualKwh"])

    def test_missing_then_reported_zero_and_zero_plan(self):
        self.read_baseline()
        day = next(d for d in self.nov["days"] if d["auxiliaryKwh"] is None)
        self.revise(day, exportKwh=None, importKwh=None)
        missing = self.reconcile()["months"][10]["metrics"]
        self.revise(day, exportKwh=0, importKwh=0, auxiliaryKwh=0)
        reported = self.reconcile()["months"][10]["metrics"]
        for kind in ("export", "import", "auxiliary"):
            self.assertEqual(missing[kind]["actualKwh"], reported[kind]["actualKwh"])
            self.assertEqual(missing[kind]["dayCount"] + 1, reported[kind]["dayCount"])

        self.set_plan(0)
        unknown = self.grid(NOVEMBER + "&status=unknown")
        self.assertEqual(unknown["months"], [self.get("/S1/metering/annual?" + NOVEMBER)["months"][0]])
        self.assertEqual(unknown["total"]["metrics"], expected_metrics([self.nov]))
        self.assertIsNone(unknown["months"][0]["metrics"]["export"]["completionRate"])
        self.assertEqual(self.grid(NOVEMBER + "&status=behind")["months"], [])
        # 零计划月保留上网实绩，报表全年完成率只比较其余正计划月。
        annual = self.grid()
        expected = expected_metrics(self.months)
        self.assertEqual(annual["total"]["metrics"], expected)
        self.assertEqual(self.get("/S1/energy?month=" + MONTH), self.energy)
        self.check_station_and_daily_export()
        self.evidence(exportYear=expected["export"]["actualKwh"],
                      comparableYear=expected["export"]["actualKwh"] - reported["export"]["actualKwh"],
                      rate=expected["export"]["completionRate"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
