"""虚构数据，仅依赖隔离 MySQL 和本机接口契约。"""
import csv
import io
import json
import unittest
from copy import deepcopy
from urllib.parse import parse_qs, urlencode

import testkit
from domain import Problem
from modules import checklists


class ChecklistsTest(unittest.TestCase):
    def setUp(self):
        self.db = testkit.module_db(self)
        checklists.initialize(self.db)

    def call(self, path="", body=None, role="operator", sid="S1", method=None):
        route, _, query = path.partition("?")
        tail = route.split("/") if route else []
        if method is None:
            method = "GET" if body is None else ("PUT" if len(tail) == 2 else "POST")
        value = checklists.handle(self.db, method, sid, tail, parse_qs(query, keep_blank_values=True),
                                  role, {} if body is None else body)
        json.dumps(value)
        return value

    def rejected(self, status, *args, **kwargs):
        with self.assertRaises(Problem) as exc:
            self.call(*args, **kwargs)
        self.assertEqual(exc.exception.status, status)

    def create(self, **changes):
        form = self.call()
        body = dict(month=form["month"], templateVersion=form["templateVersion"],
                    action="save", answers=[])
        body.update(changes)
        return body

    def answers(self, form):
        return [dict(id=item["id"], result="ok", note="") for item in form["items"]]

    def change(self, entry, **changes):
        fields = ("name", "enabled", "version", "categoryId")
        body = {key: entry[key] for key in fields if key in entry}
        body.update(changes)
        return body

    def test_preview_is_read_only_and_has_only_enabled_items(self):
        form = self.call()
        self.assertEqual(form, self.call("form?month=2026-11"))
        self.assertEqual((form["status"], form["version"], form["id"]), ("pending", 0, None))
        self.assertEqual(form["total"], 3)
        self.assertEqual(form["filled"], 0)
        self.assertEqual([item["id"] for item in form["items"]],
                         [item["id"] for item in self.call("items?enabled=true")])
        self.assertEqual(self.call("reports?month=2026-11"), [])

    def test_initialize_respects_transaction_and_repeated_startup(self):
        self.assertTrue(self.db.in_transaction)
        item = self.call("items")[0]
        self.call("items/" + item["id"], self.change(item, name="改名（虚构）", enabled=False))
        draft = self.call("reports", self.create())
        catalog = self.call("items")
        history = self.call("reports")
        checklists.initialize(self.db)
        self.assertEqual(self.call("items"), catalog)
        self.assertEqual(self.call(), draft)
        self.assertEqual(self.call("reports"), history)
        self.db.rollback()
        self.assertEqual(self.db.execute("SELECT count(*) FROM checklists_items").fetchone()[0], 0)

    def test_category_item_maintenance_and_effective_enablement(self):
        category = self.call("categories", dict(name=" 项目资料 ", enabled=True))
        self.assertEqual(category["name"], "项目资料")
        item = self.call("items", dict(categoryId=category["id"], name="月度汇总 ABC", enabled=True))
        self.assertEqual(self.call("items?q=abc&categoryId=" + category["id"]), [item])
        self.assertIn(item["id"], [row["id"] for row in self.call()["items"]])
        category_path = "categories/" + category["id"]
        self.assertEqual(self.call("categories")[-1]["itemCount"], 1)
        disabled = self.call(category_path, self.change(category, enabled=False))
        blocked = self.call("items?q=汇总&enabled=false")[0]
        self.assertTrue(blocked["enabled"])
        self.assertFalse(blocked["categoryEnabled"])
        self.assertFalse(blocked["available"])
        self.assertEqual(self.call("items?q=项目资料&enabled=true"), [])
        self.assertNotIn(item["id"], [row["id"] for row in self.call()["items"]])
        self.call(category_path, self.change(disabled, enabled=True))
        self.assertEqual(len(self.call("items?q=汇总&enabled=true")), 1)
        moved = self.call("items/" + item["id"], self.change(
            item, categoryId=self.call("categories")[0]["id"], enabled=False))
        self.assertFalse(moved["available"])
        self.assertEqual(moved["version"], 2)
        self.assertEqual(self.call("categories")[-1]["itemCount"], 0)

    def test_catalog_requires_valid_fields_names_and_versions(self):
        category = self.call("categories")[0]
        item = self.call("items")[0]
        for name in ("  ", "字" * 41, None, [], category["name"]):
            self.rejected(400, "categories", dict(name=name, enabled=True))
        for value in (0, 1, "true", None):
            self.rejected(400, "categories", dict(name="分类", enabled=value))
        for name in (" ", "字" * 121, item["name"]):
            self.rejected(400, "items", dict(name=name, categoryId=category["id"], enabled=True))
        for kind, entry in (("items", item), ("categories", category)):
            path = kind + "/" + entry["id"]
            self.rejected(400, path, self.change(entry, version=True))
            self.rejected(400, path, self.change(entry, stationId="S2"))
            self.call(path, self.change(entry, enabled=False))
            self.rejected(409, path, self.change(entry, name="过期写入"))
            self.rejected(404, kind + "/missing", self.change(entry))

    def test_first_write_rejects_stale_preview_and_empty_template(self):
        stale = self.create()
        for category in self.call("categories"):
            self.call("categories/" + category["id"], self.change(category, enabled=False))
        self.rejected(409, "reports", stale)
        self.assertEqual(self.call()["total"], 0)
        for action in ("save", "submit"):
            self.rejected(409, "reports", self.create(action=action))
        self.assertEqual(self.call("reports?month=2026-11"), [])

    def test_draft_amend_submit_and_detail(self):
        answers = self.answers(self.call())
        answers[0].update(result="issue", note=" 索引缺页（虚构） ")
        draft = self.call("reports", self.create(answers=answers[:1]))
        path = "reports/" + draft["id"]
        self.assertEqual((draft["status"], draft["filled"], draft["issues"]), ("draft", 1, 1))
        self.assertIsNone(draft["submittedAt"])
        self.assertEqual(draft["items"][0]["note"], "索引缺页（虚构）")
        self.assertEqual(self.call(path), draft)
        self.rejected(400, path, dict(action="submit", version=1, answers=answers[1:2]))
        self.assertEqual(self.call(path), draft)
        second = self.call(path, dict(action="save", version=1, answers=answers[1:2]))
        self.assertEqual((second["filled"], second["version"]), (2, 2))
        self.rejected(409, path, dict(action="save", version=1, answers=[]))
        submitted = self.call(path, dict(action="submit", version=2, answers=answers[2:]))
        self.assertEqual((submitted["status"], submitted["version"]), ("submitted", 3))
        self.assertEqual(submitted["filled"], submitted["total"])
        self.assertEqual(submitted["issues"], 1)
        self.assertEqual(submitted["createdAt"], draft["createdAt"])
        self.assertEqual(submitted["updatedAt"], submitted["submittedAt"])
        self.assertTrue(submitted["submittedAt"].endswith("+08:00"))
        for action in ("save", "submit"):
            self.rejected(409, path, dict(action=action, version=3, answers=answers))
        self.assertEqual(self.call(path, role="reviewer"), submitted)
        self.assertEqual(self.call(), submitted)
        self.assertEqual(self.call("reports?month=2026-11&status=submitted"),
                         [{key: value for key, value in submitted.items() if key != "items"}])
        self.assertEqual(self.call("reports?status=draft"), [])

    def test_duplicate_month_and_direct_submission(self):
        answers = self.answers(self.call())
        original = self.create(action="submit", answers=answers)
        self.rejected(400, "reports", self.create(action="submit", answers=answers[:-1]))
        self.assertEqual(self.call()["status"], "pending")
        saved = self.call("reports", original)
        self.assertEqual((saved["status"], saved["version"]), ("submitted", 1))
        self.rejected(409, "reports", original)
        self.rejected(409, "reports", self.create())
        self.assertEqual(self.call(), saved)
        self.call("reports", self.create(month="2026-12"))
        self.rejected(409, "reports", self.create(month="2026-12"))
        self.assertEqual([row["month"] for row in self.call("reports")],
                         ["2026-12", "2026-11", "2026-10"])
        self.assertEqual([row["month"] for row in self.call("reports?status=draft")], ["2026-12"])
        self.assertEqual(self.call("reports?month=2026-12&status=submitted"), [])

    def test_snapshots_survive_changes_before_and_after_submission(self):
        history = self.call("form?month=2026-10")
        draft = self.call("reports", self.create())
        path = "reports/" + draft["id"]
        category = self.call("categories")[0]
        item = self.call("items")[0]
        self.call("categories/" + category["id"], self.change(category, name="新类别"))
        updated = self.call("items/" + item["id"], self.change(item, name="新名称", enabled=False))
        extra = self.call("items", dict(categoryId=category["id"], name="新检查项", enabled=True))
        future = self.call("form?month=2026-12")
        self.assertGreater(future["templateVersion"], draft["templateVersion"])
        self.assertNotIn(item["id"], [entry["id"] for entry in future["items"]])
        self.assertIn(extra["id"], [entry["id"] for entry in future["items"]])
        self.assertEqual(future["items"][0]["category"], "新类别")
        self.assertEqual(self.call(), draft)
        self.rejected(400, path, dict(action="save", version=1, answers=self.answers(future)))
        saved = self.call(path, dict(action="submit", version=1, answers=self.answers(draft)))
        self.assertEqual(saved["templateVersion"], draft["templateVersion"])
        self.assertEqual(saved["items"][0]["name"], item["name"])
        self.assertEqual(saved["items"][0]["category"], category["name"])
        self.assertEqual(saved["items"][0]["version"], item["version"])
        self.call("items/" + item["id"], self.change(updated, name="再次改名", enabled=True))
        checklists.initialize(self.db)
        self.assertEqual(self.call(), saved)
        self.assertEqual(self.call("reports/" + history["id"]), history)

    def test_only_valid_answers_for_the_frozen_template(self):
        good = self.answers(self.call())[0]
        disabled = self.call("items?enabled=false")[0]
        other = self.call("items", sid="S2", role="manager")[0]
        bad = [None, {}, [None], [good, good], [dict(good, name="修改快照")],
               [dict(good, note="字" * 301)], [dict(good, note=1)],
               [dict(good, result=[])], [dict(good, result="pass")],
               [dict(good, id=[])], [dict(good, id=disabled["id"])], [dict(good, id=other["id"])]]
        for answers in bad:
            self.rejected(400, "reports", self.create(answers=answers))
        for changes in (dict(month="2026-00"), dict(action="archive"), dict(action={}),
                        dict(templateVersion=True), dict(status="submitted"), dict(project="其他")):
            self.rejected(400, "reports", self.create(**changes))
        self.assertEqual(self.call()["status"], "pending")
        draft = self.call("reports", self.create(answers=[good]))
        path = "reports/" + draft["id"]
        for version in (True, None, "1"):
            self.rejected(400, path, dict(action="save", version=version, answers=[]))
        cleared = self.call(path, dict(action="save", version=1, answers=[dict(good, result="")]))
        self.assertEqual(cleared["filled"], 0)
        self.rejected(404, "reports/missing", dict(action="save", version=1, answers=[]))

    def test_roles_and_station_isolation(self):
        draft = self.call("reports", self.create())
        path = "reports/" + draft["id"]
        category = self.call("categories")[0]
        item = self.call("items")[0]
        for role in ("manager", "reviewer"):
            self.assertEqual(self.call(path, role=role), draft)
            self.rejected(403, "categories", dict(name="新类别", enabled=True), role=role)
            self.rejected(403, "categories/" + category["id"], self.change(category), role=role)
            self.rejected(403, "items", dict(categoryId=category["id"], name="新的", enabled=True), role=role)
            self.rejected(403, "items/" + item["id"], self.change(item), role=role)
            self.rejected(403, "reports", self.create(month="2026-12"), role=role)
            self.rejected(403, path, dict(version=1, action="submit", answers=self.answers(draft)), role=role)
        for role in ("operator", "reviewer", "unknown"):
            self.rejected(403, "reports", role=role, sid="S2")
        self.rejected(403, "items", sid="S3", role="manager")
        self.rejected(404, path, sid="S2", role="manager")
        foreign = dict(sid="S2", role="manager")
        other = self.call("form?month=2026-10", **foreign)
        self.assertNotEqual(other["project"], draft["project"])
        self.assertEqual(self.call("reports?month=2026-11", **foreign), [])
        self.rejected(404, "reports/" + other["id"])
        self.rejected(404, "reports/" + other["id"], dict(version=1, action="save", answers=[]))
        for kind in ("items", "categories"):
            foreign_id = self.call(kind, **foreign)[0]["id"]
            self.rejected(404, kind + "/" + foreign_id, self.change(self.call(kind)[0]))
        body = self.change(item, categoryId=self.call("categories", **foreign)[0]["id"])
        self.rejected(404, "items/" + item["id"], body)
        self.assertEqual(self.call(), draft)

    def test_rejects_invalid_queries_and_unsupported_routes(self):
        for path in ("reports?month=2026-13", "form?month=2026-1", "form?month=0000-12",
                     "reports?status=pending", "reports?month=", "reports?status=draft&status=submitted",
                     "items?enabled=1", "items?q=", "items?unknown=yes", "categories?q=x"):
            self.rejected(400, path)
        self.rejected(404, "inspections")
        self.rejected(404, "reports", {}, method="PUT")
        self.rejected(404, "reports/missing", {}, method="POST")
        self.rejected(400, "reports?status=draft", self.create())

    def test_history_counts_only_submitted_and_preserves_list_contract(self):
        answers = self.answers(self.call())
        draft = self.call("reports", self.create(answers=answers[:1]))
        history = self.call("history")
        self.assertEqual(history["options"]["projects"], [draft["project"]])
        self.assertEqual(history["options"]["months"], ["2026-11", "2026-10"])
        self.assertEqual([{k: v for k, v in row.items() if k != "matched"}
                          for row in history["reports"]], self.call("reports"))
        self.assertEqual(history["reports"][0]["matched"]["completionRate"], 33.33)
        summary = history["summary"]
        self.assertEqual((summary["reportCount"], summary["total"], summary["filled"],
                          summary["ok"], summary["issues"], summary["unfilled"],
                          summary["completionRate"]), (1, 3, 3, 2, 1, 0, 100))
        self.assertEqual([(row["category"], row["total"], row["issues"]) for row in summary["categories"]],
                         [("资料归档", 2, 1), ("现场标识", 1, 0)])
        self.assertEqual(summary["categories"][0]["reports"],
                         [{"month": "2026-10", "id": history["reports"][1]["id"]}])
        query = urlencode(dict(month="2026-11", project=draft["project"], status="draft"))
        drafts = self.call("history?" + query)
        self.assertEqual(drafts["options"]["months"], ["2026-11"])
        self.assertEqual([r["id"] for r in drafts["reports"]], [draft["id"]])
        self.assertEqual(drafts["summary"]["categories"], [])
        self.assertEqual(drafts["summary"]["reportCount"], 0)
        self.assertIsNone(drafts["summary"]["completionRate"])
        self.assertEqual(self.call("reports?" + query)[0]["id"], draft["id"])
        for query in ("month=2026-09", "project=none", "categoryId=unknown", "itemId=unknown"):
            self.assertEqual(self.call("reports?" + query), [])
            self.assertEqual(self.call("history?" + query)["reports"], [])
            self.rejected(404, "export?" + query)

    def test_reclassification_and_renaming_keep_old_month_and_csv_verbatim(self):
        old = self.call("form?month=2026-10")
        path = "reports/" + old["id"] + "/export"
        csv_before = self.call(path)
        first, second = self.call("categories")
        original = self.call("items")[0]
        self.call("categories/" + first["id"], self.change(first, name="新资料类别（虚构）"))
        self.call("items/" + original["id"], self.change(
            original, name="新目录（虚构）", categoryId=second["id"]))
        self.assertEqual(self.call("history")["options"]["categories"][0]["names"], [first["name"]])
        created = self.call("reports", self.create(action="submit", answers=self.answers(self.call())))
        checklists.initialize(self.db)
        self.assertEqual(self.call(path), csv_before)
        self.assertEqual(self.call("reports/" + old["id"]), old)
        all_months = self.call("history")
        self.assertEqual(all_months["summary"]["reportCount"], 2)
        self.assertEqual(len(all_months["summary"]["categories"]), 3)
        group = next(g for g in all_months["summary"]["categories"] if g["categoryId"] == second["id"])
        self.assertEqual((group["total"], group["ok"]), (3, 3))
        self.assertEqual([r["id"] for r in group["reports"]], [created["id"], old["id"]])
        query = "itemId=" + original["id"]
        item = next(entry for entry in all_months["options"]["items"] if entry["id"] == original["id"])
        self.assertEqual(item["categoryIds"], [second["id"], first["id"]])
        self.assertEqual(item["names"], ["新目录（虚构）", original["name"]])
        selected = self.call("history?" + query)
        self.assertEqual([r["matched"]["total"] for r in selected["reports"]], [1, 1])
        self.assertEqual(selected["summary"]["total"], 2)
        for category, expected in ((first, old), (second, created)):
            match = query + "&categoryId=" + category["id"]
            self.assertEqual([r["id"] for r in self.call("reports?" + match)], [expected["id"]])
            history = self.call("history?" + match)
            self.assertEqual(history["options"]["months"], [expected["month"]])
            self.assertEqual([r["id"] for r in history["reports"]], [expected["id"]])
            self.assertEqual(history["summary"]["total"], 1)
            csv_rows = self.read_csv(self.call("export?" + match))
            self.assertEqual(len(csv_rows), 1)
            self.assertEqual(csv_rows[0]["年月"], expected["month"])
            self.assertEqual(csv_rows[0]["类别编号"], category["id"])
            self.assertEqual(csv_rows[0]["项目编号"], original["id"])
            self.assertEqual(csv_rows[0]["检查项目"], next(
                row["name"] for row in expected["items"] if row["id"] == original["id"]))

    def read_csv(self, response):
        filename, mime, text = response
        self.assertTrue(filename.endswith(".csv"))
        self.assertEqual(mime, "text/csv")
        self.assertTrue(text.startswith("\ufeff"))
        return list(csv.DictReader(io.StringIO(text[1:], newline="")))

    def test_csv_uses_only_submitted_snapshots_and_quotes_text(self):
        draft = self.call("reports", self.create())
        self.rejected(409, "reports/" + draft["id"] + "/export")
        self.rejected(409, "export?status=draft")
        self.assertEqual(len(self.read_csv(self.call("export"))), 3)
        group = self.call("categories")[0]
        item = self.call("items")[0]
        self.call("categories/" + group["id"], self.change(group, name="＝示例类别"))
        self.call("items/" + item["id"], self.change(item, name="@示例项目"))
        form = self.call("form?month=2026-12")
        answers = self.answers(form)
        answers[0].update(result="issue", note="\ufeff+虚构备注")
        answers[1].update(note='含逗号,和"引号"\n第二行')
        answers[2].update(note="-示例")
        submitted = self.call("reports", self.create(month=form["month"], templateVersion=form["templateVersion"],
                                                     action="submit", answers=answers))
        detail = "reports/" + submitted["id"]
        result = self.call(detail + "/export", role="reviewer")
        self.assertEqual(result, self.call("export?month=2026-12&status=submitted", role="manager"))
        rows = self.read_csv(result)
        self.assertEqual(len(rows), 3)
        self.assertEqual(rows[0]["检查类别"], "'＝示例类别")
        self.assertEqual(rows[0]["检查项目"], "'@示例项目")
        self.assertEqual(rows[0]["备注"], "'\ufeff+虚构备注")
        self.assertEqual(rows[0]["检查结果"], "异常")
        self.assertEqual(rows[1]["备注"], answers[1]["note"])
        self.assertEqual(rows[2]["备注"], "'-示例")
        self.assertEqual(rows[0]["模板版本"], str(submitted["templateVersion"]))
        self.assertEqual(rows[0]["提交时间"], submitted["submittedAt"])
        self.assertEqual(self.call(detail), submitted)

    def test_history_and_download_scope_and_input_validation(self):
        record = self.call("reports")[0]
        path = "reports/" + record["id"] + "/export"
        for resource in ("history", "export", path):
            for role in ("operator", "reviewer"):
                self.rejected(403, resource, role=role, sid="S2")
            self.rejected(403, resource, role="unknown")
        self.rejected(404, path, role="manager", sid="S2")
        self.rejected(404, "reports/missing/export")
        self.rejected(400, path + "?month=2026-10")
        for resource in ("history", "export", "reports"):
            for query in ("project=", "month=2026-00", "status=submitting", "itemId=x&itemId=y", "unknown=1"):
                self.rejected(400, resource + "?" + query)
        site = self.call("history", role="manager", sid="S2")
        self.assertEqual(site["summary"]["issues"], 0)
        self.assertNotIn(record["project"], site["options"]["projects"])
        self.assertNotIn(record["id"], json.dumps(site))
        self.assertEqual(self.call("history?itemId=S2-CKI1")["reports"], [])
        self.rejected(404, "export?categoryId=S2-CKC1")

    def test_historical_keyword_and_identifiers_must_match_the_same_row(self):
        original = self.call("form?month=2026-10")
        first, _, other = original["items"]
        for field, value in (("categoryId", first["categoryId"]), ("itemId", first["id"])):
            query = urlencode({field: value, "q": other["name"]})
            self.assertEqual(self.call("reports?" + query), [])
            history = self.call("history?" + query)
            self.assertEqual(history["options"]["months"], [])
            self.assertEqual(history["summary"]["total"], 0)
            self.rejected(404, "export?" + query)
        query = urlencode(dict(q="  " + first["category"] + "  "))
        history = self.call("history?" + query)
        self.assertEqual(history["reports"][0]["matchingItems"], original["items"][:2])
        self.assertEqual(history["summary"]["total"], 2)
        self.assertEqual(self.call("reports?" + query), self.call("reports"))
        for path in ("history", "reports", "export"):
            for invalid in ("q=", "q=+", "q=a&q=b", "q=" + "x" * 121):
                self.rejected(400, path + "?" + invalid)

    def test_history_year_across_december_and_january(self):
        saved = {}
        for month in ("2026-12", "2027-01"):
            form = self.call("form?month=" + month)
            saved[month] = self.call("reports", dict(month=month, templateVersion=form["templateVersion"],
                                                       action="submit", answers=self.answers(form)))
        january = saved["2027-01"]
        query = urlencode(dict(year="2027", project=january["project"], reviewStatus="pending",
                               itemId=january["items"][0]["id"]))
        view = self.call("history?" + query)
        self.assertEqual((view["year"], view["options"]["months"]), ("2027", ["2027-01"]))
        self.assertEqual([r["id"] for r in self.call("reports?" + query)], [january["id"]])
        self.assertEqual((view["summary"]["reportCount"], view["summary"]["total"]), (1, 1))
        rows = self.read_csv(self.call("export?" + query + "&snapshot=" + view["snapshot"]))
        self.assertEqual([row["年月"] for row in rows], ["2027-01"])

    def test_category_counts_and_export_reconcile_across_months(self):
        original = self.call("form?month=2026-10")
        category = original["items"][0]["categoryId"]
        query = urlencode(dict(categoryId=category, project=original["project"], status="submitted"))
        self.call("reports", self.create(action="submit", answers=self.answers(self.call())))
        self.call("reports", self.create(month="2026-12", answers=self.answers(self.call())))
        data = self.call("history?" + query)
        self.assertEqual(data["options"]["months"], ["2026-11", "2026-10"])
        self.assertEqual(data["summary"]["reportCount"], 2)
        self.assertEqual(len(data["summary"]["categories"]), 1)
        group = data["summary"]["categories"][0]
        exported = self.read_csv(self.call("export?" + query))
        self.assertEqual(group["total"], len(exported))
        self.assertEqual(group["ok"], sum(row["检查结果"] == "正常" for row in exported))
        self.assertEqual(group["issues"], sum(row["检查结果"] == "异常" for row in exported))
        self.assertEqual((group["total"], group["ok"], group["issues"]), (4, 3, 1))
        self.assertEqual(len(group["reports"]), 2)
        for ref in group["reports"]:
            path = "reports/" + ref["id"]
            full = self.read_csv(self.call(path + "/export"))
            self.assertEqual(len(full), self.call(path)["total"])
            self.assertEqual([row for row in full if row["类别编号"] == category],
                             [row for row in exported if row["年月"] == ref["month"]])

    def test_snapshot_ignores_drafts_and_unmatched_submissions_with_reused_names(self):
        first = self.call("categories")[0]
        original = self.call("form?month=2026-10")
        whole = self.call("history")["snapshot"]
        by_name = urlencode(dict(q=first["name"]))
        by_id = "categoryId=" + first["id"]
        selected = self.call("history?" + by_id)
        named = self.call("history?" + by_name)
        old_csv = self.call("export?" + by_id)
        self.assertEqual(old_csv, self.call("export?" + by_name))

        self.call("categories/" + first["id"], self.change(first, name="旧类别（虚构）", enabled=False))
        replacement = self.call("categories", dict(name=first["name"], enabled=True))
        self.call("items", dict(categoryId=replacement["id"], name=original["items"][0]["name"], enabled=True))
        draft = self.call("reports", self.create())
        self.assertNotEqual(self.call("history?" + by_id)["options"], selected["options"])
        self.assertEqual(self.call("history")["snapshot"], whole)
        path = "reports/" + draft["id"]
        edited = self.call(path, dict(version=1, action="save", answers=self.answers(draft)))
        self.assertEqual(self.call("history")["snapshot"], whole)
        self.assertEqual(self.call("export?" + by_name + "&snapshot=" + named["snapshot"]), old_csv)

        self.call(path, dict(version=edited["version"], action="submit", answers=[]))
        self.rejected(409, "export?snapshot=" + whole)
        self.rejected(409, "export?" + by_name + "&snapshot=" + named["snapshot"])
        self.assertEqual(self.call("history?" + by_id)["snapshot"], selected["snapshot"])
        self.assertEqual(self.call("export?" + by_id + "&snapshot=" + selected["snapshot"]), old_csv)
        fresh = self.call("history?" + by_name)
        rows = self.read_csv(self.call("export?" + by_name + "&snapshot=" + fresh["snapshot"]))
        self.assertEqual(fresh["summary"]["total"], len(rows))
        self.assertEqual([row["类别编号"] for row in rows], [replacement["id"], first["id"], first["id"]])

    def test_snapshot_binds_normalized_filters_even_when_rows_are_identical(self):
        item = self.call("items")[0]
        self.call("items/" + item["id"], self.change(item, name="记录 AbC（虚构）"))
        report = self.call("reports", self.create(action="submit", answers=self.answers(self.call())))
        filters = dict(month=report["month"], project=report["project"], status="submitted",
                       itemId=item["id"], categoryId=item["categoryId"], q="abc")
        selected = self.call("history?" + urlencode(filters))
        token = selected["snapshot"]
        self.assertRegex(token, r"^[a-f0-9]{64}$")
        normalized = urlencode(list(reversed(list(dict(filters, q=" ABC ").items()))))
        self.assertEqual(self.call("history?" + normalized), selected)
        rows = self.call("export?" + normalized + "&snapshot=" + token)
        for key in filters:
            changed = filters.copy()
            del changed[key]
            query = urlencode(changed)
            self.assertEqual(self.call("export?" + query)[2], rows[2], key)
            self.rejected(409, "export?" + query + "&snapshot=" + token)
        empty = "month=2026-09"
        self.rejected(409, "export?" + empty + "&snapshot=" + token)
        self.rejected(404, "export?" + empty + "&snapshot=" + self.call("history?" + empty)["snapshot"])
        self.rejected(409, "export?status=draft&snapshot=" + self.call("history?status=draft")["snapshot"])
        for value in ("", "a" * 63, "A" * 64, "a" * 65, "g" * 64, token + "&snapshot=" + token):
            self.rejected(400, "export?snapshot=" + value)
        for path in ("history", "reports", "reports/" + report["id"] + "/export"):
            self.rejected(400, path + "?snapshot=" + token)

    def test_snapshot_uses_original_matching_values_before_csv_escaping(self):
        # 仅比较内存副本，不回写已经提交的月表。
        report = self.call("form?month=2026-10")
        report["items"][0]["note"] = "=虚构"
        filters = dict(itemId=report["items"][0]["id"])

        def snapshot(record):
            return checklists.history_view("S1", [record], filters)["snapshot"]

        before = snapshot(report)
        copy = deepcopy(report)
        copy["items"][1]["note"] = "未选中项目（虚构）"
        self.assertEqual(snapshot(copy), before)
        copy["items"][0]["note"] = "'=虚构"
        self.assertEqual(checklists.export_csv("S1", [report], filters), checklists.export_csv("S1", [copy], filters))
        self.assertNotEqual(snapshot(copy), before)
        for key in ("version", "templateVersion"):
            self.assertNotEqual(snapshot({**report, key: report[key] + 1}), before)
        for key in ("categoryVersion", "version"):
            copy = deepcopy(report)
            copy["items"][0][key] += 1
            self.assertNotEqual(snapshot(copy), before)
