"""只核对一份虚构的既存回执和操作摘要，不连接存储或生成材料。"""
import json
import unittest

from changes import _changes
from modules import training


class TrainingReceiptTests(unittest.TestCase):
    def test_original_progress_and_log_version(self):
        start = "2026-11-03T08:00:00+08:00"
        at = "2026-11-03T10:00:00+08:00"
        reason = "虚构后续课程调整"
        previous = dict(stationId="demo", id="example-lesson", version=2, updatedAt=start,
                        date="2026-11-03", title="虚构培训", project="虚构项目", owner="虚构讲师",
                        content="虚构交流", attendees=3, assessment="", status="held", workStatus="processing",
                        workHistory=[dict(version=1, at=start, role="operator", workStatus="processing")],
                        photos=[], pdfs=[])
        saved = dict(previous, version=3, updatedAt=at, photoUploads=False,
                     beforeVersion=2, terminationVersion=3, terminatedAt=at,
                     terminationRole="operator", terminationReason=reason)
        training.termination.describe(saved)
        event = saved["termination"]
        event["snapshot"] = training.termination.original(training._source(saved), event, json.dumps(previous))
        result = training.termination.receipt(saved, previous, at, reason)
        self.assertEqual(result["termination"]["snapshot"], previous)
        self.assertEqual((result["workStatus"], result["attendees"], result["status"]), ("processing", 3, "held"))
        self.assertFalse(result["terminationEligible"])
        events = _changes("demo", "training", ["records", previous["id"], "terminate"], result)
        self.assertEqual(list(events), [("training", "终止培训后续填报", previous["id"], 3)])
