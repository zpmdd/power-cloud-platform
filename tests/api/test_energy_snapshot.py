"""虚构站点的管理者查看报表后，运行员修订。通过真实 HTTP 核对列表和下载版本。"""
import csv
import io
import unittest
from typing import NamedTuple

if __package__:
    from . import test_activity_link
else:
    import test_activity_link


class Report(NamedTuple):
    query: str
    export: str


def energy(month):
    return Report(f"energy?month={month}&includeGeneration=1", f"export?month={month}")


def metering(query):
    source = "metering" if query.startswith("month=") else "metering/daily"
    return Report(source + "?" + query, "metering/daily/export?" + query)


def grid(query):
    return Report("reports/grid?" + query, "reports/grid/export?" + query)


DAY = "2026-11-09"
DATES = "startDate=2026-11-01&endDate=2026-11-30"
NOVEMBER = "year=2026&startMonth=11&endMonth=11"
ENERGY = energy("2026-11")
MONTH = metering("month=2026-11")
RANGE = metering(DATES)
UNLIMITED = metering(DATES + "&curtailed=false")
GRID = grid(NOVEMBER)
BEHIND = grid(NOVEMBER + "&status=behind")
REACHED = grid(NOVEMBER + "&status=reached")
YEAR = grid("year=2026")


def readings(metrics):
    return tuple(metrics[key]["actualKwh"] for key in ("generation", "export", "import"))


class EnergySnapshotTest(unittest.TestCase):
    def setUp(self):
        # 复用独立服务、临时身份库和两站管理者，同时核对查询及失败未追加操作。
        self.api = test_activity_link.ActivityLinkTest()
        self.addCleanup(self.api.doCleanups)
        self.api.setUp()

    def get(self, path, site="S1", status=200):
        role = self.api.reader if site == "S1" else "manager"
        return self.api.request(role, f"/stations/{site}/{path}", status=status)

    def read(self, report, site="S1"):
        value = self.get(report.query, site)
        self.assertEqual(value["stationId"], site)
        self.assertRegex(value.get("snapshot", ""), "^[a-f0-9]{64}$", report.query)
        return value

    def download(self, report, snapshot, *, site="S1", status=200, unit=None):
        url = report.export
        if unit:
            url += "&unit=" + unit
        if snapshot is not None:
            url += "&snapshot=" + snapshot
        data = self.get(url, site, status)
        if status == 409:
            self.assertIn("刷新", data["error"])
        if status == 200:
            self.assertIsInstance(data, str)
            header, *rows = csv.reader(io.StringIO(data))
            self.assertIn("虚构", header[0])
            self.assertTrue(all(row[0] == site for row in rows))
            return rows

    def current_csv(self, report, value):
        rows = self.download(report, value["snapshot"])
        # 旧调用省略快照时仍可获取当前数据。
        self.assertEqual(self.download(report, None), rows)
        return rows

    def reread(self, report, previous):
        self.download(report, previous["snapshot"], status=409)
        current = self.read(report)
        self.assertNotEqual(current["snapshot"], previous["snapshot"])
        return current

    def revise(self, path, version, **changes):
        body = dict(changes, version=version, reason="虚构电量复核")
        saved = self.api.send(path, body, method="PUT")
        self.api.send(path, body, 409, method="PUT")
        source, period = path.rsplit("/", 1)
        resource, label = {
            "energy": ("energy", "修订发电日报"),
            "metering/daily": ("reading", "修订独立计量日报"),
            "generation/plans": ("plan", "修订发电计划"),
            "metering/plans": ("gridPlan", "修订上网计划"),
        }[source]
        self.api.changed(resource, (label, period, version + 1, "operator"))
        return saved

    def test_station_energy_keeps_legacy_shape_and_tracks_plan_versions(self):
        for demo in (True, False):
            with self.subTest(demo=demo), self.api.station(demo):
                plain = self.get("energy?month=2026-11")
                state = self.get("generation?month=2026-11")
                self.assertEqual(set(plain), {"stationId", "month", "hasPlan", "planKwh", "actualKwh", "days"})
                enhanced = self.read(ENERGY)
                self.assertEqual(enhanced, dict(plain, generation=state, snapshot=enhanced["snapshot"]))
                self.assertEqual(self.api.send(ENERGY.query, role="reviewer"), enhanced)
                self.assertEqual(self.get("energy"), plain)
                self.assertEqual(self.current_csv(ENERGY, enhanced), [
                    ["S1", row["date"], str(row["kwh"]), str(row["version"])] for row in plain["days"]])
                original = enhanced
                hidden = self.read(REACHED)
                plan = state["planKwh"]
                for step, amount in enumerate((plan + 1, plan)):
                    version = state["planVersion"] + step
                    saved = self.revise("generation/plans/2026-11", version, kwh=amount)
                    enhanced = self.reread(ENERGY, enhanced)
                    self.assertEqual(enhanced["generation"], saved)
                    self.assertEqual((enhanced["planKwh"], saved["planVersion"]), (amount, version + 1))
                self.assertEqual(self.get("energy?month=2026-11"), plain)
                self.assertEqual(self.reread(ENERGY, original), enhanced)
                self.assertEqual(self.reread(REACHED, hidden)["months"], [])
                self.current_csv(ENERGY, enhanced)

    def test_independent_daily_changes_move_a_month_between_statuses(self):
        for demo in (True, False):
            with self.subTest(demo=demo), self.api.station(demo):
                before = {r: self.read(r) for r in (ENERGY, MONTH, RANGE, UNLIMITED, GRID, BEHIND, REACHED, YEAR)}
                december = self.read(energy("2026-12"))
                other = self.read(MONTH, "S2")
                self.assertEqual(readings(before[MONTH]["metrics"]), (5459280, 4597225, 14536))
                self.assertEqual(readings(before[YEAR]["total"]["metrics"]), (16917168, 14705179, 40046))
                self.assertEqual(before[BEHIND]["months"], before[GRID]["months"])
                self.assertEqual(before[REACHED]["months"], [])
                self.assertEqual(len(before[UNLIMITED]["days"]), 27)
                self.assertEqual(self.current_csv(BEHIND, before[BEHIND])[0][7], "未完成")

                # 两次写入之间，发电日报已到第二版，独立读数仍是第一版。
                saved = self.revise("energy/" + DAY, 1, kwh=224933)
                updated = self.reread(ENERGY, before[ENERGY])
                self.assertEqual(self.get("energy?month=2026-11"), saved)
                self.assertEqual(updated["days"], saved["days"])
                mid = {r: self.reread(r, before[r]) for r in (MONTH, RANGE, GRID, YEAR)}
                row = next(d for d in mid[MONTH]["days"] if d["date"] == DAY)
                self.assertEqual((row["generationVersion"], row["version"]), (2, 1))
                self.assertEqual(readings(mid[GRID]["total"]["metrics"]), (5459381, 4597225, 14536))
                self.revise("metering/daily/" + DAY, 1, exportKwh=844667, importKwh=567, limited=True)
                self.assertEqual(self.read(ENERGY), updated)
                self.assertIn(["S1", DAY, "224933", "2"], self.current_csv(ENERGY, updated))
                after = {r: self.reread(r, mid.get(r, old)) for r, old in before.items() if r != ENERGY}
                self.assertEqual(after[MONTH]["days"], after[RANGE]["days"])
                self.assertEqual(readings(after[MONTH]["metrics"]), (5459381, 5297225, 14549))
                self.assertEqual(readings(after[YEAR]["total"]["metrics"]), (16917269, 15405179, 40059))
                self.assertEqual(after[GRID]["months"], after[REACHED]["months"])
                self.assertEqual(after[BEHIND]["months"], [])
                self.assertEqual(self.current_csv(BEHIND, after[BEHIND]), [])
                for report in (MONTH, RANGE):
                    rows = self.current_csv(report, after[report])
                    day = next(row for row in rows if row[1] == DAY)
                    self.assertEqual(day[2:5] + day[-2:], ["224933", "844667", "567", "2", "2"])
                filtered = self.current_csv(UNLIMITED, after[UNLIMITED])
                self.assertEqual(len(filtered), 26)
                self.assertEqual([row[1] for row in filtered], [d["date"] for d in after[UNLIMITED]["days"]])
                self.assertNotIn(DAY, [row[1] for row in filtered])
                for report in (GRID, REACHED, YEAR):
                    rows = self.current_csv(report, after[report])
                    november = next(row for row in rows if row[1] == "2026-11")
                    self.assertEqual(november[2:5] + [november[7]], ["5250000", "5297225", "14549", "已完成"])
                self.assertEqual(self.read(energy("2026-12")), december)
                self.assertIsNone(self.read(grid("year=2027"))["total"]["metrics"]["export"]["actualKwh"])
                self.assertEqual(self.read(YEAR), after[YEAR])
                self.assertEqual(self.read(MONTH, "S2"), other)

    def test_restored_values_do_not_restore_old_downloads(self):
        for demo in (True, False):
            with self.subTest(demo=demo), self.api.station(demo):
                # 9 日既不在限电结果中，11 月也未达到计划。筛选前的源数据仍可能升版。
                limited = metering(DATES + "&curtailed=true")
                unrelated = metering("startDate=2026-11-10&endDate=2026-11-30")
                unchanged = self.read(unrelated)
                views = (MONTH, RANGE, GRID, YEAR, limited, REACHED)
                for path, field, initial, versions in (
                        ("energy/" + DAY, "kwh", 224832, ("3", "1")),
                        ("metering/daily/" + DAY, "exportKwh", 144667, ("3", "3"))):
                    old = {report: self.read(report) for report in views}
                    station = self.read(ENERGY)
                    self.revise(path, 1, **{field: initial + 1})
                    self.revise(path, 2, **{field: initial})
                    for report in views:
                        current = self.reread(report, old[report])
                        rows = self.current_csv(report, current)
                        if report in (MONTH, RANGE):
                            row = next(r for r in rows if r[1] == DAY)
                            self.assertEqual(row[2:5], ["224832", "144667", "554"])
                            self.assertEqual(tuple(row[-2:]), versions)
                        else:
                            self.assertEqual(current, dict(old[report], snapshot=current["snapshot"]))
                    if field == "kwh":
                        self.reread(ENERGY, station)
                    else:
                        self.assertEqual(self.read(ENERGY), station)
                    self.assertEqual(self.read(unrelated), unchanged)

                hidden = self.read(REACHED)
                self.revise("metering/plans/2026-11", 1, kwh=5250001)
                self.revise("metering/plans/2026-11", 2, kwh=5250000)
                self.assertEqual(self.reread(REACHED, hidden)["months"], [])
                self.assertEqual(self.read(GRID)["months"][0]["exportPlanVersion"], 3)

    def test_export_scope_validation_units_and_permissions(self):
        for demo in (True, False):
            with self.subTest(demo=demo), self.api.station(demo):
                for report, changed in (
                        (ENERGY, energy("2026-12")), (MONTH, metering("month=2026-12")),
                        (RANGE, UNLIMITED), (UNLIMITED, metering(DATES.replace("-30", "-29") + "&curtailed=false")),
                        (GRID, BEHIND), (YEAR, GRID)):
                    token = self.read(report)["snapshot"]
                    self.download(changed, token, status=409)
                    self.download(report, token, site="S2", status=409)
                    for invalid in ("", "a" * 63, "A" * 64, token + "&snapshot=" + token):
                        self.download(report, invalid, status=400)
                    other = self.read(report, "S2")
                    self.download(report, other["snapshot"], site="S2")
                    for path in (report.query, report.export + "&snapshot=" + other["snapshot"]):
                        self.api.request("operator", "/stations/S2/" + path, status=403)
                        if not demo:
                            self.api.request(self.api.reader, "/stations/S2/" + path, status=403)
                    self.assertEqual(self.read(report)["snapshot"], token)
                for report in (MONTH, RANGE):
                    token = self.read(report)["snapshot"]
                    for unit, expected in (("kwh", "224832"), ("wan", "22.4832")):
                        rows = self.download(report, token, unit=unit)
                        self.assertEqual(next(row[2] for row in rows if row[1] == DAY), expected)
                normalized = grid("year=2026&startMonth=01&endMonth=12&status=all")
                self.assertEqual(self.read(normalized), self.read(YEAR))
                for path in ("reports?month=2026-11", "reports/annual?year=2026", "metering/annual?year=2026"):
                    self.assertNotIn("snapshot", self.get(path))

    def fill_empty_month(self):
        day = "2032-02-29"
        source = energy("2032-02")
        monthly = metering("month=2032-02")
        daily = metering(f"startDate={day}&endDate={day}")
        missing = grid("year=2032&startMonth=2&endMonth=2&status=behind")
        old = {r: self.read(r) for r in (source, monthly, daily, missing)}
        for report, data in old.items():
            self.assertEqual(self.current_csv(report, data), [])
            self.download(report, data["snapshot"], site="S2", status=409)
        self.assertEqual(len(old[source]["generation"]["missingDates"]), 29)
        body = dict(kwh=0, reason="虚构补录零读数")
        self.api.send("generation/days/" + day, body, 403, role=self.api.reader)
        self.api.send("generation/days/" + day, body)
        self.api.changed("energy", ("补录发电日报", day, 1, "operator"))
        first = {r: self.reread(r, value) for r, value in old.items()}
        self.assertNotIn(day, first[source]["generation"]["missingDates"])
        self.assertEqual(self.current_csv(source, first[source]), [["S1", day, "0", "1"]])
        self.assertEqual(self.current_csv(monthly, first[monthly])[0][-2:], ["1", ""])
        self.api.send("metering/daily/" + day, dict(version=0, exportKwh=0, reason="虚构零上网量"))
        self.api.changed("reading", ("新增独立计量日报", day, 1, "operator"))
        final = {source: first[source]}
        for report in (monthly, daily, missing):
            final[report] = self.reread(report, first[report])
            rows = self.current_csv(report, final[report])
            if report != missing:
                self.assertEqual(rows[0][2:5] + rows[0][-2:], ["0", "0", "", "1", "1"])
            else:
                self.assertEqual(rows, [])
        self.assertEqual(self.read(source), first[source])
        return final

    def test_empty_month_and_missing_sources_become_reported_zero(self):
        for demo in (True, False):
            with self.subTest(demo=demo):
                with self.api.station(demo):
                    final = self.fill_empty_month()
                with self.api.service(demo=demo):
                    for report, value in final.items():
                        self.assertEqual(self.api.send(report.query, role="reviewer"), value)
                        self.api.send(report.export + "&snapshot=" + value["snapshot"], role="reviewer")


if __name__ == "__main__":
    unittest.main()
