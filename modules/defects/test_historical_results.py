"""虚构进展的原始资料回看与统计摘录。只使用内存字典。"""

import unittest

from modules.defects import historical_results


class HistoricalResultsTest(unittest.TestCase):
    def test_department_mark_step(self):
        mark = {"value": False, "sourceNote": "虚构原单甲"}
        body = {"departmentMark": mark}
        self.assertIsNone(historical_results.prepare(body))
        marked, source = historical_results.prepare_mark(body)
        event = dict(action="progress", version=2, marked=marked, markSource=source,
                     qualified=None, completedLate=None, sourceNote=None)
        historical_results.attach_step(event)
        self.assertEqual(event, dict(action="progress", version=2, departmentMark=mark))
        self.assertIs(event["departmentMark"]["value"], False)

    def test_progress_versions(self):
        item = {"version": 7}
        first = {"action": "progress", "version": 2, "at": "2026-04-01T10:00:00+08:00",
                 "qualified": 1, "completedLate": 0, "sourceNote": "虚构记录甲"}
        historical_results.apply_event(item, first)
        historical_results.attach_step(first)
        historical_results.apply_event(item, {"action": "return", "version": 4})
        self.assertEqual(item, {"version": 7})
        self.assertEqual(first["historicalResult"], {
            "qualified": True, "completedLate": False, "sourceNote": "虚构记录甲",
        })

        original = {"qualified": None, "completedLate": True, "sourceNote": "虚构记录乙"}
        qualified, late, source = historical_results.prepare({"historicalResult": original})
        step = {"action": "progress", "version": 5, "at": "2026-04-02T11:00:00+08:00",
                "qualified": qualified, "completedLate": late, "sourceNote": source}
        historical_results.apply_event(item, step)
        historical_results.attach_step(step)
        self.assertEqual(step["historicalResult"], original)
        self.assertEqual(item["historicalResult"], {
            "version": 5, "recordedAt": step["at"], "qualified": None, "completedLate": True,
        })
