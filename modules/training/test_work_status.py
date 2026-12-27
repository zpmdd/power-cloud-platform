"""只用虚构回执检查培训进度，未连接数据库。"""
import csv
import io
import unittest
from unittest.mock import Mock, patch

from modules import training


AT = "2026-11-01T10:00:00+08:00"
FIELDS = dict(date="2026-11-01", project="虚构项目部", title="虚构演练", owner="虚构讲师",
              content="虚构培训内容", attendees=0, assessment="")
ROW = dict(FIELDS, stationId="S1", id="demo", version=1, updatedAt=AT, workStatus="processing")


class WorkStatusTests(unittest.TestCase):
    def test_manual_changes_use_training_version(self):
        store = Mock()
        store.execute.return_value.rowcount = 1
        completed = dict(ROW, version=2, workStatus="completed")
        store.execute.return_value.fetchone.side_effect = [
            ROW, ROW, completed, completed, dict(completed, version=3, attendees=2)]
        with patch.object(training, "now", return_value=AT), patch.object(training, "uuid4", return_value=Mock(hex="demo")):
            training._save(store, "S1", "records", None, dict(FIELDS, workStatus="processing"), "operator")
            training._save(store, "S1", "records", "demo", dict(FIELDS, version=1, workStatus="completed"), "operator")
            training._save(store, "S1", "records", "demo", dict(FIELDS, version=2, attendees=2), "operator")
        events = [args[1] for args, _ in store.execute.call_args_list
                  if args[0].startswith("INSERT INTO training_work_history")]
        self.assertEqual(events, [("S1", "demo", 1, "processing", AT, "operator"),
                                  ("S1", "demo", 2, "completed", AT, "operator")])

    def test_list_detail_and_exports_keep_both_dimensions(self):
        store = Mock()
        store.execute.return_value = [dict(ROW, id="demo-old", workStatus=None, attendees=2, assessment="虚构评估"),
                                      dict(ROW, version=2, workStatus="completed")]
        report = training._records(store, "S1", {})
        old, completed = report["records"]
        self.assertEqual((old["workStatus"], old["status"]), (None, "evaluated"))
        self.assertEqual((completed["workStatus"], completed["status"]), ("completed", "planned"))
        query = dict(snapshot=[report["snapshot"]])
        text = training._records(store, "S1", dict(query, includeProgress=["1"]), export=True)[2]
        rows = list(csv.DictReader(io.StringIO(text.lstrip("\ufeff"))))
        self.assertEqual([(r["工作进度"], r["签到与评估阶段"]) for r in rows], [("未登记", "已评估"), ("已完成", "待签到")])
        legacy = training._records(store, "S1", query, export=True)[2]
        self.assertEqual(len(next(csv.reader(io.StringIO(legacy)))), 12)
        store.execute.side_effect = [[], [dict(version=i, workStatus=state, at=AT, role="operator")
                                          for i, state in [(2, "completed"), (1, "processing")]]]
        detail = training._detail(store, completed)
        self.assertEqual([h["version"] for h in detail["workHistory"]], [2, 1])
        fields = dict(pair for page in detail["attachments"][1]["pages"] for pair in page["fields"])
        self.assertEqual((fields["工作进度"], fields["签到人数"]), ("已完成", "0 人（待签到）"))
