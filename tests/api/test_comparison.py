"""在真实临时 HTTP 服务核对虚构站点的多站电量对照、授权范围和重查版本。"""
import secrets
import unittest
from contextlib import contextmanager
from urllib.parse import urlencode

if __package__:
    from . import test_energy_snapshot, test_grid_reconciliation
else:
    import test_energy_snapshot
    import test_grid_reconciliation

from identity import create_account


BASE = "/reports/comparison?"
BOTH = ("S1", "S2")
NOVEMBER = "year=2026&startMonth=11&endMonth=11"


def query(sites=BOTH, period=NOVEMBER):
    return BASE + urlencode({"station": sites}, doseq=True) + "&" + period


class ComparisonTest(unittest.TestCase):
    # 复用电量测试的独立服务、临时身份库、业务修订及逐笔操作记录校验。
    setUp = test_energy_snapshot.EnergySnapshotTest.setUp
    revise = test_energy_snapshot.EnergySnapshotTest.revise

    @contextmanager
    def station(self, demo):
        with self.api.station(demo):
            self.reader = "manager"
            if not demo:
                # 原夹具的两名管理者各限一站，另建同角色且可读两站的临时身份。
                fields = dict(username=secrets.token_hex(12), password=secrets.token_urlsafe(32))
                create_account(self.api.accounts, **fields, role="manager", stations=BOTH)
                login = self.api.request(None, "/login", fields)
                self.assertEqual(login["stations"], list(BOTH))
                self.reader = "both"
                self.api.headers[self.reader] = {"Authorization": "Bearer " + login["token"]}
            self.assertEqual([s["id"] for s in self.api.request(self.reader, "/stations")], list(BOTH))
            yield

    def read(self, path, snapshot=None, *, role=None, status=200):
        if snapshot is not None:
            path += "&snapshot=" + snapshot
        value = self.api.request(role or self.reader, path, status=status)
        if status == 200:
            self.assertRegex(value.get("snapshot", ""), r"^[a-f0-9]{64}\Z")
        else:
            # 整次拒绝，不应带回已授权站点的部分明细或可用摘要。
            self.assertEqual(set(value), {"error"})
            if status == 409:
                self.assertIn("刷新", value["error"])
        return value

    def check_grid(self, sites=BOTH, year="2026", start=11, end=11):
        period = urlencode(dict(year=year, startMonth=start, endMonth=end))
        path = query(sites, period)
        value = self.read(path)
        stations = []
        for sid in sites:
            base = f"/stations/{sid}/"
            profile = self.api.request(self.reader, base + "sites")
            grid = self.api.request(self.reader, base + "reports/grid?" + period + "&status=all")
            self.assertEqual((grid["stationId"], grid["year"]), (sid, year))
            self.assertRegex(grid["snapshot"], r"^[a-f0-9]{64}\Z")
            self.assertEqual([m["month"] for m in grid["months"]],
                             [f"{year}-{m:02}" for m in range(start, end + 1)])
            stations.append(dict(stationId=sid, name=profile["name"], capacityMW=profile["capacityMW"],
                                 owner=profile["owner"], grid=grid))
        self.assertEqual(value, dict(year=year, startMonth=start, endMonth=end,
                                     stations=stations, snapshot=value["snapshot"]))
        self.assertEqual(self.read(path, value["snapshot"]), value)
        return value

    def test_station_order_scope_and_narrower_account_authorization(self):
        for demo in (True, False):
            with self.subTest(demo=demo), self.station(demo):
                report = self.check_grid()
                token = report["snapshot"]
                reverse = self.check_grid(BOTH[::-1])
                self.assertEqual(reverse["stations"], report["stations"][::-1])
                self.assertNotEqual(reverse["snapshot"], token)
                self.read(query(BOTH[::-1]), token, status=409)
                self.assertEqual([s["grid"]["months"][0]["metrics"]["generation"]["actualKwh"]
                                  for s in report["stations"]], [5459280, 4094460])
                singles = {}
                for row in report["stations"]:
                    sid = row["stationId"]
                    singles[sid] = self.check_grid((sid,))
                    self.assertEqual(singles[sid]["stations"], [row])
                    self.read(query((sid,)), token, status=409)
                    self.read(query(), singles[sid]["snapshot"], status=409)
                    self.read(query(), row["grid"]["snapshot"], status=409)
                limited = {"operator": "S1", "reviewer": "S1"}
                if not demo:
                    limited.update(reader="S1", manager="S2")
                    self.api.request(None, query(), status=401)
                for role, allowed in limited.items():
                    other = "S2" if allowed == "S1" else "S1"
                    self.assertEqual(self.read(query((allowed,)), role=role), singles[allowed])
                    self.read(query((other,)), role=role, status=403)
                    for order in (BOTH, BOTH[::-1]):
                        self.read(query(order), role=role, status=403)
                    self.read(query(), token, role=role, status=403)
                for sites in (("S9",), ("S1", "S9"), ("S9", "S2")):
                    self.read(query(sites), status=403)
                self.assertEqual(self.read(query(), token), report)

    def test_normalized_months_explicit_parameters_and_snapshot_errors(self):
        for demo in (True, False):
            with self.subTest(demo=demo), self.station(demo):
                original = self.check_grid(start=1, end=9)
                token = original["snapshot"]
                padded = BASE + "endMonth=09&station=S1&year=2026&station=S2&startMonth=01"
                self.assertEqual(self.read(padded, token), original)
                full = self.check_grid(start=1, end=12)
                for early, year in zip(original["stations"], full["stations"]):
                    self.assertEqual(early["grid"]["months"], year["grid"]["months"][:9])
                    self.assertEqual(year["grid"]["total"]["calendarDays"], 365)
                for period in ("year=2026&startMonth=2&endMonth=9", "year=2026&startMonth=1&endMonth=10",
                               "year=2025&startMonth=1&endMonth=9"):
                    self.read(query(period=period), token, status=409)
                for invalid in ("", "a" * 63, "F" * 64, token + "&snapshot=" + token):
                    self.read(padded, invalid, status=400)
                for sites in (("",), (" ",), ("S1", ""), ("S2", "S2"), ("S1", "S2", "S1")):
                    self.read(query(sites), status=400)
                self.read(BASE + NOVEMBER, status=400)
                for period in ("startMonth=1&endMonth=12", "year=2026&startMonth=1", "year=2026&endMonth=12",
                               "year=0000&startMonth=1&endMonth=12", "year=2026&startMonth=0&endMonth=1",
                               "year=2026&startMonth=001&endMonth=12", "year=2026&startMonth=1&endMonth=13",
                               "year=2026&startMonth=12&endMonth=11"):
                    self.read(query(period=period), status=400)
                for extra in ("year=2026", "startMonth=11", "endMonth=11", "status=all", "unit=kwh"):
                    self.read(query() + "&" + extra, status=400)
                for method in ("POST", "PUT"):
                    self.api.request(self.reader, query(), {}, status=405, method=method)
                self.assertEqual(self.read(padded, token), original)

    def test_zero_and_missing_readings_keep_all_months_including_leap_day(self):
        period = "year=2032&startMonth=1&endMonth=3"
        for demo in (True, False):
            with self.subTest(demo=demo), self.station(demo):
                blank = self.check_grid(year="2032", start=1, end=3)
                day = "2032-02-29"
                # 一月仅有发电计划，二月无计划但实报零，三月计划为零且无日报。
                plan = dict(version=0, kwh=100, reason="虚构月计划")
                self.api.send("generation/plans/2032-01", plan, method="PUT")
                self.api.changed("plan", ("新建发电计划", "2032-01", 1, "operator"))
                self.api.send("generation/days/" + day, dict(kwh=0, reason="虚构零发电读数"))
                self.api.changed("energy", ("补录发电日报", day, 1, "operator"))
                data = dict(version=0, exportKwh=0, importKwh=0, auxiliaryKwh=0, limited=False,
                            curtailedKwh=0, faultLossKwh=0, reason="虚构零读数")
                self.api.send("metering/daily/" + day, data)
                self.api.changed("reading", ("新增独立计量日报", day, 1, "operator"))
                self.api.send("metering/plans/2032-03", dict(plan, kwh=0))
                self.api.changed("gridPlan", ("新建上网计划", "2032-03", 1, "operator"))
                self.read(query(period=period), blank["snapshot"], status=409)
                result = self.check_grid(year="2032", start=1, end=3)
                self.assertEqual(result["stations"][1], blank["stations"][1])
                grid = result["stations"][0]["grid"]
                raw = [self.api.send("metering?month=" + row["month"]) for row in grid["months"]]
                self.assertEqual(grid["total"]["metrics"], test_grid_reconciliation.expected_metrics(raw))
                self.assertEqual([m["calendarDays"] for m in grid["months"]], [31, 29, 31])
                jan, feb, mar = grid["months"]
                self.assertEqual(jan["metrics"]["generation"]["planKwh"], 100)
                self.assertEqual(mar["metrics"]["export"]["planKwh"], 0)
                for kind in ("generation", "export", "import", "auxiliary"):
                    for month in (jan, mar):
                        metric = month["metrics"][kind]
                        self.assertEqual((metric["actualKwh"], metric["dayCount"]), (None, 0))
                    self.assertEqual(feb["metrics"][kind], dict(planKwh=None, actualKwh=0, dayCount=1,
                                                                completionRate=None, deviationKwh=None))
                self.assertEqual(feb["analysis"], dict(limitedDays=0, flagDays=1, curtailedKwh=0,
                                                       curtailedDays=1, faultLossKwh=0, faultLossDays=1))

    def test_recheck_tracks_source_versions_after_restoring_values_and_reopening(self):
        # 故意把被修订的站排在第二位，避免只核第一站也能通过。
        order = BOTH[::-1]
        path = query(order)
        october = query(period="year=2026&startMonth=10&endMonth=10")
        day = test_energy_snapshot.DAY
        for demo in (True, False):
            with self.subTest(demo=demo):
                with self.station(demo):
                    original = self.check_grid(order)
                    other_month = self.read(october)
                    other_site = self.read(query(("S2",)))
                    site = self.api.send("sites")
                    edit = dict(version=site["version"], ownerAlias="虚构临时别名",
                                description=site["description"], status=site["status"])
                    changed = self.api.send("sites", edit, method="PUT")
                    self.api.changed("site", ("修订站点档案", "S1", changed["version"], "operator"))
                    self.assertNotEqual(changed["ownerAlias"], site["owner"])
                    self.assertEqual(self.read(path, original["snapshot"]), original)

                    # 两种日报和发电计划的版本不在展示值内，仍须使整张表过期。
                    monthly = self.api.send("metering?month=2026-11")
                    reading = next(row for row in monthly["days"] if row["date"] == day)
                    metrics = monthly["metrics"]
                    current = original
                    for source, field, amount in (
                            ("energy/" + day, "kwh", reading["generationKwh"]),
                            ("metering/daily/" + day, "exportKwh", reading["exportKwh"]),
                            ("generation/plans/2026-11", "kwh", metrics["generation"]["planKwh"]),
                            ("metering/plans/2026-11", "kwh", metrics["export"]["planKwh"])):
                        with self.subTest(source=source):
                            before = current
                            self.revise(source, 1, **{field: amount + 1})
                            self.read(path, before["snapshot"], status=409)
                            interim = self.read(path)
                            self.revise(source, 2, **{field: amount})
                            self.read(path, interim["snapshot"], status=409)
                            self.read(path, before["snapshot"], status=409)
                            current = self.check_grid(order)
                            self.assertEqual(current["stations"][0], original["stations"][0])
                            old = before["stations"][1]["grid"]
                            new = current["stations"][1]["grid"]
                            self.assertNotEqual(old["snapshot"], new["snapshot"])
                            restored = dict(old, snapshot=new["snapshot"])
                            if source.startswith("metering/plans/"):
                                restored["months"] = [dict(old["months"][0], exportPlanVersion=3)]
                            self.assertEqual(new, restored)
                    self.assertEqual(self.read(october, other_month["snapshot"]), other_month)
                    self.assertEqual(self.read(query(("S2",)), other_site["snapshot"]), other_site)
                    single = self.check_grid(("S1",))
                with self.api.service(demo=demo):
                    self.assertEqual(self.read(query(("S1",)), single["snapshot"], role="reviewer"), single)


if __name__ == "__main__":
    unittest.main()
