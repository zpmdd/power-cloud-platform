"""导出名称与归档附件名称分别核对。"""
import unittest
from urllib.parse import unquote

from server import content_disposition


class DownloadNameTest(unittest.TestCase):
    def test_export_preserves_ascii_fallback(self):
        header = content_disposition("S1-2026-11.csv", "text/csv")
        self.assertTrue(header.isascii())
        self.assertEqual(unquote(header), 'attachment; filename="S1-2026-11.csv"; '
                         "filename*=UTF-8''电力云平台-S1-2026-11.csv")

    def test_export_prefix_once(self):
        for name in ("巡检派单（虚构样表）.csv", "电力云平台-巡检派单（虚构样表）.csv"):
            header = content_disposition(name, "text/csv")
            self.assertTrue(header.isascii())
            self.assertEqual(unquote(header), "attachment; filename*=UTF-8''电力云平台-巡检派单（虚构样表）.csv")

    def test_original_filenames(self):
        self.assertEqual(content_disposition("demo.pdf", "application/pdf"), 'attachment; filename="demo.pdf"')
        name = "示例图（虚构）.png"
        self.assertEqual(unquote(content_disposition(name, "image/png")), "attachment; filename*=UTF-8''" + name)
