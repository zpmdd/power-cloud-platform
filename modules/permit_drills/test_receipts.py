"""本站虚构两票演练回查及 CSV。全部记录在隔离的内存库中创建。"""
import csv
import io
import json
import sqlite3
import unittest
from hashlib import sha256
from unittest.mock import patch
from uuid import uuid4

from domain import Problem
from modules import permit_drills as drills
from modules.permit_drills.test_permit_drills import actions, form, step


class ReceiptTest(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.row_factory = sqlite3.Row
        self.db.execute("PRAGMA foreign_keys=ON")
        drills.initialize(self.db)
        self.actors = {role: None for role in ("operator", "reviewer", "manager")}

    def write(self, row=None, action=None, **changes):
        role = "operator" if action in (None, "resubmit", "execute", "finish") else "reviewer"
        body = form(**changes) if row is None else step(row, action, **changes)
        return drills.handle(self.db, "POST", "S1", actions(row) if row else [], {}, role, body,
                             actor_id=self.actors[role])

    def read(self, filters=None, snapshot=None, *, role="operator", sid="S1", method="GET", raw=None, tail=None):
        query = {k: [v] for k, v in (filters or {}).items()}
        path = ["receipts"]
        if snapshot is not None:
            path.append("export")
            query["snapshot"] = [snapshot]
        changes = self.db.total_changes
        try:
            return drills.handle(self.db, method, sid, path if tail is None else tail,
                                 query if raw is None else raw, role, {}, actor_id=self.actors.get(role))
        finally:
            self.assertEqual(self.db.total_changes, changes)

    def reject(self, code, *args, **kwargs):
        with self.assertRaises(Problem) as caught:
            self.read(*args, **kwargs)
        self.assertEqual(caught.exception.status, code)
        self.assertTrue(str(caught.exception).strip())

    def download(self, result, **kwargs):
        name, mime, data = self.read(result["filters"], result["snapshot"], **kwargs)
        self.assertEqual(name, f"电力云平台-两票虚构演练回执-{result['stationId']}-{result['snapshot'][:12]}.csv")
        self.assertEqual(mime, "text/csv")
        self.assertEqual(sha256(data.encode("utf-8")).hexdigest(), result["csvSha256"])
        self.assertTrue(data.startswith("\ufeff"))
        reader = csv.DictReader(io.StringIO(data[1:], newline=""))
        self.assertIn(result["notice"], reader.fieldnames[0])
        rows = list(reader)
        self.assertEqual(len(rows), result["stepCount"])
        for row in rows:
            self.assertEqual(row[reader.fieldnames[0]], result["stationId"])
            self.assertEqual(row["演练声明"], result["notice"])
            self.assertNotIn(None, row)
            self.assertNotIn(None, row.values())
        return rows

    @patch.object(drills, "now", side_effect=[f"2026-11-06T09:0{i}:00+08:00" for i in range(5)])
    def test_each_return_uses_adjacent_submissions_and_pending_is_explicit(self, clock):
        self.actors = {role: uuid4().hex for role in self.actors}
        row = self.write(title="虚构甲", note="虚构原说明")
        row = self.write(row, "return", note="虚构原因一")
        row = self.write(row, "resubmit", title="虚构乙", deviceId="S1-D2", note="虚构补充一")
        row = self.write(row, "return", note="虚构原因二")
        filters = dict(type="work", id=row["id"], status="returned", deviceId="S1-D2")
        result = self.read(filters)
        self.assertEqual(result["filters"], filters)
        self.assertEqual(result["notice"], "电力云平台 · 仅供本机虚构演练，不构成作业许可。")
        self.assertEqual((result["recordCount"], result["stepCount"]), (1, 4))
        self.assertEqual(result, self.read(filters, role="manager"))
        self.assertEqual(result, self.read(filters, role="reviewer"))
        self.assertEqual(self.read({"deviceId": "S1-D1"})["items"], [])
        item, = result["items"]
        history = [{k: v for k, v in e.items() if k not in ("actorId", "requestId")} for e in row["history"]]
        self.assertEqual(item["history"], history)
        self.assertEqual(item["corrections"], [
            dict(before=history[0], returned=history[1], after=history[2]),
            dict(before=history[2], returned=history[3], after=None),
        ])
        self.assertEqual((item["title"], item["deviceId"], item["createdAt"], item["updatedAt"]),
                         ("虚构乙", "S1-D2", history[0]["at"], history[-1]["at"]))
        rows = self.download(result, role="manager")
        for private in ["actorId", "requestId", "allowedActions", *self.actors.values(),
                        *(e["requestId"] for e in row["history"])]:
            self.assertNotIn(private, json.dumps([result, rows], ensure_ascii=False))
        self.assertEqual([e["版本"] for e in rows], ["1", "2", "3", "4"])
        self.assertEqual([e["更正情况"] for e in rows], ["", "已重送", "", "待重送"])
        self.assertEqual([rows[1][k] for k in ("岗位", "时间", "说明")],
                         ["审核员", history[1]["at"], "虚构原因一"])
        for index, prefix, event in ((1, "更正前", history[0]), (1, "更正后", history[2]), (3, "更正前", history[2])):
            self.assertEqual([rows[index][prefix + k] for k in ("版本", "岗位", "时间", "设备编号", "主题", "说明")],
                             [str(event["version"]), "运行员", event["at"], event["deviceId"], event["title"], event["note"]])
        self.assertFalse(any(v for k, v in rows[3].items() if k.startswith("更正后")))
        row = self.write(row, "resubmit", title="虚构丙", deviceId="S1-D3", note="虚构补充二")
        self.reject(409, filters, result["snapshot"])
        self.assertEqual(self.read(filters)["items"], [])
        latest = self.read({"deviceId": "S1-D3"})
        self.assertEqual([e["after"]["title"] for e in latest["items"][0]["corrections"]], ["虚构乙", "虚构丙"])
        self.assertEqual(self.download(latest, role="reviewer")[3]["更正后说明"], "虚构补充二")
        self.assertEqual(clock.call_count, 5)
        self.assertEqual(self.read(tail=[row["id"]])["history"], row["history"])
        drills.check_restore(self.db)

    def test_filter_binding_empty_results_and_changes_inside_or_outside_selection(self):
        first = self.write()
        second = self.write(type="operation")
        self.assertEqual([r["id"] for r in self.read()["items"]], [second["id"], first["id"]])
        filters = {"type": "operation", "status": "pending"}
        result = self.read(filters)
        self.assertEqual(result["items"][0]["corrections"], [])
        self.reject(409, {"type": "operation"}, result["snapshot"])
        self.reject(409, {"id": second["id"]}, result["snapshot"])
        self.write(first, "approve")
        self.assertEqual(result, self.read(dict(reversed(list(filters.items())))))
        self.assertEqual(self.download(result)[0]["票种"], "操作票")
        empty = self.read({"status": "archived"})
        self.assertEqual((empty["recordCount"], empty["stepCount"], empty["items"]), (0, 0, []))
        self.assertEqual(self.download(empty), [])
        self.reject(409, empty["filters"], empty["snapshot"], role="manager", sid="S2")
        for action in ("approve", "issue", "permit", "execute", "finish", "archive"):
            second = self.write(second, action)
            self.assertEqual(self.read({"status": second["status"], "id": second["id"]})["recordCount"], 1)
        self.reject(409, filters, result["snapshot"])
        self.reject(409, empty["filters"], empty["snapshot"])
        rows = self.download(self.read(empty["filters"]))
        self.assertEqual([r["演练动作"] for r in rows],
                         ["填票送审", "审核通过", "模拟签发", "模拟许可", "模拟执行", "终结", "演练归档"])
        self.assertTrue(all(r["记录号"] == second["id"] and r["当前版本"] == "7" for r in rows))

    def test_filename_identifies_query_and_version_but_requires_full_snapshot(self):
        row = self.write()
        filters = {"id": row["id"]}
        token = self.read(filters)["snapshot"]
        first = self.read(filters, token)
        self.assertEqual(first, self.read(filters, token, role="manager"))
        self.assertEqual(first[0], f"电力云平台-两票虚构演练回执-S1-{token[:12]}.csv")
        same_rows = self.read(snapshot=self.read()["snapshot"])
        self.assertEqual(first[1:], same_rows[1:])
        self.assertNotEqual(first[0], same_rows[0])
        self.reject(400, filters, token[:12])
        self.reject(409, filters, token[:-1] + ("0" if token[-1] != "0" else "1"))
        self.write(row, "return", note="虚构退回")
        self.reject(409, filters, token)
        latest = self.read(filters)["snapshot"]
        self.assertNotEqual(first[0], self.read(filters, latest)[0])

    def test_csv_neutralizes_formulas_in_every_column_and_preserves_original_text(self):
        title, note = '＝虚构,"甲"\r\n乙', "+虚构\n说明"
        row = self.write(title=title, note=note)
        row = self.write(row, "return", note="@虚构原因")
        row = self.write(row, "resubmit", deviceId="S1-D2", title="-虚构乙", note="＋虚构更正")
        result = self.read()
        rows = self.download(result)
        self.assertEqual(rows[0]["主题"], "'" + title)
        self.assertEqual(rows[0]["说明"], "'" + note)
        self.assertEqual(rows[1]["更正前主题"], "'" + title)
        self.assertEqual(rows[1]["更正前说明"], "'" + note)
        self.assertEqual(rows[1]["说明"], "'@虚构原因")
        self.assertEqual(rows[1]["更正后主题"], "'-虚构乙")
        self.assertEqual(rows[1]["更正后说明"], "'＋虚构更正")
        self.assertEqual(result["items"][0]["history"][0]["title"], title)
        self.assertEqual(self.read(tail=[row["id"]]), row)

    def test_permissions_methods_invalid_parameters_and_legacy_paths(self):
        row = self.write()
        snapshot = self.read()["snapshot"]
        empty = self.read({"id": row["id"]}, sid="S2", role="manager")
        self.assertEqual(self.download(empty, sid="S2", role="manager"), [])
        for token in (None, snapshot):
            self.reject(403, snapshot=token, role="unknown")
            self.reject(403, snapshot=token, sid="S2")
            self.reject(404, {"deviceId": "S2-D1"}, token)
            self.reject(405, snapshot=token, method="POST")
            self.reject(405, snapshot=token, method="PUT", role="manager")
            for k, v in (("id", "drill-"), ("id", row["id"] + "0"), ("type", "all"), ("status", "approve"),
                         ("deviceId", " S1-D1"), ("actorId", uuid4().hex), ("stationId", "S1"), ("role", "manager")):
                self.reject(400, {k: v}, token)
            for k, v in (("id", row["id"]), ("type", "work"), ("status", "pending"), ("deviceId", "S1-D1")):
                for bad in ([], [""], [" "], [v, v], v, [None]):
                    query = {k: bad}
                    if token:
                        query["snapshot"] = [token]
                    self.reject(400, snapshot=token, raw=query)
        self.reject(400, {"snapshot": snapshot})
        self.reject(400, tail=["receipts", "export"])
        for invalid in ("", "a"*63, "X"*64, snapshot + "0"):
            self.reject(400, snapshot=invalid)
        self.reject(400, snapshot=snapshot, raw={"snapshot": [snapshot, snapshot]})
        self.reject(400, {"type": "work"}, tail=[])
        self.reject(400, {"status": "pending"}, tail=[row["id"]])
        self.reject(404, tail=["receipts", "unknown"])
        self.actors["operator"] = "bad"
        self.reject(403)
        self.reject(403, snapshot=snapshot)

    def test_version_changes_and_incomplete_history_fail_closed(self):
        row = self.write()
        before = self.read()
        row = self.write(row, "return", note="虚构退回")
        self.write(row, "resubmit", title=row["title"], deviceId=row["deviceId"])
        self.reject(409, snapshot=before["snapshot"])
        fresh = self.read()
        self.db.execute("DELETE FROM permit_drill_steps WHERE version=2")
        self.reject(409)
        self.reject(409, snapshot=fresh["snapshot"])

    def test_actual_record_and_step_boundaries(self):
        rows = [self.write() for _ in range(200)]
        self.assertEqual(len(self.download(self.read())), 200)
        for row in rows:
            for _ in range(2):
                row = self.write(row, "return", note="虚构退回")
                row = self.write(row, "resubmit", title=row["title"], deviceId=row["deviceId"])
        full = self.read()
        self.assertEqual(len(self.download(full)), 1000)
        self.write(row, "approve")
        self.reject(413)
        self.reject(413, snapshot=full["snapshot"])
        self.assertEqual(self.read({"status": "pending"})["stepCount"], 995)
        self.write(type="operation")
        self.write(type="operation")
        self.reject(413, {"status": "pending"})
        self.assertEqual(self.read({"type": "operation"})["recordCount"], 2)

    def test_csv_limit_includes_bom_escaping_and_multibyte_text(self):
        self.write(title='=虚构,"示例"', note="虚构说明")
        result = self.read()
        data = self.read(snapshot=result["snapshot"])[2]
        size = len(data.encode("utf-8"))
        self.assertGreater(size, len(data))
        with patch.object(drills.receipts, "_MAX_BYTES", size):
            self.assertEqual(self.download(self.read())[0]["主题"], "'=虚构,\"示例\"")
        with patch.object(drills.receipts, "_MAX_BYTES", size - 1):
            self.reject(413)
            self.reject(413, snapshot=result["snapshot"])

    def test_long_correction_pairs_exceed_two_mib_before_step_or_record_limit(self):
        title, note = "虚构" * 50, "虚构" * 250
        for _ in range(140):
            row = self.write(title=title, note=note)
            for _ in range(2):
                row = self.write(row, "return", note=note)
                row = self.write(row, "resubmit", title=title, note=note, deviceId="S1-D1")
        self.reject(413)
        self.assertEqual(self.read({"id": row["id"]})["stepCount"], 5)
