"""虚构本站的两个部门，仅在内存中保留版本行。"""
import unittest
from datetime import datetime, timedelta
from types import SimpleNamespace

from modules.organization import station_drafts


class DraftRows:
    def __init__(self):
        self.rows = {}

    def execute(self, sql, args):
        if sql.strip().startswith("SELECT"):
            versions = self.rows.get(args, [])
            return SimpleNamespace(fetchone=lambda: versions[-1] if versions else None)
        station, department, version, at, draft = args
        self.rows.setdefault((station, department), []).append(dict(version=version, at=at, draft=draft))
        return SimpleNamespace(rowcount=1)


class StationDraftTest(unittest.TestCase):
    def test_empty_and_selected_departments_keep_independent_versions(self):
        db = DraftRows()
        sid, first, second = "DEMO", "DEMO-A", "DEMO-B"

        def read(department):
            return station_drafts.read(db, sid, department, 3, [sid])

        def save(department, selected):
            current = read(department)
            body = dict(organizationVersion=3, version=current["version"],
                        coveredStationIds=[sid], stationIds=selected)
            receipt = station_drafts.save(db, current, body)
            self.assertEqual(receipt, read(department))
            self.assertEqual(receipt["draft"], dict(coveredStationIds=[sid], stationIds=selected))
            self.assertEqual(datetime.fromisoformat(receipt["savedAt"]).utcoffset(), timedelta(hours=8))
            return receipt

        blank = dict(stationId=sid, departmentId=first, fictional=True, applied=False,
                     organizationVersion=3, candidateStationIds=[sid], partial=False,
                     version=0, draft=None, savedAt=None)
        self.assertEqual(read(first), blank)
        empty = save(first, [])
        self.assertEqual(read(second), dict(blank, departmentId=second))
        chosen = save(second, [sid])
        self.assertEqual(read(first), empty)
        revised = save(first, [sid])
        self.assertEqual((empty["version"], chosen["version"], revised["version"]), (1, 1, 2))
        self.assertEqual(revised, dict(chosen, departmentId=first, version=2, savedAt=revised["savedAt"]))
        self.assertEqual(revised["organizationVersion"], 3)
        self.assertIs(revised["applied"], False)
        self.assertIs(revised["fictional"], True)
        self.assertEqual(read(second), chosen)
        self.assertEqual([row["version"] for row in db.rows[sid, first]], [1, 2])
