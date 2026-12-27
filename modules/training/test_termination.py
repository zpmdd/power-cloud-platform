"""只读虚构内存资料，核对同一场次的原值和终止标记。"""
import base64
import csv
import io
import json
import unittest

from modules import training


class TrainingTerminationTests(unittest.TestCase):
    def test_preserved_attendance_and_originals(self):
        start = "2026-11-03T10:00:00+08:00"
        end = "2026-11-03T11:00:00+08:00"
        record = dict(stationId="demo", id="demo-lesson", date="2026-11-03", title="虚构培训",
                      project="虚构项目", owner="虚构讲师", content="虚构交流", attendees=4,
                      assessment="虚构评估", workStatus="processing")
        refs = dict(workHistory=[dict(version=1, at=start, role="operator", workStatus="processing")],
                    photos=[dict(id="a" * 32, version=2, position=1, uploadedAt=start, size=128,
                                 name="虚构图片.png", mime="image/png", sha256="b" * 64)],
                    pdfs=[dict(id="c" * 32, version=3, position=1, uploadedAt=start, size=512,
                               name="虚构讲义.pdf", mime="application/pdf", sha256="d" * 64)])
        before = dict(record, **refs, version=3, updatedAt=start, status="evaluated")
        actions = [(1, "新增培训记录"), (2, "追加培训图片"), (3, "修订培训记录")]
        self.assertTrue(training.termination.matches(before, actions))

        row = dict(record, version=4, updatedAt=end, terminationVersion=4, beforeVersion=3,
                   terminatedAt=end, terminationRole="operator", terminationReason="虚构课程调整")
        item = training._describe("records", row, None)
        source = training._source(dict(item, **refs))
        self.assertEqual(training.termination.original(source, item["termination"], json.dumps(before)), before)
        self.assertEqual(training._record_totals([item]),
                         dict(attendees=4, attendedCount=1, terminatedCount=1, completedCount=0))
        text = training._records_csv("demo", "2026-11", [item], include_progress=True)[2]
        line = next(csv.DictReader(io.StringIO(text.lstrip("\ufeff"))))
        self.assertEqual([line[k] for k in ("工作进度", "签到与评估阶段", "签到人数", "填报终止", "终止前版本", "版本")],
                         ["处理中", "已评估", "4", "已终止", "3", "4"])
        image, pdf = training.materials(item)
        self.assertIn("已终止", base64.b64decode(image["base64"]).decode())
        fields = dict(pair for page in pdf["pages"] for pair in page["fields"])
        self.assertEqual((fields["工作进度"], fields["终止原因"]), ("处理中", "虚构课程调整"))
