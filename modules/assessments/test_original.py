"""虚构原单的十进制文本及明细导出，不连接数据库。"""

import csv
import io
import json
import unittest

from modules.assessments import _supplement, records_csv


class OriginalTests(unittest.TestCase):
    def test_original_and_ledger(self):
        original = dict(reference="虚构原单", unit="电量(kWh)", value="3.0040",
                        amountYuan="+987654321012.3010", totalYuan="-0.1200")
        supplement = _supplement(dict(original=original, unitPrice="0.0100", remark="虚构备注"))
        saved = json.loads(json.dumps(supplement, ensure_ascii=False))
        self.assertEqual(saved, dict(original=original, unitPrice="0.0100", remark="虚构备注"))
        row = dict(id="sample", month="2032-05", itemName="虚构考核项", unit="项", value=2,
                   kind="penalty", amountFen=108, status="pending", registeredAt="2032-05-01", version=1)
        report = dict(stationId="example", periodType="month", month=row["month"],
                      records=[dict(row, original=saved["original"]), dict(row, id="other")])
        _, _, content = records_csv(report)
        header, first, second = csv.reader(io.StringIO(content))
        self.assertEqual(len(header), len(first))
        self.assertEqual(first[3:7], ["项", "2", "惩罚", "1.08"])
        self.assertEqual(first[9:], ["虚构原单", "电量(kWh)", "3.0040", "+987654321012.3010", "-0.1200", "1", "sample"])
        self.assertEqual(second[9:], ["", "", "", "", "", "1", "other"])
