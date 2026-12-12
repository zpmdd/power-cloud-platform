"""在独立临时库中核对虚构巡检任务、旧文字单和事务边界。"""
import csv
import json
import sqlite3
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path
from threading import Barrier

import domain
import task_batch
from inspection import assignment
from modules import evidence, standards
from modules.evidence.test_evidence import png, upload


HEADER = "电站编号,巡检方案编号,方案版本,计划开始日期,计划结束日期\r\n"


def sample(days=1):
    return HEADER + "".join(f"S1,S1-P1,1,2026-11-{d:02},2026-11-{d:02}\r\n"
                            for d in range(1, days + 1))


def review(tasks, action="archive", note=""):
    return dict(action=action, note=note, items=[dict(id=t["id"], version=t["version"]) for t in tasks])


class TaskBatchTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "sample.sqlite"
        self.db = sqlite3.connect(self.path)
        self.db.row_factory = sqlite3.Row
        self.addCleanup(self.db.close)
        with self.db:
            domain.initialize(self.db)
            standards.initialize(self.db)
            evidence.initialize(self.db)
            task_batch.initialize(self.db)

    def call(self, body=None, path="import", role="operator", sid="S1", query=None):
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            return task_batch.handle(self.db, "GET" if body is None else "POST",
                                     sid, [path], query or {}, role, body or {})

    def reject(self, status, *args, **kwargs):
        with self.assertRaises(domain.Problem) as caught:
            self.call(*args, **kwargs)
        self.assertEqual(caught.exception.status, status, str(caught.exception))
        return str(caught.exception)

    def tasks(self):
        return [json.loads(row[0]) for row in self.db.execute("SELECT data FROM tasks ORDER BY rowid")]

    def confirm(self, text):
        report = self.call(dict(preview=True, csv=text))
        self.assertTrue(report["previewId"], report["rows"])
        return dict(preview=False, csv=text, previewId=report["previewId"], requestId="sample-import")

    def configure(self, pid="S1-P1", enabled=False):
        with self.db:
            plan = standards.handle(self.db, "GET", "S1", ["plans", pid], {}, "operator", {})
            body = dict(version=plan["version"], workPlan=plan["workPlan"], enabled=enabled,
                        cycle="每月", bindings=plan["bindings"], reason="虚构方案调整")
            standards.handle(self.db, "PUT", "S1", ["plans", pid], {}, "operator", body)

    def submit(self, task, **changes):
        body = dict(action="submit", version=task["version"], note="虚构巡检结果")
        if task.get("inspectionItems"):
            body["answers"] = [dict(itemId=item["id"], value=item["example"].split("、")
                                    if item["inputType"] == "multiChoice" else item["example"])
                               for item in task["inspectionItems"]]
        body.update(changes)
        with self.db:
            return domain.change_task(self.db, "S1", task["id"], "operator", body,
                                      save_photos=evidence.save)

    def test_station_role_and_parameters(self):
        for role in ("reviewer", "manager"):
            self.reject(403, role=role)
            self.reject(403, dict(preview=True, csv=sample()), role=role)
            self.reject(403, self.confirm(sample()), role=role)
        for role in ("operator", "manager"):
            self.reject(403, {}, "review", role)
        self.reject(403, sid="S2")
        self.reject(403, {}, "review", "reviewer", "S2")
        self.reject(404, path="review", role="reviewer")
        self.reject(400, query={"station": ["S2"]})
        self.reject(400, {}, "review", "reviewer", query={"other": [""]})
        self.assertFalse(self.tasks())

    def test_second_station_sample_name_and_rows(self):
        # 仅在生成层以管理者可读的第二站目录核对文件，接口仍限运行员。
        self.reject(403, role="manager", sid="S2")
        name, mime, text = task_batch._sample(self.db, "S2", "manager")
        self.assertEqual((name, mime), ("巡检派单-S2（虚构样表）.csv", "text/csv"))
        self.assertTrue(text.startswith("\ufeff" + HEADER))
        rows = csv.reader(text.splitlines()[1:])
        self.assertEqual([row[:2] for row in rows], [["S2", "S2-P1"], ["S2", "S2-P2"]])

    def test_download_preview_and_ordered_assignment(self):
        before = self.db.total_changes
        name, mime, text = self.call()
        self.assertEqual(name, "巡检派单-S1（虚构样表）.csv")
        self.assertEqual(mime, "text/csv")
        self.assertTrue(text.startswith("\ufeff" + HEADER))
        report = self.call(dict(preview=True, csv=text))
        self.assertNotIn("tasks", report)
        self.assertEqual((report["stationId"], report["total"], report["invalid"]), ("S1", 2, 0))
        self.assertEqual([row["line"] for row in report["rows"]], [2, 3])
        self.assertEqual(self.db.total_changes, before)
        tasks = self.call(self.confirm(text))["tasks"]
        self.assertEqual(self.tasks(), tasks)
        for task, row in zip(tasks, report["rows"]):
            fields = dict(planId=row["planId"], planVersion=row["currentVersion"], plannedDate=row["startDate"])
            snapshot = assignment(self.db, "S1", "operator", fields)
            self.assertEqual(task["title"], row["planName"])
            self.assertEqual(task["planId"], row["planId"])
            self.assertEqual({k: task[k] for k in snapshot}, snapshot)
            self.assertEqual(len(task["inspectionItems"]), row["itemCount"])
            self.assertEqual((task["status"], task["version"], task["history"][0]["action"]),
                             ("assigned", 1, "assign"))

    def test_row_errors_and_duplicates(self):
        self.configure("S1-P2")
        data = (sample() + "\nS1,S1-P1,1,2026-11-01,2026-11-01\n"
                "S1,S1-P2,1,2026-11-02,2026-11-02\nS1,S1-P1,1,2026-11-03,2026-11-02\n"
                "S2,S2-P1,1,2026-11-02,2026-11-02\nS1,S2-P1,1,2026-11-02,2026-11-02\n"
                "S1,S1-P1,1.0,2026-02-29,2026-02-29\nS1,S1-P1,1,2026-11-02\n"
                "S1,S1-P1,1,2026-11-04,2026-11-04,多余列\nS1,S1-P1,1,2026-11-05,2026-11-05")
        before = self.db.total_changes
        report = self.call(dict(preview=True, csv=data))
        self.assertNotIn("tasks", report)
        self.assertIsNone(report["previewId"])
        self.assertEqual([report[k] for k in ("total", "valid", "invalid", "duplicates")], [10, 1, 9, 2])
        rows = report["rows"]
        self.assertEqual([row["line"] for row in rows], [2] + list(range(4, 13)))
        for row, keyword in zip(rows, ["重复", "重复", "停用", "早于", "跨站", "本站", "日期", "列", "列"]):
            self.assertIn(keyword, "".join(row["errors"]))
            self.assertEqual(row["itemCount"], 0)
        self.assertIn("版本", "".join(rows[2]["errors"]))
        self.assertIsNone(rows[6]["planVersion"])
        self.assertIsNone(rows[4]["currentVersion"])
        self.assertEqual(rows[4]["planName"], "")
        self.assertEqual(self.db.total_changes, before)
        self.assertFalse(self.tasks())

    def test_periods_share_start_but_only_equal_end_dates_conflict(self):
        day = "S1,S1-P1,1,2028-02-29,2028-02-29\r\n"
        period = "S1,S1-P1,1,2028-02-29,2028-03-01\r\n"
        report = self.call(dict(preview=True, csv=HEADER + period + day + period))
        self.assertEqual([report[k] for k in ("valid", "invalid", "duplicates")], [1, 2, 2])
        self.assertEqual([row["line"] for row in report["rows"] if row["errors"]], [2, 4])
        self.assertFalse(self.tasks())
        body = self.confirm(HEADER + day + period)
        first, second = self.call(body)["tasks"]
        self.assertNotIn("plannedEndDate", first)
        self.assertEqual((second["plannedDate"], second["plannedEndDate"]), ("2028-02-29", "2028-03-01"))
        self.assertEqual(self.tasks(), [first, second])
        submitted = self.submit(second)
        self.assertEqual(submitted["plannedEndDate"], "2028-03-01")
        self.assertEqual(self.call(body)["tasks"], [first, second])
        self.assertEqual(self.tasks(), [first, submitted])

    def test_period_requires_real_dates_and_has_one_canonical_single_day_snapshot(self):
        fields = dict(planId="S1-P1", planVersion=1, plannedDate="2028-02-29")

        def snapshot(body):
            return assignment(self.db, "S1", "operator", body)

        self.assertEqual(snapshot(fields), snapshot(dict(fields, plannedEndDate="2028-02-29")))
        for end in (None, False, {}, 1, "2028-02-28", "2028-02-30", "20280301", "2028-W09-3"):
            with self.subTest(end=end), self.assertRaises(domain.Problem) as caught:
                snapshot(dict(fields, plannedEndDate=end))
            self.assertEqual(caught.exception.status, 400)
        self.assertFalse(self.tasks())

    def test_csv_limits_and_wrong_file(self):
        text = "\ufeff" + sample(20).rstrip("\r\n")
        exact = text + " " * (16384 - len(text.encode("utf-8")))
        for bad in ("", HEADER, sample(21), exact + " ", HEADER + '"未闭合',
                    sample().replace("巡检方案编号", "生产方案编号"), sample() + "\ufffd",
                    sample() + "\0", sample() + "\ud800", 1, None):
            self.reject(400, dict(preview=True, csv=bad))
        self.assertIn("第 22 行", self.reject(400, dict(preview=True, csv=sample(21))))
        self.reject(400, dict(preview=1, csv=sample()))
        self.reject(400, dict(preview=True, csv=sample(), requestId="extra"))
        self.reject(400, dict(preview=False, csv=sample()))
        self.assertFalse(self.tasks())
        tasks = self.call(self.confirm(exact))["tasks"]
        self.assertEqual(len({task["id"] for task in tasks}), 20)
        self.assertEqual([t["plannedDate"] for t in tasks], [f"2026-11-{i:02}" for i in range(1, 21)])
        self.assertEqual(len(self.call(review([self.submit(t) for t in tasks]), "review", "reviewer")["tasks"]), 20)

    def test_prior_import_receipt_identifies_partial_form_and_prevents_mixed_review(self):
        request = self.confirm(sample(2))
        receipt = self.call(request)
        good, original = receipt["tasks"]
        with self.db:
            # 模拟早期已有完整回执、尚未为单张任务保留摘要的归档格式。
            self.db.execute("DELETE FROM task_item_snapshots")
            for task in (good, original):
                task.pop("inspectionSnapshot")
                self.db.execute("UPDATE tasks SET data=? WHERE id=?", (json.dumps(task), task["id"]))
            self.db.execute("UPDATE task_imports SET result=?", (json.dumps(receipt),))
        self.configure()
        forms = domain.imported_forms(self.db, "S1")
        self.assertEqual(set(forms), {good["id"], original["id"]})
        self.assertEqual(domain.imported_forms(self.db, "S2"), {})
        self.assertIs(domain.task_summary(original, forms[original["id"]]), original)
        good = self.submit(good)
        self.assertNotIn("inspectionSnapshot", good)
        damaged = dict(original, inspectionItems=original["inspectionItems"][:-1])
        with self.db:
            self.db.execute("UPDATE tasks SET data=? WHERE id=?", (json.dumps(damaged), original["id"]))
        self.assertTrue(domain.task_summary(damaged, forms[damaged["id"]])["itemsIncomplete"])
        with self.assertRaises(domain.Problem) as refused:
            self.submit(damaged)
        self.assertEqual(refused.exception.status, 409)
        self.assertEqual(self.tasks(), [good, damaged])
        self.assertEqual(self.call(request), receipt)

        # 老版本曾允许按残留项提交。使 V2 自身的答案与项目完全匹配，仅原回执能证明缺项。
        answers = good["answers"][:-1]
        submitted = dict(damaged, status="submitted", version=2, answers=answers,
                         result=good["result"], history=[*damaged["history"], dict(good["history"][1], answers=answers)])
        self.assertTrue(domain.valid_task_items(submitted))
        with self.db:
            self.db.execute("UPDATE tasks SET data=? WHERE id=?", (json.dumps(submitted), submitted["id"]))
        for action in ("archive", "return"):
            with self.assertRaises(domain.Problem) as refused:
                domain.change_task(self.db, "S1", submitted["id"], "reviewer",
                                   dict(action=action, note="复核", version=2))
            self.assertEqual(refused.exception.status, 409)
            for rows in ([good, submitted], [submitted, good]):
                message = self.reject(409, review(rows, action, "复核"), "review", "reviewer")
                self.assertIn(submitted["id"], message)
                self.assertEqual(self.tasks(), [good, submitted])
                self.assertEqual(self.call(request), receipt)
        self.assertEqual(self.call(review([good]), "review", "reviewer")["tasks"][0]["status"], "archived")

    def test_changed_file_or_plan_requires_new_preview(self):
        body = self.confirm(self.call()[2])
        for request_id in [" ", "a" * 129, 1, None]:
            self.reject(400, dict(body, requestId=request_id))
        self.reject(400, dict(body, previewId=None))
        self.reject(409, dict(body, previewId="changed"))
        self.reject(409, dict(body, csv=body["csv"].replace("\r\n", "\n")))
        self.configure("S1-P2", enabled=True)
        error = self.reject(409, body)
        self.assertIn("第 3 行", error)
        self.assertIn("版本", error)
        updated = self.confirm(self.call()[2])
        self.configure("S1-P2")
        self.assertIn("停用", self.reject(409, updated))
        self.assertNotIn("S1-P2", self.call()[2])
        self.configure()
        self.assertEqual(self.call()[2], "\ufeff" + HEADER)
        self.assertFalse(self.tasks())
        self.assertEqual(self.db.execute("SELECT count(*) FROM task_imports").fetchone()[0], 0)

    def test_concurrent_retry_returns_original_batch_after_changes(self):
        body = self.confirm(sample(2))
        gate = Barrier(2, timeout=5)

        def confirm(_):
            with closing(sqlite3.connect(self.path)) as db, db:
                gate.wait()
                db.execute("BEGIN IMMEDIATE")
                return task_batch.handle(db, "POST", "S1", ["import"], {}, "operator", body)

        with ThreadPoolExecutor(2) as pool:
            first, second = pool.map(confirm, range(2))
        self.assertEqual(first, second)
        self.assertEqual(self.tasks(), first["tasks"])
        self.submit(first["tasks"][0])
        self.configure()
        task_batch.initialize(self.db)
        before = self.db.total_changes
        self.assertEqual(self.call(body), first)
        self.reject(409, dict(body, csv=sample()))
        self.reject(409, dict(body, previewId="other"))
        self.assertEqual(self.db.total_changes, before)
        self.assertEqual(self.tasks()[0]["status"], "submitted")
        self.assertEqual(self.db.execute("SELECT count(*) FROM task_imports").fetchone()[0], 1)

    def test_review_old_and_structured_tasks_preserves_each_submission(self):
        with self.db:
            old = domain.change_task(self.db, "S1", None, "operator", {"planId": "S1-P2"})
            task_batch.initialize(self.db)
        new = self.call(self.confirm(sample()))["tasks"][0]
        first = [self.submit(new, photos=[upload(png())]), self.submit(old)]
        returned = self.call(review(first, "return", "  请复核虚构记录  "), "review", "reviewer")["tasks"]
        for task, original in zip(returned, first):
            self.assertEqual(task["status"], "returned")
            self.assertEqual(task["history"][:-1], original["history"])
            self.assertEqual(task["history"][-1]["note"], "请复核虚构记录")
        self.assertEqual(returned[0]["photos"], first[0]["photos"])
        self.assertEqual(returned[0]["answers"], first[0]["answers"])
        self.assertNotIn("inspectionItems", returned[1])
        answers = [dict(row) for row in first[0]["answers"]]
        answers[-1]["value"] = "虚构补充说明"
        second = [self.submit(returned[1]), self.submit(returned[0], answers=answers)]
        body = review(second)
        archived = self.call(body, "review", "reviewer")["tasks"]
        self.assertEqual(archived, self.tasks())
        for task in archived:
            self.assertEqual((task["status"], task["version"]), ("archived", 5))
            self.assertEqual([e["action"] for e in task["history"]],
                             ["assign", "submit", "return", "submit", "archive"])
        self.assertEqual(archived[1]["answers"], answers)
        self.assertEqual(archived[1]["history"][1], first[0]["history"][1])
        self.assertEqual(archived[1]["photos"], [])
        pid = first[0]["photos"][0]["id"]
        self.assertEqual(evidence.handle(self.db, "GET", "S1", [new["id"], pid], {}, "reviewer", {})[2], png())
        self.reject(409, body, "review", "reviewer")
        self.assertEqual(self.tasks(), archived)

    def test_review_invalid_input_versions_and_station(self):
        a, b = self.call(self.confirm(sample(2)))["tasks"]
        a = self.submit(a)
        body = review([a])
        for bad in (review([]), review([a] * 21), review([a, a]), review([a], "return", " "),
                    review([a], "submit"), review([a], note="示" * 1001), dict(body, answers=[]),
                    dict(body, items=[None]), dict(body, items=[dict(id=a["id"], version=True)]),
                    dict(body, items=[dict(id=a["id"], version=2, photos=[])])):
            self.reject(400, bad, "review", "reviewer")
        with self.db:
            elsewhere = domain.change_task(self.db, "S2", None, "operator", {"planId": "S2-P1"})
        before = self.tasks()
        for status, task in [(409, b), (409, dict(b, version=2)), (404, elsewhere)]:
            error = self.reject(status, review([a, task]), "review", "reviewer")
            self.assertIn("第 2 行", error)
            self.assertIn(task["id"], error)
            self.assertEqual(self.tasks(), before)
        submitted = self.submit(b)
        error = self.reject(409, review([a, b]), "review", "reviewer")
        self.assertIn("版本", error)
        self.assertIn(b["id"], error)
        self.assertEqual(self.tasks(), [a, submitted, elsewhere])

    def test_receipt_and_outer_transaction_rollback(self):
        body = self.confirm(sample(2))
        self.db.execute("""CREATE TRIGGER stop_receipt BEFORE INSERT ON task_imports
                           BEGIN SELECT RAISE(ABORT, '虚构回执保存失败'); END""")
        self.assertIn("回执", self.reject(503, body))
        self.assertFalse(self.tasks())
        self.assertEqual(domain.imported_forms(self.db, "S1"), {})
        self.db.execute("DROP TRIGGER stop_receipt")
        self.db.execute("BEGIN IMMEDIATE")
        task_batch.initialize(self.db)
        result = task_batch.handle(self.db, "POST", "S1", ["import"], {}, "operator", body)
        self.assertEqual(self.tasks(), result["tasks"])
        self.db.rollback()
        self.assertFalse(self.tasks())
        self.assertEqual(domain.imported_forms(self.db, "S1"), {})
        self.assertEqual(self.db.execute("SELECT count(*) FROM task_imports").fetchone()[0], 0)

    def test_failure_on_second_write_rolls_back_both_batches(self):
        body = self.confirm(sample(2))
        self.db.execute("""CREATE TRIGGER stop_import BEFORE INSERT ON tasks
                           WHEN (SELECT count(*) FROM tasks)=1
                           BEGIN SELECT RAISE(ABORT, '虚构第二行写入失败'); END""")
        self.assertIn("第 3 行", self.reject(503, body))
        self.assertFalse(self.tasks())
        self.assertEqual(self.db.execute("SELECT count(*) FROM task_imports").fetchone()[0], 0)
        self.db.execute("DROP TRIGGER stop_import")
        tasks = [self.submit(t) for t in self.call(body)["tasks"]]
        self.db.execute("""CREATE TRIGGER stop_review BEFORE UPDATE ON tasks
                           WHEN OLD.rowid=2
                           BEGIN SELECT RAISE(ABORT, '虚构第二单写入失败'); END""")
        error = self.reject(503, review(tasks), "review", "reviewer")
        self.assertIn("第 2 行", error)
        self.assertIn(tasks[1]["id"], error)
        self.assertEqual(self.tasks(), tasks)
