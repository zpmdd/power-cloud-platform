"""用虚构登记记录核对恢复历时、审核历史与站内知识共享。"""
import sqlite3
import sys
import unittest
from contextlib import closing
from datetime import datetime, timedelta
from pathlib import Path
from urllib.parse import urlencode

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "services" / "api"))
from identity import test_business


DEFECTS = "/stations/S1/defects"
KNOWLEDGE = "/stations/S1/knowledge"
SHARES = KNOWLEDGE + "/shares"
DEVICE = "S1-D1"
DISCOVERY = "2024-02-29T23:30:00+08:00"
FIRST = "2024-03-01T00:29:59+08:00"
REVISED = "2024-03-01T23:30:01+08:00"


def submissions(item):
    return [(e["note"], e["recoveredAt"], e["recoverySeconds"])
            for e in item["history"] if e["action"] == "submit"]


def reference(case):
    return {key: case[key] for key in ("id", "version", "sourceVersion", "categoryVersion")}


class DefectRecoveryTest(unittest.TestCase):
    # 两种模式分别使用独立临时库、回环端口和真实服务进程。
    setUp = test_business.BusinessTest.setUp
    service = test_business.BusinessTest.service
    request = test_business.BusinessTest.request

    def report(self, label, **fields):
        body = dict(deviceId=DEVICE, categoryId="INV-COMM", description="虚构登记 · " + label,
                    **fields)
        item = self.request("operator", DEFECTS, body)
        self.assertEqual((item["stationId"], item["deviceId"], item["status"], item["version"]),
                         ("S1", DEVICE, "reported", 1))
        event, = item["history"]
        self.assertEqual((event["action"], event["at"], event["discoveredAt"]),
                         ("report", item["reportedAt"], item["discoveredAt"]))
        self.assertEqual(datetime.fromisoformat(item["reportedAt"]).utcoffset(), timedelta(hours=8))
        self.assertIsNone(item["startedAt"])
        self.assertIsNone(item["recoveredAt"])
        return item

    def action(self, item, action, note, **fields):
        role = "reviewer" if action in ("return", "archive") else "operator"
        body = dict(action=action, version=item["version"], note=note, **fields)
        saved = self.request(role, DEFECTS + "/" + item["id"] + "/actions", body)
        for key in ("id", "stationId", "deviceId", "reportedAt", "discoveredAt", "shutdown", "lostKwh"):
            self.assertEqual(saved[key], item[key], key)
        state = {"submit": "submitted", "return": "returned", "archive": "archived"}
        self.assertEqual(saved["status"], state.get(action, item["status"]))
        self.assertEqual(saved["result"], note if action == "submit" else item["result"])
        self.assertEqual(saved["history"][:-1], item["history"])
        self.assertEqual(saved["version"], item["version"] + 1)
        event = saved["history"][-1]
        self.assertEqual((event["role"], event["action"], event["note"], event["version"]),
                         (role, action, note, saved["version"]))
        self.assertEqual(event["status"], saved["status"])
        if action == "submit":
            for key in ("recoveredAt", "recoverySeconds"):
                self.assertEqual(event[key], saved[key])
        elif action != "archive":
            self.assertIsNone(saved["recoveredAt"])
            self.assertIsNone(saved["recoverySeconds"])
        self.assertEqual(saved["startedAt"], event["at"] if action == "start" else item["startedAt"])
        if action == "archive":
            self.assertEqual(saved["archivedAt"], event["at"])
            elapsed = datetime.fromisoformat(event["at"]) - datetime.fromisoformat(item["reportedAt"])
            self.assertEqual(saved["elapsedSeconds"], int(elapsed.total_seconds()))
            for key in ("recoveredAt", "recoverySeconds"):
                self.assertEqual(saved[key], item[key])
        else:
            self.assertIsNone(saved["archivedAt"])
            self.assertIsNone(saved["elapsedSeconds"])
        return saved

    def check_source(self, item):
        path = DEFECTS + "/" + item["id"]
        self.assertEqual(self.request("operator", path), item)
        self.assertEqual(self.request("reviewer", path + "/history"), item["history"])

    def selection(self, items, **filters):
        query = "?" + urlencode(dict(deviceId=DEVICE, **filters))
        rows = self.request("operator", DEFECTS + query)
        self.assertCountEqual(rows, [{k: v for k, v in item.items() if k != "history"} for item in items])
        stats = self.request("reviewer", DEFECTS + "/stats" + query)
        self.assertEqual((stats["stationId"], stats["total"]), ("S1", len(items)))
        self.assertEqual(stats["open"], sum(i["status"] != "archived" for i in items))
        self.assertEqual(stats["byShutdown"], {"true": 0, "false": len(items)})
        self.assertEqual(stats["byElapsed"]["unknown"], sum(i["archivedAt"] is None for i in items))
        self.assertEqual(sum(stats["byElapsed"].values()), len(items))
        self.assertEqual(sum(stats["byRecovery"].values()), len(items))
        return stats

    def blocked_share(self, item):
        path = SHARES + "/" + item["id"]
        self.request("reviewer", path, status=404)
        body = dict(shared=True, items=[dict(id=item["id"], version=0)])
        for url in (SHARES + "/preview", SHARES):
            self.request("operator", url, body, status=409)
        self.check_source(item)

    def revised_case(self):
        item = self.report("跨月更正", discoveredAt="2024-02-29T23:30")
        self.assertEqual(item["discoveredAt"], DISCOVERY)
        path = DEFECTS + "/" + item["id"] + "/actions"
        start = dict(action="start", version=1)
        self.request("reviewer", path, start, 403)
        self.request("operator", path.replace("/S1/", "/S2/"), start, 403)
        started = self.action(item, "start", "虚构登记开始")
        self.request("operator", path, start, 409)
        progress = self.action(started, "progress", "虚构进展甲")
        submit = dict(action="submit", note="虚构初报", version=progress["version"])
        self.request("operator", path, dict(submit, recoveredAt="2024-02-29T23:29"), 400)
        self.request("operator", path, dict(submit, recoveredAt="2024-03-01T00:00+07:00"), 400)
        self.check_source(progress)
        first = self.action(progress, "submit", "虚构初报", recoveredAt=FIRST)
        self.assertEqual((first["recoveredAt"], first["recoverySeconds"]), (FIRST, 3599))
        stats = self.selection([first], status="submitted", elapsed="unknown", recovery="lt1h")
        self.assertEqual(stats["averageRecoverySeconds"], 3599)
        self.assertIsNone(stats["averageElapsedSeconds"])
        self.blocked_share(first)
        self.request("operator", path, dict(action="archive", version=first["version"]), 403)
        self.request("reviewer", path, dict(action="archive", version=first["version"],
                                             recoveredAt=REVISED), 400)
        returned = self.action(first, "return", "虚构时间更正")
        self.assertIsNone(returned["recoveredAt"])
        self.assertIsNone(returned["recoverySeconds"])
        self.assertIsNone(self.selection([], recovery="known")["averageRecoverySeconds"])
        self.selection([returned], status="returned", recovery="unknown")
        self.blocked_share(returned)
        more = self.action(returned, "progress", "虚构进展乙")
        self.request("operator", path, dict(submit, recoveredAt=FIRST), 409)
        revised = self.action(more, "submit", "虚构更正结果", recoveredAt=REVISED)
        self.assertEqual((revised["recoveredAt"], revised["recoverySeconds"]), (REVISED, 86401))
        self.selection([], recovery="lt1h")
        self.selection([revised], status="submitted", recovery="gte24h")
        self.blocked_share(revised)
        archived = self.action(revised, "archive", "虚构归档")
        self.assertEqual(submissions(archived), [("虚构初报", FIRST, 3599), ("虚构更正结果", REVISED, 86401)])
        self.assertEqual(archived["version"], 8)
        self.assertEqual(self.selection([archived], month=archived["reportedAt"][:7],
                                        recovery="known")["averageRecoverySeconds"], 86401)
        self.selection([], month=DISCOVERY[:7])
        self.request("operator", path, dict(submit, version=archived["version"]), 409)
        self.check_source(archived)
        return archived

    def missing_case(self):
        item = self.report("更正留空", discoveredAt=DISCOVERY)
        first = self.action(item, "submit", "虚构初报乙", recoveredAt="2024-03-01T00:30")
        self.selection([first], recovery="1to24h")
        returned = self.action(first, "return", "虚构补充说明")
        blank = self.action(returned, "submit", "虚构结果未填恢复时刻")
        archived = self.action(blank, "archive", "虚构资料归档")
        self.assertIsNone(archived["startedAt"])
        self.assertIsNone(archived["recoveredAt"])
        self.assertIsNone(archived["recoverySeconds"])
        self.assertEqual(submissions(archived), [
            ("虚构初报乙", "2024-03-01T00:30:00+08:00", 3600),
            ("虚构结果未填恢复时刻", None, None)])
        stats = self.selection([archived], status="archived", elapsed="known", recovery="unknown")
        self.assertIsNone(stats["averageRecoverySeconds"])
        self.assertEqual(stats["averageElapsedSeconds"], archived["elapsedSeconds"])
        return archived

    def check_totals(self, revised, missing, pending):
        stats = self.selection([revised, missing, pending])
        self.assertEqual(stats["byRecovery"], {"lt1h": 1, "1to24h": 0, "gte24h": 1, "unknown": 1})
        self.assertEqual(stats["byStatus"], dict(reported=0, submitted=1, returned=0, archived=2))
        # 只计当前更正值 86401 和待审实报 0。首次填报及缺失值不进入分母。
        self.assertEqual(stats["averageRecoverySeconds"], 43201)
        elapsed = revised["elapsedSeconds"] + missing["elapsedSeconds"]
        self.assertEqual(stats["averageElapsedSeconds"], (elapsed + 1) // 2)
        self.selection([revised, pending], recovery="known")
        self.selection([missing], recovery="unknown")
        self.selection([], recovery="1to24h")
        self.selection([pending], status="submitted", recovery="lt1h")
        self.assertEqual(self.selection([revised], status="archived",
                                        recovery="known")["averageRecoverySeconds"], 86401)
        return stats

    def publish(self, items):
        cases = []
        for item in items:
            case = self.request("reviewer", SHARES + "/" + item["id"])
            for key in ("id", "stationId", "reportedAt", "archivedAt", "elapsedSeconds", "result"):
                self.assertEqual(case[key], item[key], key)
            self.assertEqual((case["source"], case["sourceVersion"], case["version"], case["shared"]),
                             ("defect", item["version"], 0, False))
            cases.append(case)
        refs = [reference(c) for c in cases]
        body = dict(shared=True, items=refs, note="虚构资料共享")
        preview = self.request("operator", SHARES + "/preview", body)
        self.assertEqual(preview["items"], cases)
        self.request("reviewer", SHARES, body, 403)
        self.request("operator", "/stations/S2/knowledge/shares", body, 403)
        self.request("manager", "/stations/S2/knowledge/shares", body, 403)
        # 混入归档前的版本，整批都不能发布。
        stale = [*refs[:-1], dict(refs[-1], sourceVersion=refs[-1]["sourceVersion"] - 1)]
        self.request("operator", SHARES, dict(body, items=stale), 409)
        for case in cases:
            self.request("reviewer", KNOWLEDGE + "/" + case["id"], status=404)
            self.assertEqual(self.request("operator", SHARES + "/" + case["id"] + "/history"), [])
        saved = self.request("operator", SHARES, body)
        self.assertEqual(saved["items"], [dict(id=c["id"], version=1) for c in cases])
        self.request("operator", SHARES, body, 409)
        return [dict(case, version=1, shared=True, changedAt=saved["changedAt"]) for case in cases]

    def check_shared(self, items, cases):
        for item, case in zip(items, cases):
            did = item["id"]
            self.assertEqual(self.request("reviewer", KNOWLEDGE + "/" + did), case)
            self.assertEqual(self.request("operator", SHARES + "/" + did), case)
            self.request("manager", "/stations/S2/knowledge/" + did, status=404)
            self.request("manager", "/stations/S2/defects/" + did + "/history", status=404)
            self.check_source(item)

    def other_station(self):
        return [self.request("manager", "/stations/S2/" + path) for path in
                ("defects", "defects/stats", "knowledge", "knowledge/shares", "devices")]

    def exercise(self, demo):
        with self.service(demo=demo):
            other = self.other_station()
            devices = self.request("operator", "/stations/S1/devices")
            if not demo:
                self.request(None, DEFECTS, status=401)
            body = dict(deviceId=DEVICE, categoryId="INV-COMM", description="虚构权限核对")
            self.request("reviewer", DEFECTS, body, 403)
            self.request("operator", "/stations/S2/defects", body, 403)
            self.request("operator", DEFECTS, dict(body, deviceId="S2-D1"), 404)
            for path in ("defects", "defects/stats?recovery=known", "knowledge/shares"):
                self.request("reviewer", "/stations/S2/" + path, status=403)
                if not demo:
                    self.request("manager", "/stations/S1/" + path, status=403)
            self.request("reviewer", DEFECTS + "/stats?recovery=invalid", status=400)
            self.assertIsNone(self.selection([])["averageRecoverySeconds"])
            revised = self.revised_case()
            missing = self.missing_case()
            zero = self.report("同秒记录", discoveredAt=DISCOVERY)
            pending = self.action(zero, "submit", "虚构同秒结果", recoveredAt=DISCOVERY)
            self.assertEqual(pending["recoverySeconds"], 0)
            self.blocked_share(pending)
            totals = self.check_totals(revised, missing, pending)
            items = [revised, missing]
            cases = self.publish(items)
            self.check_shared(items, cases)
            self.assertEqual(self.check_totals(revised, missing, pending), totals)
            if demo:
                self.assertEqual(self.request("manager", DEFECTS + "/" + revised["id"]), revised)
                self.request("manager", SHARES, dict(shared=False, items=[reference(cases[0])]), 403)

        with self.service(demo=demo):
            self.check_shared(items, cases)
            self.request("operator", SHARES, dict(shared=False, items=[reference(c) for c in cases]))
            for item in items:
                did = item["id"]
                self.request("reviewer", KNOWLEDGE + "/" + did, status=404)
                history = self.request("reviewer", SHARES + "/" + did + "/history")
                self.assertEqual([(e["action"], e["version"], e["sourceVersion"]) for e in history],
                                 [("withdraw", 2, item["version"]), ("share", 1, item["version"])])
                self.check_source(item)
            self.assertEqual(self.check_totals(revised, missing, pending), totals)
            self.assertEqual(self.request("reviewer", "/stations/S1/devices"), devices)
            self.assertEqual(self.other_station(), other)

    def test_demo_roles(self):
        self.exercise(demo=True)

    def test_local_accounts(self):
        self.exercise(demo=False)

    def test_archive_before_recovery_fields(self):
        # 仅在独立临时空库构造旧版两张表，不预建恢复记录表。
        with closing(sqlite3.connect(self.demo)) as db, db:
            db.executescript("""
                CREATE TABLE defects_records (
                    stationId TEXT, id TEXT, deviceId TEXT, deviceType TEXT, deviceName TEXT,
                    categoryId TEXT, categoryName TEXT, description TEXT, location TEXT,
                    level TEXT, shutdown INTEGER, lostKwh INTEGER, reportedAt TEXT,
                    status TEXT, result TEXT, version INTEGER, PRIMARY KEY (stationId,id));
                CREATE TABLE defects_history (
                    stationId TEXT, defectId TEXT, version INTEGER, action TEXT,
                    status TEXT, role TEXT, at TEXT, note TEXT,
                    PRIMARY KEY (stationId,defectId,version),
                    FOREIGN KEY (stationId,defectId) REFERENCES defects_records(stationId,id));
                INSERT INTO defects_records VALUES
                    ('S1','legacy','S1-D1','逆变器','逆变器 01','INV-COMM','通信中断',
                     '虚构旧记录','','general',0,NULL,'2024-01-10T08:00:00+08:00',
                     'archived','虚构旧结果',3);
                INSERT INTO defects_history VALUES
                    ('S1','legacy',1,'report','reported','operator','2024-01-10T08:00:00+08:00','虚构旧记录'),
                    ('S1','legacy',2,'submit','submitted','operator','2024-01-10T10:00:00+08:00','虚构旧结果'),
                    ('S1','legacy',3,'archive','archived','reviewer','2024-01-10T10:30:00+08:00','虚构旧归档');
            """)
        with self.service(demo=True):
            old = self.request("manager", DEFECTS + "/legacy")
            self.assertEqual((old["version"], old["elapsedSeconds"]), (3, 9000))
            for key in ("discoveredAt", "startedAt", "recoveredAt", "recoverySeconds"):
                self.assertIsNone(old[key])
            self.assertEqual(submissions(old), [("虚构旧结果", None, None)])
            self.selection([old], month="2024-01", elapsed="1to24h", recovery="unknown")
            # 原报缺与直提请求未填发现、开始、恢复，重启后也不补猜。
            direct = self.report("原请求")
            direct = self.action(direct, "submit", "虚构原请求结果")
            direct = self.action(direct, "archive", "虚构原请求归档")
            self.assertEqual(submissions(direct), [("虚构原请求结果", None, None)])
            missing = self.report("仅有恢复时刻")
            missing = self.action(missing, "submit", "虚构单端时间", recoveredAt=FIRST)
            self.assertEqual(submissions(missing), [("虚构单端时间", FIRST, None)])
            self.assertEqual(missing["recoveredAt"], FIRST)
            self.assertIsNone(missing["recoverySeconds"])
            cases = self.publish([old, direct])
        with self.service(demo=True):
            self.check_shared([old, direct], cases)
            self.check_source(missing)
            stats = self.selection([old, direct, missing], recovery="unknown")
            self.assertIsNone(stats["averageRecoverySeconds"])
            self.selection([], recovery="known")


if __name__ == "__main__":
    unittest.main()
