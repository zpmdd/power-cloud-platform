"""虚构报缺的补充字段与列表、详情共用的行转换。"""

import unittest

from modules import defects


class ReportDetailsTest(unittest.TestCase):
    def test_optional_fields_in_kw(self):
        person, watts, measures = defects._report_details({
            "discoveredBy": " 虚构发现人甲 ", "affectedPowerKw": 1.001,
            "safetyMeasures": " 虚构措施记录甲 ",
        })
        self.assertEqual(watts, 1001)
        item = defects._item(dict(
            discoveredBy=person, affectedWatts=watts, safetyMeasures=measures,
            shutdown=0, discoveredAt=None, recoveredAt=None, archivedAt=None,
            reportedAt="2026-02-01T09:00:00+08:00", lostKwh=5,
            proposed=None, confirmed=None, lossMatched=1,
        ))
        self.assertEqual(item["discoveredBy"], "虚构发现人甲")
        self.assertEqual(item["affectedPowerKw"], 1.001)
        self.assertEqual(item["safetyMeasures"], "虚构措施记录甲")
        self.assertEqual(item["lostKwh"], 5)
