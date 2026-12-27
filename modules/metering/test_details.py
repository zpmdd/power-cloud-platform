"""仅用虚构日报核对明细合并、分月取数和下载格式。"""
import csv
import io
import json
import unittest
from unittest.mock import Mock

from modules import metering, reports


class DailyDetailsTest(unittest.TestCase):
    def test_grid_tenths_round_trip_and_totals(self):
        # 虚构原始读数在内存拆分、回读，只有内部十分位时不增加公开明细列。
        row = dict.fromkeys(metering.FIELDS["daily"])
        digits = {}
        for field, value in (("exportKwh", 0.1), ("importKwh", 12.2)):
            row[field], digits[metering.GRID_TENTHS[field]] = metering._grid_parts(value)
        self.assertEqual((row["exportKwh"], row["importKwh"]), (0, 12))
        day = dict(date="2031-01-01", version=1, generationKwh=1, generationVersion=1,
                   **metering._values("daily", dict(row, detail=json.dumps(digits))))
        self.assertNotIn("details", day)
        self.assertEqual((day["exportKwh"], day["importKwh"]), (0.1, 12.2))
        text = metering._daily_export("S1", [day], "2031-01", "wan")[2]
        header, saved = csv.reader(io.StringIO(text))
        self.assertEqual(len(header), 11)
        self.assertEqual(saved[2:5], ["0.0001", "0.00001", "0.00122"])

        parts = [metering._metric([(8, actual)], 1) for actual in (0.1, 0.2)]
        total = metering.metric_total(parts)
        self.assertEqual(json.loads(json.dumps(total)), dict(
            planKwh=16, actualKwh=0.3, dayCount=2, deviationKwh=-15.7, completionRate=1.88))
        whole = metering._metric([(1, metering._sum([0.1, 0.9]))], 2)
        self.assertIs(type(whole["actualKwh"]), int)
        self.assertIs(type(whole["deviationKwh"]), int)

    def test_daily_loss_entry_and_readback(self):
        # 只在内存传递保存参数，按同一版的主行和明细行回读，不连接数据库。
        store = Mock()
        store.execute.return_value = []
        details = dict(dispatchLimitLossKwh=462, equipmentFaultLossKwh=0)
        body = dict(version=0, reason="虚构日报填报", curtailedKwh=810, faultLossKwh=75, details=details)
        saved = metering._save(store, "S1", "daily", "2028-03-02", "operator", "POST", body)
        self.assertEqual((saved["version"], saved["details"]), (1, details))

        _, main, extra = store.execute.call_args_list
        columns = ("station", "period", "version", *metering.FIELDS["daily"], "reason", "role", "at")
        row = dict(zip(columns, main.args[1]))
        self.assertEqual(extra.args[1][:3], ("S1", "2028-03-02", row["version"]))
        row["detail"] = extra.args[1][3]
        store.execute.side_effect = ([], [row], [row])
        report = metering._daily_detail(store, "S1", "2028-03-02")
        self.assertEqual(report["day"]["details"], details)
        self.assertEqual(report["sources"]["independent"]["history"][0]["after"]["details"], details)
        self.assertEqual((report["day"]["curtailedKwh"], report["day"]["faultLossKwh"]), (810, 75))
        self.assertIsNone(report["day"]["limited"])

    def test_revision_keeps_other_fields_and_original_details(self):
        original = metering._details({}, dict(
            weather="虚构晴天", irradiationMethod="虚构倾斜面", irradiationMJPerM2=12.345678,
            averageWindMs=1.25, peakLoadMW=42, externalLossKwh=130,
            onDuty="虚构班组甲、虚构班组乙", brief="虚构交班\n完成抄表", note="虚构备注"))
        row = dict.fromkeys(metering.FIELDS["daily"])
        row.update(detail=json.dumps(original), limited=0)
        before = metering._values("daily", row)
        revised = metering._details(before["details"], dict(externalLossKwh=0, note=None))
        self.assertEqual(before["details"], original)
        expected = dict(original, externalLossKwh=0)
        del expected["note"]
        self.assertEqual(revised, expected)
        self.assertEqual(metering._details(revised, {}), revised)

    def test_monthly_external_loss_counts_reported_days_only(self):
        days = [
            dict(date="2027-01-30", generationKwh=None, details=dict(externalLossKwh=234)),
            dict(date="2027-01-31", generationKwh=10, details=dict(externalLossKwh=0)),
            dict(date="2027-02-01", generationKwh=20, faultLossKwh=7, curtailedKwh=3),
        ]
        grouped = metering._group_days(["2027-01", "2027-02"], days)
        stats = reports._production_stats(None, {"id": "S1"}, grouped)
        self.assertEqual(stats["external"], {
            "2027-01": {"kwh": 234, "days": 2},
            "2027-02": {"kwh": None, "days": 0},
        })

    def test_daily_csv_appends_details_and_keeps_original_columns(self):
        first = dict(date="2027-01-01", version=1, generationKwh=8, generationVersion=1,
                     **metering._values("daily", None))
        second = dict(first, date="2027-01-02", details=dict(
            irradiationMethod="虚构水平面", externalLossKwh=125, brief="虚构巡查,完成\n虚构交班"))

        def rows(days, unit="wan"):
            text = metering._daily_export("S1", days, "2027-01", unit)[2]
            return list(csv.reader(io.StringIO(text.removeprefix("\ufeff"))))

        header, plain = rows([first])
        extended, missing, saved = rows([first, second])
        self.assertEqual(len(header), 11)
        self.assertEqual(extended[:11], header)
        self.assertEqual(missing, plain + [""] * 9)
        self.assertEqual(saved[11:], ["", "虚构水平面", "", "", "", "0.0125", "", "虚构巡查,完成\n虚构交班", ""])

        third = dict(first, date="2027-01-03", details=dict(dispatchLimitLossKwh=462, equipmentFaultLossKwh=0))
        titles, old, current = rows([second, third])
        self.assertEqual(titles, extended + ["日调度限负荷损失电量（万 kWh）", "日设备故障损失电量（万 kWh）"])
        self.assertEqual(old, saved + ["", ""])
        self.assertEqual(current[-2:], ["0.0462", "0.0000"])
        self.assertEqual(rows([third], "kwh")[1][-2:], ["462", "0"])
