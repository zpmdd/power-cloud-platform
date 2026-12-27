"""虚构原单的整组进度与逐笔状态分列。"""

import csv
import io
import unittest

from modules.assessments import progress, records_csv


class ProgressTests(unittest.TestCase):
    def test_unregistered_original_groups(self):
        original = dict(unit="分", reference="虚构原单甲")
        row = dict(stationId="example", month="2033-01", id="sample-2", version=1,
                   status="pending", original=original)
        other = dict(row, id="sample-1", original=dict(original, unit="电量(kWh)"))
        singles = [dict(row, id=name, original=dict(unit="分")) for name in ("sample-3", "sample-4")]
        rows = [row, other, *singles, dict(row, id="ledger", original=None)]
        groups = progress.bases(rows, {})
        self.assertEqual(len(groups), 4)
        for entry in rows[:-1]:
            key = progress.group_id(entry, entry["original"])
            group = groups[key]
            self.assertEqual((group["groupId"], group["progressVersion"], group["groupProgress"]), (key, 0, None))
            self.assertEqual(group["members"], [dict(recordId=entry["id"], version=1, status="pending")])

    def test_full_members_for_visible_group(self):
        original = dict(unit="分", reference="虚构原单甲")
        visible = dict(stationId="example", month="2033-01", id="sample-2", version=1,
                       status="pending", original=original)
        confirmed = dict(visible, id="sample-1", version=2, status="confirmed")
        other = dict(visible, id="sample-3", month="2033-02")
        key = progress.group_id(visible, original)
        state = dict(id=key, status="processing", version=3, at="2033-01-02T10:00:00+08:00")
        rows = [visible, other, confirmed]
        groups = progress.bases(rows, {key: state}, {key})
        self.assertEqual(list(groups), [key])
        self.assertEqual(groups[key], progress.bases(reversed(rows), {key: state})[key])
        self.assertEqual(groups[key]["members"], [dict(recordId="sample-1", version=2, status="confirmed"),
                                                  dict(recordId="sample-2", version=1, status="pending")])
        self.assertEqual((groups[key]["progressVersion"], groups[key]["groupProgress"]), (3, state))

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
