"""仅核对虚构归档行和内存中的 CSV，不访问数据库。"""
import csv
import io
import unittest
from unittest.mock import patch

from . import SAMPLES, _export, _list, _ticket


class TicketBusinessTests(unittest.TestCase):
    def test_subtype_and_registered_values_in_csv(self):
        fields = ("stationId", "id", "type", "title", "archivedOn")
        source = [_ticket({key: sample[key] for key in fields})
                  for sample in SAMPLES.values() if sample["stationId"] == "S1"]
        subtype = "电气第一种工作票"
        source.sort(key=lambda item: item["archivedOn"], reverse=True)
        with patch(f"{__package__}._archive_rows", return_value=source):
            items = _list(None, "S1", {"subtype": [subtype]})
        self.assertEqual([item["id"] for item in items], ["S1-W-20261205", "S1-W-20261126", "S1-W-20261026"])

        def rows(details, business=False):
            text = _export(None, "S1", items, details, business)[2]
            return list(csv.reader(io.StringIO(text.removeprefix("\ufeff"))))

        extended = rows(True, True)
        self.assertEqual([row[:8] for row in extended], rows(False))
        self.assertEqual([row[:10] for row in extended], rows(True))
        self.assertEqual([row[10:] for row in extended], [
            ["细分票种", "业务状态", "合格", "备注"],
            [subtype, "未提供", "未提供", "未提供"],
            [subtype, "已完成", "是", "未提供"],
            [subtype, "已完成", "否", "目录样例（虚构）"],
        ])
