"""虚构原单的整组进度与逐笔状态分列。"""

import csv
import io
import unittest

from modules.assessments import progress, records_csv


class ProgressTests(unittest.TestCase):
    def test_group_filter_and_export(self):
        original = dict(reference="虚构原单", unit="分", value="1.0200", totalYuan="-3.0000")
        row = dict(stationId="example", id="sample", month="2033-01", itemName="虚构考核项",
                   unit="次", value=2, kind="reward", amountFen=101, status="pending",
                   registeredAt="2033-01-01", version=1, original=original)
        key = progress.group_id(row, original)
        state = dict(id=key, status="processing", at="2033-01-02", version=3)
        records = [
            dict(row, groupProgress=state),
            dict(row, id="other", status="confirmed", version=2, kind="penalty", amountFen=125,
                 groupProgress=state),
            dict(row, id="old", original=dict(original, reference="虚构旧单")),
        ]
        self.assertEqual(progress.group_id(records[1], original), key)
        self.assertEqual([r["id"] for r in records if progress.matches(r, "processing")], ["sample", "other"])
        self.assertEqual([r["id"] for r in records if progress.matches(r, "unregistered")], ["old"])
        report = dict(stationId="example", periodType="month", month=row["month"], records=records)
        _, _, text = records_csv(report)
        header, first, second, old = csv.reader(io.StringIO(text.removeprefix("\ufeff")))
        self.assertEqual(header[-3:], ["整组考核状态", "版本", "记录编号"])
        self.assertEqual([first[7], second[7]], ["待处理", "已确认"])
        self.assertEqual(first[-4:], ["-3.0000", "处理中", "1", "sample"])
        self.assertEqual(second[-4:], ["-3.0000", "处理中", "2", "other"])
        self.assertEqual(old[-3:], ["未登记", "1", "old"])
