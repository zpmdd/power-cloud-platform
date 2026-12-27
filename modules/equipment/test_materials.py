"""虚构工器具资料的版本归属。仅处理内存中的色块和台账字段。"""
import json
import unittest

from modules.equipment import _tool
from modules.evidence.test_evidence import png, upload


AT = "2026-11-15T10:00:00+08:00"
FIELDS = dict(project="虚构项目", name="虚构器具", code="DEMO-A", status="stored",
              location="虚构器具柜", lastCheckDate="2026-10-15", cycleMonths=3)


class MaterialTests(unittest.TestCase):
    def test_ordered_photos_with_only_ledger_dates(self):
        photos = [upload(png())["dataUrl"], upload(png(pixels=b"\0\x30\x40\x50"))["dataUrl"]]
        entry = _tool("demo", "example", dict(FIELDS, toolImages=photos), AT)
        self.assertEqual(entry["history"][0]["toolImages"], photos)
        self.assertNotIn("inspectionReport", entry["history"][0])
        self.assertNotIn("toolImages", entry)

    def test_report_keeps_dates_of_its_own_revision(self):
        report = upload(png())["dataUrl"]
        original = _tool("demo", "example", FIELDS, AT)
        revised = _tool("demo", "example", dict(version=1, inspectionReport=report), AT, original)
        tool = _tool("demo", "example", dict(version=2, cycleMonths=6), AT, json.loads(json.dumps(revised)))
        checks = [(row["version"], row["lastCheckDate"], row["nextCheckDate"], row["inspectionReport"])
                  for row in tool["history"] if "inspectionReport" in row]
        self.assertEqual(checks, [(2, "2026-10-15", "2027-01-15", report)])
        self.assertEqual(tool["nextCheckDate"], "2027-04-15")
