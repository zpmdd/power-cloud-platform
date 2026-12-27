"""用本模块生成的虚构 PDF 核对单份追加与原件读回，不连接存储。"""
import base64
import hashlib
import unittest
from unittest.mock import Mock

from modules.training import pdfs
from modules.training.materials import materials


class TrainingPdfTests(unittest.TestCase):
    def test_append_original(self):
        record = dict(id="virtual", stationId="S1", version=2, date="2026-11-02",
                      project="虚构项目组", title="虚构培训", owner="虚构讲师",
                      content="虚构讲义", assessment="", attendees=0, status="planned")
        document = materials(record)[1]
        content = base64.b64decode(document["base64"])
        at = "2026-11-03T09:00:00+08:00"
        name = "虚构培训记录.pdf"

        # 只用普通调用记录取出追加参数，再把同一组值交给清单和原件读取。
        storage = Mock()
        storage.execute.return_value.rowcount = 1
        saved = pdfs.append(storage, record, dict(version=2, name=name, dataUrl=pdfs.PREFIX + document["base64"]), at)
        self.assertEqual(saved, dict(record, version=3, updatedAt=at))
        key, *fields = storage.execute.call_args.args[1]
        digest = hashlib.sha256(content).hexdigest()
        self.assertEqual(fields, ["S1", "virtual", name, len(content), digest, 3, at, content])
        meta = dict(id=key, name=name, size=len(content), sha256=digest, version=3, uploadedAt=at)
        storage.execute.return_value = [meta]
        self.assertEqual(pdfs.references(storage, "S1", "virtual"), [dict(meta, mime="application/pdf", position=1)])
        storage.execute.return_value = Mock()
        storage.execute.return_value.fetchone.return_value = dict(meta, content=content)
        self.assertEqual(pdfs.download(storage, "S1", "virtual", key),
                         (f"电力云平台-培训原件-{key}.pdf", "application/pdf", content))
        self.assertNotEqual(materials(saved)[1]["base64"], document["base64"])
