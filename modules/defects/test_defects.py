"""只使用本地虚构设备和隔离的 MySQL 库。"""

import json
import unittest
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from threading import Barrier
from unittest.mock import patch
from urllib.parse import parse_qs

import database
import testkit
from domain import Problem, devices
from modules import defects


REPORT = dict(deviceId="S1-D1", categoryId="INV-COMM", description="  虚构通信告警  ")
NEW_CATEGORY = dict(name="虚构采集异常", deviceType="逆变器", limitHours=6)
DISABLE = dict(name="虚构采集延迟", limitHours=2, enabled=False, version=1, reason="虚构分类调整")


class DefectCase(unittest.TestCase):
    def setUp(self):
        self.db = testkit.module_db(self)
        with testkit.transaction(self.db):
            defects.initialize(self.db)

    def call(self, path="", body=None, role="operator", sid="S1", method=None):
        route, _, search = path.partition("?")
        tail = route.split("/") if route else []
        query = parse_qs(search, keep_blank_values=True)
        with testkit.transaction(self.db):
            method = method or ("GET" if body is None else "POST")
            if method != "GET":
                self.db.begin_write()
            data = defects.handle(self.db, method, sid, tail, query, role, body or {})
        self.assertEqual(data, json.loads(json.dumps(data)))
        return data

    def reject(self, status, *args, **kwargs):
        with self.assertRaises(Problem) as caught:
            self.call(*args, **kwargs)
        self.assertEqual(caught.exception.status, status)
        self.assertTrue(str(caught.exception))


class ReportFieldsTest(DefectCase):
    def test_department_mark_is_separate_from_results(self):
        item = self.call(body=dict(REPORT))
        path = item["id"] + "/actions"
        result = dict(qualified=True, completedLate=False, sourceNote="虚构验收资料")
        mark = dict(value=False, sourceNote="虚构原单甲")
        self.call(path, dict(action="progress", version=1, note="摘录结果", historicalResult=result))
        updated = self.call(path, dict(action="progress", version=2, note="摘录原单", departmentMark=mark))
        history = self.call(item["id"])["history"]
        self.assertEqual(updated["history"], history)
        self.assertEqual(history[1]["historicalResult"], result)
        self.assertNotIn("departmentMark", history[1])
        self.assertEqual(history[2]["departmentMark"], mark)
        self.assertNotIn("historicalResult", history[2])

    def test_monthly_qualification_matches_registered_results(self):
        with patch("modules.defects.now", return_value="2027-07-05T12:00:00+08:00"):
            item = self.call(body=dict(REPORT, description="虚构设备的月度合格记录"))
            path = item["id"] + "/actions"
            result = dict(qualified=True, completedLate=False, sourceNote="虚构结果摘录")
            self.call(path, dict(action="progress", version=1, note="虚构处理记录", historicalResult=result))
            self.call(path, dict(action="submit", version=2, note="虚构处理完毕"))
            self.call(path, dict(action="archive", version=3), "reviewer")
            other = self.call(body=dict(REPORT, description="虚构设备的另一条记录"))
            path = other["id"] + "/actions"
            self.call(path, dict(action="submit", version=1, note="虚构处理完毕"))
            self.call(path, dict(action="archive", version=2), "reviewer")
        summary = self.call("stats?month=2027-07")
        self.assertEqual(summary["monthQualification"], dict(month="2027-07", completed=2, recorded=1, qualified=1))
        self.assertEqual(summary, self.call("stats/report?month=2027-07")["stats"])

    def test_report_fields_round_trip(self):
        fields = dict(discoveredBy="虚构巡检员甲", affectedPowerKw=1.001, safetyMeasures="虚构措施记录")
        record = self.call(body=dict(REPORT, **fields))
        detail = self.call(record["id"])
        listed = next(row for row in self.call() if row["id"] == record["id"])
        for row in (record, detail, listed):
            self.assertEqual({key: row[key] for key in fields}, fields)

    def test_report_review_type_round_trip(self):
        original = "虚构原单  类型甲"
        record = self.call(body=dict(REPORT, reportReviewType=f"  {original}  "))
        detail = self.call(record["id"])
        listed = next(row for row in self.call() if row["id"] == record["id"])
        snapshot = next(row for row in self.call("stats/report")["items"] if row["id"] == record["id"])
        for row in (record, detail, listed, snapshot):
            self.assertEqual(row["reportReviewType"], original)
            self.assertEqual(row["version"], 1)
        self.assertEqual(listed, snapshot)


class CategoryTest(DefectCase):
    def test_choice_version_is_opt_in_and_only_for_enabled_categories(self):
        path = "categories?deviceId=S1-D1&deviceType=逆变器&keyword=通信"
        old = [dict(id="INV-COMM", name="通信中断", deviceType="逆变器", limitHours=4)]
        self.assertEqual(self.call(path), old)
        self.assertEqual(self.call(path + "&includeVersion=1"), [dict(old[0], version=1)])
        self.assertEqual(self.call("categories?includeVersion=1"),
                         [dict(c, version=1) for c in defects.CATEGORIES])
        for value in ("", "0", "true", "01", "+1", "1&includeVersion=1"):
            self.reject(400, "categories?includeVersion=" + value)
        self.reject(400, "categories/manage?includeVersion=1")
        self.reject(403, path + "&includeVersion=1", sid="S2")
        self.reject(404, "categories?deviceId=S2-D1&includeVersion=1")

    def test_report_rechecks_selection_even_when_name_is_unchanged(self):
        created = self.call("categories", NEW_CATEGORY)
        cid = created["id"]
        draft = dict(REPORT, categoryId=cid, categoryVersion=created["version"])
        choices = "categories?deviceId=S1-D1&keyword=虚构采集&includeVersion=1"
        path = "categories/" + cid
        original = self.call(body=draft)
        for change in (dict(limitHours=9), dict(enabled=False), dict(enabled=True),
                       dict(name="虚构采集复查")):
            edit = {key: created[key] for key in ("name", "limitHours", "enabled", "version")}
            created = self.call(path, dict(edit, **change, reason="虚构分类调整"), method="PUT")
            before = self.db.total_changes
            with self.assertRaises(Problem) as caught:
                self.call(body=draft)
            self.assertEqual(caught.exception.status, 409)
            expected = "缺陷类别已变更，请重新选择" if created["enabled"] else "该缺陷类别已停用，请重新选择"
            self.assertEqual(str(caught.exception), expected)
            self.assertEqual(self.db.total_changes, before)
            if not created["enabled"]:
                self.assertEqual(self.call(choices), [])
                continue
            selected, = self.call(choices)
            self.assertEqual(selected, {k: v for k, v in created.items() if k != "enabled"})
            draft["categoryVersion"] = selected["version"]
            saved = self.call(body=draft)
            self.assertEqual(saved["categoryName"], selected["name"])
            self.assertEqual((saved["version"], len(saved["history"])), (1, 1))
        self.assertEqual(self.call(original["id"]), original)
        self.assertEqual(self.call(body=dict(REPORT, categoryId=cid))["categoryName"], created["name"])

    def test_invalid_report_category_version_never_writes(self):
        before = self.db.total_changes
        for value in (None, True, False, 0, -1, 1.0, "1", [], {}):
            self.reject(400, body=dict(REPORT, categoryVersion=value))
        self.reject(409, body=dict(REPORT, categoryVersion=2))
        for role in ("manager", "reviewer"):
            self.reject(403, body=dict(REPORT, categoryVersion=1), role=role)
        self.reject(403, body=dict(REPORT, categoryVersion=1), sid="S2")
        self.assertEqual(self.db.total_changes, before)

    def test_edit_disable_and_resume_preserve_reports_and_versions(self):
        initial = list(defects.CATEGORIES)
        self.assertEqual(self.call("categories"), initial)
        created = self.call("categories", NEW_CATEGORY)
        cid = created["id"]
        self.assertEqual(created, dict(NEW_CATEGORY, id=cid, enabled=True, version=1))
        path = "categories/" + cid
        report = dict(REPORT, categoryId=cid)
        before = self.call(body=report)
        self.reject(400, body=dict(report, deviceId="S1-D5"))
        changed = self.call(path, DISABLE, method="PUT")
        self.assertEqual(changed, dict(created, name=DISABLE["name"], limitHours=2,
                                       enabled=False, version=2))
        self.assertEqual(self.call("categories"), initial)
        self.assertEqual(self.call("categories?deviceId=S1-D1&keyword=采集"), [])
        self.assertEqual(self.call("categories/manage?enabled=false&deviceType=逆变器&keyword=延迟"),
                         [changed])
        self.reject(409, body=report)
        self.reject(409, path, DISABLE, method="PUT")
        self.reject(409, "categories", dict(NEW_CATEGORY, name=changed["name"]))
        self.assertEqual(self.call(before["id"]), before)
        actions = before["id"] + "/actions"
        self.call(actions, dict(action="submit", note="复核完成", version=1))
        archived = self.call(actions, dict(action="archive", version=2), "reviewer")
        self.assertEqual(archived["categoryName"], NEW_CATEGORY["name"])
        enabled = self.call(path, dict(DISABLE, enabled=True, version=2, reason="恢复"), method="PUT")
        self.assertEqual(enabled, dict(changed, enabled=True, version=3))
        self.assertEqual(self.call(body=report)["categoryName"], DISABLE["name"])
        self.assertEqual(self.call("stats?categoryId=" + cid)["total"], 2)
        self.assertEqual(self.call(archived["id"]), archived)
        history = self.call(path + "/history", role="reviewer")
        self.assertEqual([row["action"] for row in history], ["create", "update", "update"])
        self.assertEqual(history[1]["reason"], DISABLE["reason"])
        for entry, snapshot in zip(history, [created, changed, enabled]):
            self.assertEqual({k: entry[k] for k in snapshot}, snapshot)
            self.assertEqual(entry["role"], "operator")
            self.assertEqual(datetime.fromisoformat(entry["at"]).utcoffset(), timedelta(hours=8))

    def test_station_and_role_boundaries(self):
        original = self.call("categories/manage")
        path = "categories/INV-TEMP"
        for role in ("manager", "reviewer"):
            self.assertEqual(self.call("categories/manage", role=role), original)
            self.reject(403, "categories", NEW_CATEGORY, role)
            self.reject(403, path, DISABLE, role, method="PUT")
        self.reject(403, path, DISABLE, sid="S2", method="PUT")
        self.reject(403, "categories/manage", sid="S2")
        self.reject(404, "categories/missing/history")
        self.reject(404, "categories/missing", DISABLE, method="PUT")
        new = self.call("categories", NEW_CATEGORY)
        self.reject(404, "categories/" + new["id"] + "/history", role="manager", sid="S2")
        self.call(path, DISABLE, method="PUT")
        with testkit.transaction(self.db):
            defects.initialize(self.db)
        self.assertEqual(self.call("categories/manage", role="manager", sid="S2"), original)
        self.assertEqual(self.call("categories", role="manager", sid="S2"), list(defects.CATEGORIES))
        history = self.call(path + "/history", role="manager")
        self.assertEqual([h["version"] for h in history], [1, 2])
        self.assertEqual((history[0]["role"], history[0]["action"]), ("system", "seed"))
        self.assertIs(history[1]["enabled"], False)
        self.assertEqual(self.call("demo-S1-D3")["categoryName"], "温度异常")
        self.reject(409, body=dict(REPORT, categoryId="INV-TEMP"))

    def test_category_validation_and_duplicates(self):
        initial = self.call("categories/manage")
        for key, value in (("name", " "), ("name", "长" * 81), ("name", []),
                           ("deviceType", "不存在"), ("limitHours", 0), ("limitHours", 8761),
                           ("limitHours", 1.2), ("limitHours", True), ("enabled", True)):
            self.reject(400, "categories", dict(NEW_CATEGORY, **{key: value}))
        for key, value in (("reason", " "), ("reason", "长" * 1001), ("version", True),
                           ("enabled", 1), ("deviceType", "箱变"), ("limitHours", "3")):
            self.reject(400, "categories/INV-COMM", dict(DISABLE, **{key: value}), method="PUT")
        self.reject(400, "categories/INV-COMM", dict(DISABLE, name="通信中断", limitHours=4,
                                                    enabled=True), method="PUT")
        self.reject(409, "categories/INV-COMM", dict(DISABLE, name="温度异常"), method="PUT")
        self.reject(409, "categories", dict(NEW_CATEGORY, name="  通信中断 "))
        self.assertEqual(self.call("categories/manage"), initial)
        for query in ("enabled=1", "enabled=false&enabled=true", "keyword=", "stationId=S2"):
            self.reject(400, "categories/manage?" + query)
        self.assertEqual(self.call("categories/manage?enabled=false"), [])
        self.call("categories", dict(NEW_CATEGORY, name="A", limitHours=8760))
        self.reject(409, "categories", dict(NEW_CATEGORY, name="a"))
        self.call("categories", dict(NEW_CATEGORY, name="A", deviceType="箱变", limitHours=1))

    def test_raw_initialization_and_caller_rollback(self):
        with database.session(testkit.fresh(self), "demo", prepare=True) as db:
            defects.initialize(db)
            self.assertEqual(defects.handle(db, "GET", "S1", ["categories"], {}, "operator", {}),
                             list(defects.CATEGORIES))
        self.db.begin_write()
        defects.handle(self.db, "POST", "S1", ["categories"], {}, "operator", NEW_CATEGORY)
        defects.handle(self.db, "PUT", "S1", ["categories", "INV-TEMP"], {}, "operator", DISABLE)
        self.db.rollback()
        self.assertEqual(self.call("categories"), list(defects.CATEGORIES))
        self.assertEqual(len(self.call("categories/INV-TEMP/history")), 1)


class DefectTest(DefectCase):
    def test_categories_match_station_devices(self):
        for device in devices("S1"):
            choices = self.call("categories?deviceId=" + device["id"])
            self.assertTrue(choices)
            self.assertEqual(choices, self.call("categories?deviceType=" + device["type"]))
            self.assertTrue(all(c["deviceType"] == device["type"] for c in choices))
            item = self.call(body=dict(REPORT, deviceId=device["id"], categoryId=choices[0]["id"]))
            self.assertEqual(item["deviceName"], device["name"])
            self.assertEqual(item["deviceType"], device["type"])
            self.assertEqual(item["categoryName"], choices[0]["name"])
        choices = self.call("categories?deviceId=S1-D1&keyword=通信")
        self.assertEqual([c["id"] for c in choices], ["INV-COMM"])
        self.assertEqual(self.call("categories?deviceType=主变&deviceId=S1-D1"), [])

    def test_return_resubmit_archive_and_timeline(self):
        item = self.call(body=dict(REPORT, location="模拟区", level="major",
                                   shutdown=True, lostKwh=0))
        did = item["id"]
        self.assertEqual((item["stationId"], item["description"], item["status"],
                          item["version"], item["result"]), ("S1", "虚构通信告警", "reported", 1, ""))
        self.assertIs(item["shutdown"], True)
        self.assertEqual(item["lostKwh"], 0)
        self.assertEqual(item["reportedAt"], item["history"][0]["at"])
        steps = [
            ("operator", "submit", "已恢复通信", "submitted", "已恢复通信"),
            ("reviewer", "return", "补充复测结果", "returned", "已恢复通信"),
            ("operator", "submit", "复测无告警", "submitted", "复测无告警"),
            ("reviewer", "archive", "", "archived", "复测无告警"),
        ]
        for version, (role, action, remark, status, result) in enumerate(steps, 2):
            payload = dict(action=action, version=version - 1)
            if remark:
                payload["note"] = remark
            previous = item["history"]
            item = self.call(did + "/actions", payload, role)
            self.assertEqual((item["status"], item["version"], item["result"]),
                             (status, version, result))
            self.assertEqual(item["history"][:-1], previous)
            event = item["history"][-1]
            self.assertEqual((event["version"], event["role"], event["action"],
                              event["note"], event["status"]),
                             (version, role, action, remark, status))
            self.assertEqual(self.call("stats?deviceId=S1-D1")["byStatus"][status], 1)
        history = self.call(did + "/history", role="manager")
        self.assertEqual(history, item["history"])
        self.assertEqual(history[0]["action"], "report")
        self.assertEqual([e["version"] for e in history], [1, 2, 3, 4, 5])
        for event in history:
            self.assertEqual(datetime.fromisoformat(event["at"]).utcoffset(), timedelta(hours=8))
        for role, action in (("operator", "submit"), ("reviewer", "return"), ("reviewer", "archive")):
            self.reject(409, did + "/actions", dict(action=action, version=5, note="重试"), role)
        self.assertEqual(self.call(did), item)

    def test_station_boundaries_and_roles(self):
        first = self.call()[0]
        second = self.call(sid="S2", role="manager")[0]
        self.assertEqual(second["stationId"], "S2")
        original = self.call(second["id"], sid="S2", role="manager")
        for role in ("operator", "reviewer"):
            self.reject(403, sid="S2", role=role)
        self.reject(403, role="unknown")
        self.reject(404, "categories?deviceId=S2-D5")
        self.reject(404, body=dict(REPORT, deviceId=second["deviceId"]))
        self.reject(404, second["id"], role="manager")
        self.reject(404, first["id"] + "/history", role="manager", sid="S2")
        self.assertEqual(self.call("?deviceId=S2-D5"), [])
        self.assertEqual(self.call("stats?deviceId=S1-D3", role="manager", sid="S2")["total"], 0)
        submit = dict(action="submit", version=1, note="已处理")
        self.reject(404, second["id"] + "/actions", submit)
        path = first["id"] + "/actions"
        for role in ("manager", "reviewer"):
            self.reject(403, body=REPORT, role=role)
            self.reject(403, path, submit, role)
        self.call(path, submit)
        for role in ("operator", "manager"):
            for action in ("archive", "return"):
                self.reject(403, path, dict(action=action, version=2, note="复核"), role)
        self.assertEqual(self.call(first["id"])["version"], 2)
        self.assertEqual(self.call(second["id"], sid="S2", role="manager"), original)

    def test_invalid_reports_do_not_create_records(self):
        before = self.call()
        for change in ({"description": " "}, {"description": []}, {"description": "a" * 1001},
                       {"categoryId": "BOX-DISPLAY"}, {"deviceId": None}, {"level": "unknown"},
                       {"lostKwh": True}, {"lostKwh": -1}, {"lostKwh": 1.5}, {"shutdown": 1},
                       {"location": {}}, {"stationId": "S2"}, {"status": "archived"}):
            with self.subTest(change=change):
                self.reject(400, body=dict(REPORT, **change))
        self.reject(404, body=dict(REPORT, categoryId="missing"))
        self.reject(404, body=dict(REPORT, deviceId="missing"))
        self.assertEqual(self.call(), before)

    def test_reject_invalid_transition_or_version_without_appending(self):
        item = self.call(body=REPORT)
        path = item["id"] + "/actions"
        submit = dict(action="submit", version=1, note="已处理")
        self.reject(409, path, dict(action="archive", version=1), "reviewer")
        for change in ({"action": []}, {"action": "invalid"}, {"note": " "}, {"version": True},
                       {"version": 1.0}, {"version": "1"}, {"version": None}, {"role": "reviewer"}):
            self.reject(400, path, dict(submit, **change))
        self.assertEqual(self.call(item["id"]), item)
        submitted = self.call(path, submit)
        self.reject(409, path, submit)
        self.reject(409, path, dict(action="archive", version=1), "reviewer")
        self.reject(400, path, dict(action="return", version=2), "reviewer")
        self.assertEqual(self.call(item["id"]), submitted)
        self.call(path, dict(action="return", version=2, note="补充"), "reviewer")
        self.reject(409, path, dict(action="archive", version=3), "reviewer")

    def test_list_and_stats_use_same_filters(self):
        item = self.call(body=dict(REPORT, location="虚构区域 A%", level="major"))
        path = item["id"] + "/actions"
        self.call(path, dict(action="submit", note="已处理", version=1))
        self.call(path, dict(action="archive", version=2), "reviewer")
        self.call(body=REPORT)
        self.call(body=dict(REPORT, deviceId="S1-D5", categoryId="BOX-DISPLAY"))
        self.assertEqual(self.call("stats")["byDeviceType"], {"逆变器": 3, "箱变": 1})
        query = "?deviceType=逆变器&categoryId=INV-COMM&deviceId=S1-D1"
        for extra, total, active in (("", 2, 1), ("&keyword=通信", 2, 1),
                                     ("&level=major&keyword=a%25", 1, 0),
                                     ("&status=archived", 1, 0), ("&status=returned", 0, 0)):
            rows = self.call(query + extra)
            stats = self.call("stats" + query + extra)
            self.assertEqual(len(rows), total)
            self.assertEqual((stats["total"], stats["open"]), (total, active))
            self.assertEqual(stats["byCategory"], {"INV-COMM": total} if total else {})
            self.assertEqual(stats["byDeviceType"], {"逆变器": total} if total else {})
            self.assertEqual(stats["byStatus"], dict(reported=active, submitted=0,
                                                     returned=0, archived=total - active))
        self.assertEqual(self.call("?keyword=逆变器+01"), self.call(query))
        self.assertTrue(self.call("stats?month=2026-11")["total"])
        self.assertEqual(self.call("stats?month=1999-01")["total"], 0)
        for bad in ("status=", "status=unknown", "level=bad", "month=2026-13",
                    "status=reported&status=archived", "stationId=S2"):
            self.reject(400, "?" + bad)
            self.reject(400, "stats?" + bad)

    def test_initialization_and_actions_respect_callers_transaction(self):
        self.db.begin_write()
        defects.initialize(self.db)
        item = defects.handle(self.db, "POST", "S1", [], {}, "operator", REPORT)
        defects.handle(self.db, "POST", "S1", [item["id"], "actions"], {}, "operator",
                       dict(action="submit", version=1, note="演示"))
        self.assertTrue(self.db.in_transaction)
        self.db.rollback()
        self.reject(404, item["id"])
        self.assertEqual(self.db.execute("SELECT count(*) FROM defects_history").fetchone()[0], 2)
        self.assertEqual(testkit.orphans(self.db), [])


class StatisticsTest(DefectCase):
    start = datetime.fromisoformat("2026-11-30T23:30:00+08:00")

    def archive(self, seconds, **report):
        finish = self.start + timedelta(seconds=seconds)
        with patch.object(defects, "now", return_value=self.start.isoformat()):
            item = self.call(body=dict(REPORT, **report))
            actions = item["id"] + "/actions"
            self.call(actions, dict(action="submit", version=1, note="虚构复核"))
        with patch.object(defects, "now", return_value=finish.isoformat()):
            return self.call(actions, dict(action="archive", version=2), "reviewer")

    def test_drill_down_counts_boundaries_and_zero(self):
        for seconds in (0, 3599, 3600, 86399, 86400):
            item = self.archive(seconds, shutdown=seconds >= 3600)
            self.assertEqual(item["elapsedSeconds"], seconds)
            self.assertEqual(item["archivedAt"], item["history"][-1]["at"])
        with patch.object(defects, "now", return_value=self.start.isoformat()):
            pending = self.call(body=dict(REPORT, deviceId="S1-D2"))
        self.assertIsNone(pending["archivedAt"])
        self.assertIsNone(pending["elapsedSeconds"])
        query = "?month=2026-11&keyword=虚构通信"
        stats = self.call("stats" + query)
        self.assertEqual(stats["byShutdown"], {"true": 3, "false": 3})
        self.assertEqual(stats["byDevice"], {"S1-D1": 5, "S1-D2": 1})
        self.assertEqual(stats["byElapsed"], {"lt1h": 2, "1to24h": 2, "gte24h": 1, "unknown": 1})
        self.assertEqual(stats["averageElapsedSeconds"], 36000)
        self.assertEqual(self.call("stats" + query + "&elapsed=known")["total"], 5)
        for group, key in (("byElapsed", "elapsed"), ("byStatus", "status"),
                           ("byDeviceType", "deviceType"), ("byDevice", "deviceId"),
                           ("byShutdown", "shutdown"), ("byCategory", "categoryId")):
            self.assertEqual(sum(stats[group].values()), stats["total"])
            for value, count in stats[group].items():
                drill = f"{query}&{key}={value}"
                self.assertEqual(len(self.call(drill)), count, drill)
                self.assertEqual(self.call("stats" + drill)["total"], count, drill)
        rows = self.call(query + "&status=archived&categoryId=INV-COMM&shutdown=true&elapsed=1to24h")
        self.assertEqual(sorted(r["elapsedSeconds"] for r in rows), [3600, 86399])
        self.assertEqual(self.call("stats" + query + "&elapsed=lt1h")["averageElapsedSeconds"], 1800)
        empty = self.call("stats?elapsed=known&status=submitted")
        self.assertEqual(empty["byDevice"], {})
        self.assertEqual(empty["byShutdown"], {"true": 0, "false": 0})
        self.assertFalse(any(empty["byElapsed"].values()))
        self.assertIsNone(empty["averageElapsedSeconds"])
        for bad in ("shutdown=1", "shutdown=true&shutdown=false", "elapsed=", "elapsed=invalid"):
            self.reject(400, "?" + bad)
            self.reject(400, "stats?" + bad)

    def test_incomplete_or_inconsistent_archive_times_are_unknown(self):
        zero = self.archive(0)
        self.assertEqual(self.call("stats")["averageElapsedSeconds"], 0)
        negative = self.archive(-1)
        self.assertIsNone(negative["elapsedSeconds"])
        for invalid in (None, "2026-11-30T23:30:10", "无时间"):
            item = self.archive(200)
            with testkit.transaction(self.db):
                self.db.execute("UPDATE defects_history SET at=? WHERE defectId=? AND action='archive'",
                                (invalid, item["id"]))
            self.assertIsNone(self.call(item["id"])["elapsedSeconds"])
        with testkit.transaction(self.db):
            self.db.execute("UPDATE defects_records SET version=version+1 WHERE id=?", (zero["id"],))
        self.assertIsNone(self.call(zero["id"])["archivedAt"])
        unknown = self.call("stats?status=archived")
        self.assertEqual(unknown["byElapsed"]["unknown"], 5)
        self.assertIsNone(unknown["averageElapsedSeconds"])
        self.assertFalse(self.call("?elapsed=known"))


class ConcurrencyTest(unittest.TestCase):
    def test_same_version_category_edits_only_append_once(self):
        gate = Barrier(2, timeout=5)
        config = testkit.fresh(self)
        with database.session(config, "demo", prepare=True) as db:
            defects.initialize(db)

        def edit(hours):
            gate.wait()
            with database.session(config, "demo", write=True) as db:
                try:
                    defects.handle(db, "PUT", "S1", ["categories", "INV-TEMP"], {}, "operator",
                                   dict(DISABLE, limitHours=hours))
                except Problem as exc:
                    return exc.status
                return 200

        with ThreadPoolExecutor(2) as pool:
            results = list(pool.map(edit, [7, 9]))
        self.assertEqual(sorted(results), [200, 409])
        with database.session(config, "demo", prepare=True) as db:
            defects.initialize(db)
            history = defects.handle(db, "GET", "S1", ["categories", "INV-TEMP", "history"],
                                     {}, "manager", {})
            self.assertEqual([r["version"] for r in history], [1, 2])
            self.assertEqual(history[-1]["limitHours"], [7, 9][results.index(200)])
            self.assertFalse(history[-1]["enabled"])

    def test_only_one_review_wins_and_survives_reinitialization(self):
        gate = Barrier(2, timeout=5)
        config = testkit.fresh(self)
        with database.session(config, "demo", prepare=True) as db:
            defects.initialize(db)
            did = defects.handle(db, "GET", "S1", [], {}, "operator", {})[0]["id"]
            defects.handle(db, "POST", "S1", [did, "actions"], {}, "operator",
                           dict(action="submit", version=1, note="已处理"))

        def review(action):
            gate.wait()
            with database.session(config, "demo", write=True) as db:
                try:
                    defects.handle(db, "POST", "S1", [did, "actions"], {}, "reviewer",
                                   dict(action=action, version=2, note="复核"))
                except Problem as exc:
                    return exc.status
                return 200

        with ThreadPoolExecutor(2) as pool:
            actions = ["archive", "return"]
            results = list(pool.map(review, actions))
        self.assertEqual(sorted(results), [200, 409])
        with database.session(config, "demo", prepare=True) as db:
            defects.initialize(db)
            item = defects.handle(db, "GET", "S1", [did], {}, "manager", {})
            self.assertEqual((item["version"], len(item["history"])), (3, 3))
            self.assertEqual(item["history"][-1]["action"], actions[results.index(200)])
            self.assertEqual(item["history"][-1]["status"], item["status"])
            self.assertEqual(len(defects.handle(db, "GET", "S1", [], {}, "manager", {})), 1)
