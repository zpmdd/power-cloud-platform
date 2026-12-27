"""仅用虚构日报核对明细合并、分月取数和下载格式。"""
import csv
import io
import json
import unittest

from modules import metering, reports


class DailyDetailsTest(unittest.TestCase):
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

        def rows(days):
            text = metering._daily_export("S1", days, "2027-01", "wan")[2]
            return list(csv.reader(io.StringIO(text.removeprefix("\ufeff"))))

        header, plain = rows([first])
        extended, missing, saved = rows([first, second])
        self.assertEqual(len(header), 11)
        self.assertEqual(extended[:11], header)
        self.assertEqual(missing, plain + [""] * 9)
        self.assertEqual(saved[11:], ["", "虚构水平面", "", "", "", "0.0125", "", "虚构巡查,完成\n虚构交班", ""])
