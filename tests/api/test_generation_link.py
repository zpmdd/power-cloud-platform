"""通过临时 HTTP 服务核对虚构站点的发电、单站报表和独立上网读数。"""
import calendar
import csv
import io
import sys
import unittest
from datetime import datetime, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "services" / "api"))
import test_accounts_http
from identity import test_business


def summary(plan=None, actual=None, days=0, deviation=None, rate=None):
    """单站报表的缺项以 0 展示，存在性由独立标记表达。"""
    return dict(planKwh=plan or 0, actualKwh=actual or 0, dayCount=days,
                hasPlan=plan is not None, hasData=actual is not None,
                deviationKwh=deviation, completionRate=rate)


class GenerationLinkTest(unittest.TestCase):
    # 复用临时库、子进程和动态登录，不替换服务注册表。
    setUp = test_business.BusinessTest.setUp
    service = test_business.BusinessTest.service

    def request(self, role, path, body=None, status=200, *, method=None):
        data = test_accounts_http.AccountServerTest.request(
            self, path.lstrip("/"), headers=self.headers[role] if role else {},
            method=method or ("POST" if body is not None else "GET"), body=body, status=status)
        if status >= 400:
            self.assertTrue(isinstance(data.get("error"), str) and data["error"].strip(), path)
        return data

    def read(self, path, *, role="reviewer", sid="S1", status=200):
        return self.request(role, f"/stations/{sid}/{path}", status=status)

    def write(self, path, body, *, method="PUT", role="operator", sid="S1", status=200):
        return self.request(role, f"/stations/{sid}/{path}", body, status, method=method)

    def check_month(self, month, expected, version=0, readings=()):
        # readings 仅来自本用例实际写入的 (日, 电量, 版本)。
        days = [dict(date=f"{month}-{day:02}", kwh=value, version=v) for day, value, v in readings]
        count = calendar.monthrange(int(month[:4]), int(month[5:]))[1]
        reported = {d["date"] for d in days}
        dates = [f"{month}-{d:02}" for d in range(1, count + 1)]
        plan = expected["planKwh"] if expected["hasPlan"] else None
        state = self.read("generation?month=" + month)
        self.assertEqual(state, dict(stationId="S1", month=month, planKwh=plan, planVersion=version,
                                     missingDates=[date for date in dates if date not in reported]))
        energy = self.read("energy?month=" + month)
        self.assertEqual(energy["days"], days)
        for key in ("hasPlan", "planKwh", "actualKwh"):
            self.assertEqual(energy[key], expected[key], (month, key))
        self.assertEqual(self.read("reports?month=" + month),
                         dict(stationId="S1", month=month, **expected))
        metric = self.read("metering?month=" + month)["metrics"]["generation"]
        self.assertEqual(metric, dict(planKwh=plan, actualKwh=expected["actualKwh"] if days else None,
                                      dayCount=len(days), deviationKwh=expected["deviationKwh"],
                                      completionRate=expected["completionRate"]))
        _, *rows = csv.reader(io.StringIO(self.read("export?month=" + month)))
        self.assertEqual(rows, [["S1", d["date"], str(d["kwh"]), str(d["version"])] for d in days])
        return state

    def check_year(self, january, february, total):
        year = self.read("reports/annual?year=2032", role="manager")
        self.assertEqual((year["stationId"], year["year"]), ("S1", "2032"))
        months = [january, february] + [summary()] * 10
        self.assertEqual(year["months"], [
            dict(month=f"2032-{n:02}", cumulative=january if n == 1 else total, **values)
            for n, values in enumerate(months, 1)])
        self.assertEqual(year["total"], total)

    def test_calendar_and_cumulative_reports_across_month_boundary(self):
        with self.service(demo=True):
            for month, length in (("2100-02", 28), ("2032-02", 29), ("2032-06", 30), ("2032-01", 31)):
                with self.subTest(month=month):
                    empty = self.check_month(month, summary())
                    self.assertEqual(len(empty["missingDates"]), length)
            self.check_year(summary(), summary(), summary())

            # 一月只有实报，二月只有零计划，不能将二者跨月配对。
            self.write("generation/days/2032-01-31", dict(kwh=12, reason="虚构月末"), method="POST")
            plan = "generation/plans/2032-02"
            created = self.write(plan, dict(version=0, kwh=0, reason="虚构零计划"))
            jan, feb = summary(None, 12, 1), summary(0)
            self.check_month("2032-01", jan, readings=[(31, 12, 1)])
            self.assertEqual(created, self.check_month("2032-02", feb, 1))
            self.check_year(jan, feb, summary(0, 12, 1))

            zero = self.write("generation/days/2032-02-29", dict(kwh=0, reason="虚构实报零"), method="POST")
            self.assertEqual(zero, self.check_month("2032-02", summary(0, 0, 1, 0), 1, [(29, 0, 1)]))
            self.write(plan, dict(version=1, kwh=40, reason="虚构修订"))
            self.write(plan, dict(version=1, kwh=99, reason="虚构旧版本"), status=409)
            self.write("generation/days/2032-02-01", dict(kwh=8, reason="虚构月初"), method="POST")
            feb = summary(40, 8, 2, -32, 20)
            self.check_month("2032-02", feb, 2, [(1, 8, 1), (29, 0, 1)])
            self.check_year(jan, feb, summary(40, 20, 3, rate=20))
            # 一月缺计划，区间偏差为空。三份年报的完成率都只取二月的 8 / 40。
            for path in ("metering/annual", "reports/grid"):
                metric = self.read(path + "?year=2032")["total"]["metrics"]["generation"]
                self.assertEqual(metric, dict(planKwh=40, actualKwh=20, dayCount=3,
                                              deviationKwh=None, completionRate=20))
            self.write("generation/plans/2032-01", dict(version=0, kwh=20, reason="虚构补建"))
            jan = summary(20, 12, 1, -8, 60)
            self.check_month("2032-01", jan, 1, [(31, 12, 1)])
            self.check_year(jan, feb, summary(60, 20, 3, -40, 33.33))
            for path in ("metering/annual", "reports/grid"):
                metrics = self.read(path + "?year=2032")["total"]["metrics"]
                self.assertEqual(metrics["generation"], dict(
                    planKwh=60, actualKwh=20, dayCount=3, deviationKwh=-40, completionRate=33.33))
                self.assertIsNone(metrics["export"]["actualKwh"])
                self.assertIsNone(metrics["export"]["planKwh"])

    def check_day_history(self, date, changes, *, supplemented):
        history = self.read(f"generation/days/{date}/history")
        self.assertEqual([(h["version"], h["beforeKwh"], h["kwh"], h["reason"]) for h in history],
                         changes)
        for entry in history:
            self.assertEqual(entry["role"], "operator")
            self.assertEqual(datetime.fromisoformat(entry["at"]).utcoffset(), timedelta(hours=8))
        # 旧接口和合并日报只展示修订，不能额外插入一条虚构的初始修订。
        revisions = history[1:] if supplemented else history
        self.assertEqual(self.read(f"energy/{date}/history"), revisions)
        detail = self.read("metering/daily/" + date)
        self.assertEqual(detail["sources"]["generation"]["history"], [
            dict(before=dict(generationKwh=h["beforeKwh"]), after=dict(generationKwh=h["kwh"]),
                 version=h["version"], role=h["role"], reason=h["reason"], at=h["at"])
            for h in revisions])
        return history

    def check_merged_export(self, generation, exported, generation_version, meter_version):
        _, *rows = csv.reader(io.StringIO(self.read("metering/daily/export?month=2033-04")))
        self.assertEqual([row[:6] + row[-2:] for row in rows], [
            ["S1", "2033-04-01", "", "7", "0", "", "", "1"],
            ["S1", "2033-04-15", str(generation), str(exported), "2", "4",
             str(generation_version), str(meter_version)],
            ["S1", "2033-04-30", "0", "", "", "", "1", ""]])

    def test_independent_metering_and_generation_after_account_restart(self):
        day = "2033-04-15"
        plan, supplement = "generation/plans/2033-04", "generation/days/" + day
        target, reading = "metering/plans/2033-04", "metering/daily/" + day
        grid_paths = (target + "/history", reading + "/history", "metering/daily/2033-04-01/history",
                      "reports/grid/export?year=2033")
        power_paths = (plan + "/history", supplement + "/history", "generation?month=2033-04",
                       "energy?month=2033-04", "energy/" + day + "/history", "export?month=2033-04",
                       "reports?month=2033-04", "reports/annual?year=2033")
        with self.service():
            self.write(target, dict(version=0, kwh=54, reason="虚构上网计划"), method="POST")
            self.write("metering/daily/2033-04-01", dict(
                version=0, exportKwh=7, importKwh=0, reason="虚构仅有独立读数"), method="POST")
            self.write(reading, dict(version=0, exportKwh=20, importKwh=2, auxiliaryKwh=4,
                                     reason="虚构独立读数"), method="POST")
            self.check_month("2033-04", summary())
            grid_before = [self.read(path) for path in grid_paths]
            self.assertEqual(self.read("reports/grid?year=2033")["total"]["metrics"]["export"],
                             dict(planKwh=54, actualKwh=27, dayCount=2, deviationKwh=-27, completionRate=50))

            self.write(plan, dict(version=0, kwh=64, reason="虚构发电计划"))
            revision = dict(kwh=48, version=1, reason="虚构复核")
            self.write("energy/" + day, revision, status=404)
            self.write(supplement, dict(kwh=6, reason="虚构补录"), method="POST")
            self.write("generation/days/2033-04-30", dict(kwh=0, reason="虚构发电零"), method="POST")
            self.check_day_history(day, [(1, None, 6, "虚构补录")], supplemented=True)
            self.check_merged_export(6, 20, 1, 1)
            self.write("energy/" + day, revision)
            self.write("energy/" + day, dict(revision, kwh=9), status=409)
            self.write(supplement, dict(kwh=99, reason="虚构重复补录"), method="POST", status=409)
            self.check_month("2033-04", summary(64, 48, 2, -16, 75), 1, [(15, 48, 2), (30, 0, 1)])
            self.check_day_history(day, [(1, None, 6, "虚构补录"), (2, 6, 48, "虚构复核")],
                                   supplemented=True)
            self.assertEqual([self.read(path) for path in grid_paths], grid_before)
            self.check_merged_export(48, 20, 2, 1)
            power_before = [self.read(path) for path in power_paths]

        # 同库重启、重新登录并修订上网读数，发电与其历史必须保持原样。
        with self.service():
            self.assertEqual([self.read(path) for path in grid_paths], grid_before)
            self.assertEqual([self.read(path) for path in power_paths], power_before)
            self.write(target, dict(version=1, kwh=60, reason="虚构上网计划调整"))
            self.write(reading, dict(version=1, exportKwh=17, reason="虚构上网复核"))
            self.assertEqual([self.read(path) for path in power_paths], power_before)
            for path in ("metering/annual", "reports/grid"):
                totals = self.read(path + "?year=2033")["total"]["metrics"]
                self.assertEqual(totals["export"], dict(
                    planKwh=60, actualKwh=24, dayCount=2, deviationKwh=-36, completionRate=40))
                self.assertEqual(totals["generation"], dict(
                    planKwh=64, actualKwh=48, dayCount=2, deviationKwh=-16, completionRate=75))
            self.check_merged_export(48, 17, 2, 2)

    def test_existing_reports_and_station_scope_in_both_modes(self):
        day = "2026-10-31"
        state, plan = "generation?month=2026-10", "generation/plans/2026-10"
        supplement = "generation/days/" + day
        paths = (state, plan + "/history", supplement + "/history", "energy?month=2026-10",
                 "energy/" + day + "/history", "reports/annual?year=2026", "metering?month=2026-10")
        for demo in (True, False):
            with self.subTest(demo=demo), self.service(demo=demo):
                if not demo:
                    self.read(state, role=None, status=401)
                other = [self.read(path, sid="S2", role="manager") for path in paths]
                self.assertEqual(other[0]["stationId"], "S2")
                for path in paths:
                    self.read(path, sid="S2", role="operator", status=403)
                    if not demo:  # 此管理者账号仅获二站授权。
                        self.read(path, role="manager", status=403)

                original = self.read("energy?month=2026-10")
                last = original["days"][-1]
                self.assertEqual((last["date"], last["version"]), (day, 1))
                old = original["planKwh"]
                self.assertEqual(self.read(state)["missingDates"], [])
                self.assertEqual(self.read(supplement + "/history"), [])
                self.write("energy/" + day, dict(version=1, kwh=0, reason="虚构旧日报复核"))
                changes = [(2, last["kwh"], 0, "虚构旧日报复核")]
                first = self.check_day_history(day, changes, supplemented=False)
                edit = dict(version=1, kwh=old + 80, reason="虚构原计划复核")
                for role, sid in (("operator", "S2"), ("reviewer", "S1"), ("manager", "S2")):
                    self.write(plan, edit, role=role, sid=sid, status=403)
                    self.write(supplement, dict(kwh=1, reason="虚构补录"), method="POST",
                               role=role, sid=sid, status=403)
                self.write(supplement, dict(kwh=1, reason="虚构已有日报"), method="POST", status=409)
                self.write(plan, dict(edit, reason=" "), status=400)
                changed = self.write(plan, edit)
                self.assertEqual(changed, dict(stationId="S1", month="2026-10", missingDates=[],
                                               planKwh=old + 80, planVersion=2))
                self.write(plan, dict(edit, kwh=old + 90), status=409)
                initial, update = self.read(plan + "/history")
                self.assertEqual(initial, dict(version=1, beforeKwh=None, kwh=old,
                                               reason=None, role=None, at=None))
                self.assertEqual((update["beforeKwh"], update["kwh"], update["version"]), (old, old + 80, 2))
                self.write("energy/" + day, dict(version=2, kwh=23, reason="虚构再核"))
                changes.append((3, 0, 23, "虚构再核"))
                self.assertEqual(self.check_day_history(day, changes, supplemented=False)[:1], first)
                month = self.read("reports?month=2026-10")
                self.assertEqual((month["planKwh"], month["actualKwh"], month["dayCount"]),
                                 (old + 80, original["actualKwh"] - last["kwh"] + 23, 31))
                self.assertEqual([self.read(path, sid="S2", role="manager") for path in paths], other)
                if demo:
                    self.assertEqual([self.read(path, role="manager") for path in paths],
                                     [self.read(path) for path in paths])


if __name__ == "__main__":
    unittest.main()
