"""仅核对虚构的内存版本、留痕与当期读数。"""

import json
import unittest

from changes import _changes
from modules import metering


class DailyTraceTest(unittest.TestCase):
    day = "2030-05-01"

    def reading(self, version, **fields):
        row = dict.fromkeys(metering.FIELDS["daily"])
        row.update(station="DEMO", period=self.day, version=version, detail=None,
                   role="operator", reason="虚构表计记录", at=f"2030-05-02T0{version}:00:00+08:00")
        return dict(row, **fields)

    def test_manual_first_value_and_initial_sample(self):
        first = self.reading(1, exportKwh=0, limited=0)
        second = self.reading(2, exportKwh=1, limited=0)
        manual = metering._daily_trace("DEMO", self.day, [first, second], "operator")
        self.assertTrue(manual["withdrawalCandidate"])
        self.assertEqual((manual["firstVersion"], manual["activeVersion"]), (1, 2))
        self.assertIs(manual["versions"][0]["values"]["limited"], False)
        self.assertEqual(manual["versions"][0]["values"]["exportKwh"], 0)

        sample = dict(first, role=None, reason=None, at=None)
        revised = metering._daily_trace("DEMO", self.day, [sample, second], "operator")
        self.assertFalse(revised["withdrawalCandidate"])
        self.assertEqual(revised["activeVersion"], 2)
        self.assertEqual(revised["versions"][0]["values"], manual["versions"][0]["values"])

    def test_recorded_withdrawal_keeps_generation_and_original_detail(self):
        row = self.reading(1, exportKwh=0, detail=json.dumps(dict(_exportTenth=5, weather="虚构晴天")),
                           withdrawn_version=1, withdrawn_reason="虚构重复填报", withdrawn_role="operator",
                           withdrawn_at="2030-05-02T01:30:00+08:00")
        trace = metering._daily_trace("DEMO", self.day, [row], "operator")
        self.assertEqual((trace["latestVersion"], trace["reentryOf"]), (1, 1))
        self.assertIsNone(trace["activeVersion"])
        self.assertIsNone(trace["firstVersion"])
        self.assertFalse(trace["withdrawalCandidate"])
        event, = trace["events"]
        self.assertEqual(event["before"]["exportKwh"], 0.5)
        self.assertEqual(event["before"]["details"], {"weather": "虚构晴天"})
        self.assertIsNone(event["after"])
        self.assertEqual((event["reason"], event["role"], event["at"]),
                         ("虚构重复填报", "operator", row["withdrawn_at"]))

        latest = {self.day: row}
        self.assertEqual(list(metering._merge_days({}, latest)), [])
        days = list(metering._merge_days({self.day: dict(kwh=0, version=2)}, latest))
        self.assertEqual(days, [dict(date=self.day, generationKwh=0, generationVersion=2,
                                     version=None, **dict.fromkeys(metering.FIELDS["daily"]))])

    def test_reentry_first_version_and_times(self):
        prior = self.reading(1, auxiliaryKwh=12, withdrawn_version=1, withdrawn_reason="虚构误录",
                             withdrawn_role="operator", withdrawn_at="2030-05-02T01:30:00+08:00")
        first = self.reading(2, detail=json.dumps(dict(externalLossKwh=0)))
        last = self.reading(3, exportKwh=0, detail=first["detail"])
        rows = [prior, first, last]
        trace = metering._daily_trace("DEMO", self.day, rows, "operator")
        self.assertTrue(trace["withdrawalCandidate"])
        self.assertEqual((trace["firstVersion"], trace["activeVersion"]), (2, 3))
        self.assertIsNone(trace["reentryOf"])
        withdrawal, reentry = trace["events"]
        self.assertEqual(reentry["reentryOf"], withdrawal["version"])
        self.assertIsNone(reentry["before"])
        self.assertIsNone(reentry["after"]["auxiliaryKwh"])
        self.assertEqual(reentry["after"]["details"], {"externalLossKwh": 0})

        days = list(metering._merge_days({}, {self.day: last}))
        self.assertEqual(metering.daily_versions(days), [dict(date=self.day, generationVersion=None, version=3)])
        times = metering._project_times(days, [], [(self.day, r["version"], r["at"]) for r in rows],
                                        {self.day: trace["firstVersion"]})[self.day]
        self.assertEqual(times["independentFirstAt"], "2030-05-02 02:00:00")
        self.assertEqual(times["independentRevisedAt"], "2030-05-02 03:00:00")

    def test_daily_event_references_and_labels(self):
        first = self.reading(1, auxiliaryKwh=10)
        last = self.reading(2, auxiliaryKwh=0)
        active = metering._daily_trace("DEMO", self.day, [first, last], "operator")
        self.assertTrue(active["supportsWithdrawalAndReentry"])
        key = dict(stationId="DEMO", period=self.day, source="independent")
        fields = dict(key, version=2, reason="虚构日报核对", confirmed=True)
        withdrawal = metering._event_reference(active, "withdraw", dict(fields, firstVersion=1))
        self.assertEqual(withdrawal, dict(key, action="withdraw", version=2))

        retained = dict(last, withdrawn_version=2, withdrawn_role="operator",
                        withdrawn_reason="虚构误录", withdrawn_at="2030-05-02T02:30:00+08:00")
        trace = metering._daily_trace("DEMO", self.day, [first, retained], "operator")
        reentry = metering._event_reference(trace, "reentry", dict(fields, reentryOf=2, auxiliaryKwh=0))
        self.assertEqual(reentry, dict(key, action="reentry", version=3, reentryOf=withdrawal["version"]))
        for ref, label in ((withdrawal, "撤回独立计量日报"), (reentry, "重新填报独立计量日报")):
            labels = list(_changes("DEMO", "metering", ["daily", self.day, ref["action"]], ref))
            self.assertEqual(labels, [("reading", label, self.day, ref["version"])])

    def test_same_reading_from_blank_and_revision_from_current(self):
        old = self.reading(1, exportKwh=0, limited=0, detail=json.dumps(dict(_exportTenth=5, weather="虚构晴天")))
        original = metering._values("daily", old)
        same, _, _ = metering._reading_values("daily", original, current=None)
        self.assertEqual(same, original)
        fresh, stored, extra = metering._reading_values("daily", dict(exportKwh=0.5, details={}), current=None)
        self.assertEqual((fresh["exportKwh"], stored["exportKwh"], extra), (0.5, 0, {"_exportTenth": 5}))
        self.assertNotIn("details", fresh)
        self.assertIsNone(fresh["limited"])
        revised, _, _ = metering._reading_values("daily", dict(importKwh=0), current=old)
        self.assertEqual(revised, dict(original, importKwh=0))
