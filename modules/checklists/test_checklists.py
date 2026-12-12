"""虚构数据，仅依赖内存 SQLite 和本机接口契约。"""
import json
import sqlite3
import unittest
from urllib.parse import parse_qs

from domain import Problem
from modules import checklists


class ChecklistsTest(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.row_factory = sqlite3.Row
        self.db.execute("PRAGMA foreign_keys=ON")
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
