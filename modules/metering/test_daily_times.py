"""虚构生产日报的时间投影和导出，不连接数据库。"""
import csv
import io
import unittest

from modules import metering


class DailyTimeTest(unittest.TestCase):
    def test_report_dates_and_recorded_times(self):
        day, old = "2028-02-29", "2028-02-28"
        values = dict.fromkeys(metering.FIELDS["daily"])
        days = [dict(date=old, generationVersion=2, version=None, generationKwh=0, **values),
                dict(date=day, generationVersion=3, version=1, generationKwh=12, **values)]
        days[1]["exportKwh"] = 0
        times = metering._project_times(
            days, [(old, 2, "2028-02-29T14:00:00+08:00"), (day, 1, "2028-02-29T16:30:00Z"),
                   (day, 2, "2028-03-01T09:15:00+08:00"), (day, 3, "2028-03-01T10:30:00+08:00")],
            [(day, 1, "2028-03-01T11:00:00+08:00")])
        self.assertIsNone(times[old]["generationFirstAt"])
        self.assertEqual(times[day]["generationFirstAt"], "2028-03-01 00:30:00")
        self.assertEqual(times[day]["generationRevisedAt"], "2028-03-01 10:30:00")
        self.assertIsNone(times[day]["independentRevisedAt"])

        def export(*extra):
            _, _, text = metering._daily_export("虚构示例站", days, "虚构日报", "kwh", *extra)
            return list(csv.reader(io.StringIO(text)))

        header, prior, current = export(times)
        self.assertIn("所属日", header[1])
        self.assertTrue(all("东八区" in label for label in header[-4:]))
        self.assertEqual(prior[-4:], ["", "2028-02-29 14:00:00", "", ""])
        self.assertEqual(current[-4:], ["2028-03-01 00:30:00", "2028-03-01 10:30:00", "2028-03-01 11:00:00", ""])
        self.assertEqual(current[1:4], [day, "12", "0"])
        self.assertEqual(export()[1:], [prior[:-4], current[:-4]])
