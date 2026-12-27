"""虚构原单的十进制文本及明细导出，不连接数据库。"""

import csv
import io
import json
import unittest

from modules.assessments import _supplement, progress, records_csv


class OriginalTests(unittest.TestCase):
    def test_original_and_ledger(self):
        original = dict(reference="虚构原单", unit="电量(kWh)", value="3.0040",
                        amountYuan="+987654321012.3010", totalYuan="-0.1200")
        supplement = _supplement(dict(original=original, unitPrice="0.0100", remark="虚构备注"))
        saved = json.loads(json.dumps(supplement, ensure_ascii=False))
        self.assertEqual(saved, dict(original=original, unitPrice="0.0100", remark="虚构备注"))
        self.assertNotIn("itemName", saved["original"])
        row = dict(id="sample", month="2032-05", itemName="虚构考核项", unit="项", value=2,
                   kind="penalty", amountFen=108, status="pending", registeredAt="2032-05-01", version=1)
        report = dict(stationId="example", periodType="month", month=row["month"],
                      records=[dict(row, original=saved["original"]), dict(row, id="other")])
        _, _, content = records_csv(report)
        header, first, second = csv.reader(io.StringIO(content))
        self.assertNotIn("原单项目名称", header)
        self.assertEqual(len(header), len(first))
        self.assertEqual(first[3:7], ["项", "2", "惩罚", "1.08"])
        self.assertEqual(first[9:], ["虚构原单", "电量(kWh)", "3.0040", "+987654321012.3010", "-0.1200", "1", "sample"])
        self.assertEqual(second[9:], ["", "", "", "", "", "1", "other"])

    def test_original_item_names_stay_with_each_record(self):
        row = dict(stationId="example", month="2032-05", itemName="虚构考核项", unit="项", value=2,
                   kind="penalty", amountFen=108, status="pending", registeredAt="2032-05-01", version=1)
        original = dict(reference="虚构原单", unit="分", value="1.0000")
        names = ["虚构项目甲", "虚构项目  乙", "虚构项目,丙", "虚构项目丁", row["itemName"]]
        records = []
        for index, name in enumerate(names):
            supplement = _supplement(dict(original=dict(original, itemName=name)))
            saved = json.loads(json.dumps(supplement, ensure_ascii=False))
            self.assertEqual(saved["original"]["itemName"], name)
            records.append(dict(row, id=str(index), original=saved["original"], groupProgress={"status": "pending"}))
        self.assertEqual(len({progress.group_id(r, r["original"]) for r in records}), 1)
        records.append(dict(row, id="old", original=dict(original, reference="虚构旧单")))
        records.append(dict(row, id="ledger"))
        report = dict(stationId=row["stationId"], periodType="month", month=row["month"], records=records)
        _, _, content = records_csv(report)
        header, *lines = csv.reader(io.StringIO(content))
        self.assertEqual(header[14:], ["原单项目名称", "整组考核状态", "版本", "记录编号"])
        self.assertEqual([line[2] for line in lines], [row["itemName"]] * len(records))
        self.assertEqual([line[14] for line in lines], names + ["", ""])
        self.assertEqual([line[15] for line in lines], ["待处理"] * len(names) + ["未登记", "不适用"])
        self.assertEqual([line[16:] for line in lines], [["1", r["id"]] for r in records])
