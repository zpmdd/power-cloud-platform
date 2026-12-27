"""巡检配置与现有任务的隔离回归，仅使用虚构数据。"""
import json
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from http.client import HTTPConnection
from unittest.mock import patch
from urllib.parse import parse_qs, urlencode, urlsplit

import database
import testkit
import domain
import server
from inspection import assignment
from identity import test_business
from modules import evidence, standards


def draft(**changes):
    base = dict(name="虚构卡片核对", sortOrder=5, inspectionType="专项巡检", deviceType="逆变器")
    return dict(base, **changes)


def item(**changes):
    base = dict(target="卡片", name="检查标记", standard="两处标记相同", method="对照示意图",
                inputType="choice", options=["一致", "不同"], example="一致")
    return dict(base, **changes)


def config(**changes):
    base = dict(version=1, workPlan="虚构月计划", cycle="每月", enabled=True,
                bindings=[dict(id="S1-STD1", version=1)], reason="调整周期")
    return dict(base, **changes)


def new_plan(**changes):
    body = dict(name="虚构联合核对 A", workPlan="虚构资料核对", cycle="每月", enabled=False,
                bindings=[dict(id="S1-STD2", version=1), dict(id="S1-STD1", version=1)],
                reason="虚构新增方案")
    return dict(body, **changes)


class StandardsTest(unittest.TestCase):
    def setUp(self):
        self.db = testkit.module_db(self)
        domain.initialize(self.db)
        standards.initialize(self.db)
        evidence.initialize(self.db)

    def call(self, path="", method="GET", body=None, role="operator", sid="S1", **query):
        return standards.handle(self.db, method, sid, path.split("/") if path else [],
                                parse_qs(urlencode(query, doseq=True), keep_blank_values=True),
                                role, {} if body is None else body)

    def rejects(self, status, *args, **kwargs):
        with self.assertRaises(domain.Problem) as exc:
            self.call(*args, **kwargs)
        self.assertEqual(status, exc.exception.status)

    def test_initialize_is_repeatable_and_respects_caller_transaction(self):
        self.db.begin_write()
        self.db.execute("SAVEPOINT changes")
        before = self.call()
        standards.initialize(self.db)
        self.assertEqual(before, self.call())
        self.assertEqual([s["deviceType"] for s in before["items"]], ["逆变器", "箱变"])
        self.assertEqual(before["deviceTypes"], list(dict.fromkeys(d["type"] for d in domain.devices("S1"))))
        self.call(method="POST", body=draft())
        self.db.execute("ROLLBACK TO changes")
        self.assertEqual(self.call(), before)
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM tasks").fetchone()[0], 0)

    def test_framework_edit_copy_reorder_history_and_conflict(self):
        created = self.call(method="POST", body=draft())
        key = created["id"]
        self.assertEqual(created["items"], [])
        self.assertEqual(self.call()["items"][0]["id"], key)
        self.rejects(400, "plans/S1-P2", "PUT", config(bindings=[dict(id=key, version=1)]))
        pair = [item(), item(name="标记数", inputType="number", options=[], example="2.5")]
        edit = draft(version=1, reason="补充项目", items=pair)
        second = self.call(key, "PUT", edit)
        self.rejects(409, key, "PUT", edit)
        third = self.call(key, "PUT", dict(edit, version=2, reason="调整顺序", items=pair[::-1]))
        self.assertEqual(third["items"], pair[::-1])
        self.assertEqual(third["role"], "operator")
        self.assertTrue(third["at"].endswith("+08:00"))
        self.assertEqual(self.call(key + "/history"), [third, second, created])
        self.assertEqual(self.call(key, version=2), second)
        copy = self.call(method="POST", body=draft(name="虚构副本", items=second["items"]))
        self.assertNotEqual(copy["id"], key)
        self.assertEqual(copy["items"], pair)
        self.assertEqual(copy["version"], 1)
        standards.initialize(self.db)
        self.assertEqual(self.call(key), third)

    def test_filters_and_authoritative_plan_catalog(self):
        data = self.call(q="资料", deviceType="逆变器", planId="S1-P1")
        self.assertEqual([row["id"] for row in data["items"]], ["S1-STD1"])
        self.assertEqual(data["items"][0]["itemCount"], 3)
        self.assertEqual(self.call(q="s1-std1")["items"], data["items"])
        self.assertEqual(self.call(planId="S1-P2", deviceType="逆变器")["items"], [])
        self.assertEqual(self.call(deviceType="主变")["items"], [])
        self.assertEqual([(p["id"], p["name"]) for p in data["plans"]],
                         [(p["id"], p["name"]) for p in domain.plans("S1")])
        with patch.object(standards, "plans", return_value=[dict(id="S1-new", name="新虚构方案")]):
            self.assertEqual(self.call("plans/S1-new")["version"], 0)
            result = self.call("plans/S1-new", "PUT", config(version=0))
            self.assertEqual(result["name"], "新虚构方案")
            self.rejects(404, "plans/S1-P1")

    def test_rejected_queries_do_not_fall_back_to_all_rows(self):
        for query in (dict(q=" "), dict(q=["a", "b"]), dict(deviceType="外站类型"),
                      dict(planId="S2-P1"), dict(month="2026-11")):
            self.rejects(400, **query)
        for query in (dict(enabled="1"), dict(month="2026-13"), dict(month=""), dict(unknown="x")):
            self.rejects(400, "plans", **query)
        self.rejects(400, "S1-STD1", version="0")
        self.rejects(400, "S1-STD1/history", version=1)
        self.rejects(404, "S1-STD1", version=99)
        self.rejects(404, "S1-STD1/other")
        self.rejects(404, "plans/S1-P1/history/other")
        self.rejects(400, "", "POST", draft(), q="a")

    def test_station_and_role_isolation(self):
        for sid in ("S1", "S2"):
            self.assertTrue(all(row["stationId"] == sid for row in self.call(role="manager", sid=sid)["items"]))
            self.assertEqual(self.call("plans/" + sid + "-P1", role="manager", sid=sid)["standards"][0]["stationId"], sid)
        for role in ("reviewer", "manager"):
            self.call("S1-STD1/history", role=role)
            self.rejects(403, "", "POST", draft(), role=role)
            self.rejects(403, "S1-STD1", "PUT", {}, role=role)
            self.rejects(403, "plans/S1-P1", "PUT", config(), role=role)
        for role in ("operator", "reviewer", "unknown"):
            self.rejects(403, sid="S2", role=role)
        for path in ("S2-STD1", "S2-STD1/history", "plans/S2-P1", "plans/S2-P1/history"):
            self.rejects(404, path, role="manager")
        self.rejects(404, "S2-STD1", "PUT", draft())
        self.rejects(404, "plans/S2-P1", "PUT", config())
        self.rejects(404, "plans/S1-P1", "PUT", config(bindings=[dict(id="S2-STD1", version=1)]))
        self.assertEqual(len(self.call("plans/S1-P1/history")), 1)

    def test_invalid_standard_or_item_never_creates_a_revision(self):
        invalid = [
            dict(name=" "), dict(name="逆变器资料核对（虚构）"), dict(sortOrder=True),
            dict(sortOrder=-1), dict(inspectionType=""), dict(deviceType="其他"),
            dict(items={}), dict(items=[None]), dict(items=[item(), item()]), dict(unknown="x"),
            dict(items=[item()] * 31), dict(items=[item(target=[])]), dict(items=[item(standard=" ")]),
            dict(items=[item(method="")]), dict(items=[item(name="")]), dict(items=[item(inputType={})]),
            dict(items=[item(options=["一致", " 一致 "])]), dict(items=[item(options=["一致"])]),
            dict(items=[item(options=["一致", ""])]), dict(items=[item(options=[1, 2])]),
            dict(items=[item(example="其他")]), dict(items=[item(inputType="text")]),
            dict(items=[item(inputType="multiChoice", example="一致、一致")]),
            dict(items=[item(inputType="number", options=[], example="NaN")]),
            dict(items=[item(inputType="number", options=[], example="1.5k")]),
        ]
        before = self.call()
        for changes in invalid:
            with self.subTest(changes=changes):
                self.rejects(400, "", "POST", draft(**changes))
        for changes in (dict(version=True), dict(reason=" "), dict(items=None)):
            body = dict(draft(version=1, reason="虚构修改", items=[]), **changes)
            self.rejects(400, "S1-STD1", "PUT", body)
        self.rejects(400, "S1-STD1", "PUT", draft(version=1, reason="缺少明细"))
        self.assertEqual(before, self.call())

    def test_numeric_examples_reject_invalid_writes_without_new_versions(self):
        before = self.call()
        history = self.call("S1-STD1/history")
        for value in ("1.1234567", "-0.0000001", "1234567890123", "-0000000000000.1",
                      "1e2", "1E-2", "+3", "-", "1.", ".5", "-.5", "1,000", "2 3", "１.２", 1, False, None):
            with self.subTest(value=value):
                rows = [item(), item(name="虚构读数", inputType="number", options=[], example=value)]
                self.rejects(400, "", "POST", draft(items=rows))
                with self.assertRaisesRegex(domain.Problem, "第 2 项.*重新填写.*12 位.*6 位") as error:
                    self.call("S1-STD1", "PUT", draft(version=1, reason="虚构修改", items=rows))
                self.assertEqual(error.exception.status, 400)
        self.assertEqual(self.call(), before)
        self.assertEqual(self.call("S1-STD1/history"), history)

    def test_optional_examples_and_decimal_limits_match_submitted_task_values(self):
        empty = item(inputType="number", options=[])
        empty.pop("example")
        rows = [empty, dict(empty, name="虚构空值", example=""), dict(empty, name="虚构空白", example="  ")]
        created = self.call("", "POST", draft(items=rows))
        self.assertEqual([entry["example"] for entry in created["items"]], ["", "", ""])

        values = ["0", "-0", "000000000000", "  -001.010000  ", "1.123456", "-999999999999.999999"]
        rows = [dict(empty, name=f"虚构读数 {i}", example=value) for i, value in enumerate(values)]
        saved = self.call(created["id"], "PUT", draft(version=1, items=rows, reason="填写虚构示例"))
        ref = dict(id=saved["id"], version=saved["version"])
        plan = self.call("plans/S1-P1", "PUT", config(bindings=[ref]))
        url = "/api/stations/S1/tasks"
        task = server.route(self.db, "POST", urlsplit(url), "operator",
                            dict(planId=plan["id"], planVersion=plan["version"]))
        answers = [dict(itemId=row["id"], value=row["example"]) for row in task["inspectionItems"]]
        self.assertEqual([answer["value"] for answer in answers], [value.strip() for value in values])
        result = server.route(self.db, "POST", urlsplit(f"{url}/{task['id']}/actions"), "operator",
                              dict(action="submit", version=task["version"], note="虚构填报", answers=answers))
        self.assertEqual(result["answers"], answers)
        self.assertEqual(result["history"][-1]["answers"], answers)

    def test_legacy_numeric_example_survives_repair_and_reinitialization(self):
        # Simulate a revision saved before precision checks were added.
        original = self.call("S1-STD1")
        number = next(row for row in original["items"] if row["inputType"] == "number")
        number["example"] = "1.1234567"
        self.db.execute("UPDATE standards_versions SET data=? "
                        "WHERE station='S1' AND kind='standard' AND id='S1-STD1' AND version=1",
                        (json.dumps(original),))
        url = urlsplit("/api/stations/S1/tasks")
        task = server.route(self.db, "POST", url, "operator", dict(planId="S1-P1", planVersion=1))
        self.assertIn("1.1234567", [row["example"] for row in task["inspectionItems"]])
        self.rejects(400, "", "POST", draft(items=original["items"]))
        change = draft(version=1, reason="修订虚构示例", items=original["items"])
        self.rejects(400, "S1-STD1", "PUT", change)
        change["items"] = [dict(row, example="1.123456") if row is number else row for row in original["items"]]
        saved = self.call("S1-STD1", "PUT", change)
        self.rejects(409, "S1-STD1", "PUT", change)
        standards.initialize(self.db)
        self.assertEqual(self.call("S1-STD1/history"), [saved, original])
        self.assertEqual(self.call("plans/S1-P1")["standards"], [original])
        self.assertEqual(server.route(self.db, "GET", url, "reviewer", {}), [task])

    def test_plan_description_is_independent_of_work_and_revision_reason(self):
        plan = self.call("plans", "POST", new_plan(description="虚构说明"))
        path = "plans/" + plan["id"]
        config_body = {k: plan[k] for k in ("version", "workPlan", "cycle", "enabled", "bindings")}
        revised = self.call(path, "PUT", dict(config_body, description="虚构月检", reason="补充文字"))
        self.call(path, "PUT", dict(config_body, version=revised["version"], enabled=True, reason="虚构启用"))
        live = self.call(path)
        self.assertEqual((live["description"], live["workPlan"], live["reason"]), ("虚构月检", plan["workPlan"], "虚构启用"))

    def test_area_assignment_uses_plan_standard_version(self):
        areas = ["虚构甲区", "虚构乙区"]
        standard = self.call("", "POST", draft(inspectionType="区域", inspectionAreas=areas, items=[item()]))
        plan = self.call("plans", "POST", new_plan(enabled=True, bindings=[dict(id=standard["id"], version=1)]))
        self.call(standard["id"], "PUT", draft(version=1, reason="虚构改版", inspectionType="区域",
                                               inspectionAreas=["虚构丙区"], items=[item()]))
        snapshot = assignment(self.db, "S1", "operator", dict(planId=plan["id"], planVersion=1))
        row, = snapshot["inspectionItems"]
        self.assertEqual((row["inspectionType"], row["inspectionAreas"]), ("区域", areas))

    def test_new_plan_catalog_pins_order_and_versions_without_dispatch(self):
        name = "虚构" + "甲" * 78
        body = new_plan(name=name, enabled=True)
        saved = self.call("plans", "POST", body)
        key = saved["id"]
        path = "plans/" + key
        self.assertEqual(saved, dict(body, id=key, stationId="S1", version=1, role="operator", at=saved["at"]))
        self.assertIn(dict(id=key, name=name), domain.plans("S1", self.db))
        self.assertNotIn(key, [p["id"] for p in domain.plans("S1")])
        self.assertIn(saved, self.call()["plans"])
        self.assertEqual(self.call("plans", q=name, enabled="true")["items"],
                         [dict(saved, taskCount=0, executedCount=0)])
        self.assertEqual(self.call("plans", q=name, enabled="false")["items"], [])
        self.assertCountEqual([s["id"] for s in self.call(planId=key)["items"]], ["S1-STD1", "S1-STD2"])
        initial = dict(saved, standards=[self.call("S1-STD2"), self.call("S1-STD1")])
        self.assertEqual(self.call(path, role="reviewer"), initial)
        updated = self.call("S1-STD1", "PUT", draft(version=1, reason="改版", items=[item()]))
        impact = self.call(path + "/impact")
        self.assertEqual((impact["plan"], impact["previous"], impact["updates"]), (initial, None, [updated]))
        ref = dict(id=updated["id"], version=updated["version"])
        revised = self.call(path + "/references", "PUT", dict(version=1, bindings=[ref], reason="核对新版"))
        self.assertEqual(revised["bindings"], [body["bindings"][0], ref])
        standards.initialize(self.db)
        self.assertEqual(self.call(path, version=1), initial)
        self.assertEqual(self.call(path + "/impact")["previous"], initial)
        self.assertEqual([r["version"] for r in self.call(path + "/history")], [2, 1])
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM tasks").fetchone()[0], 0)

    def test_new_plan_rejects_incomplete_config_and_out_of_scope_references(self):
        empty = self.call(method="POST", body=draft())
        before = self.call("plans")
        for missing in new_plan():
            body = new_plan()
            del body[missing]
            self.rejects(400, "plans", "POST", body)
        for changes in (dict(name=" "), dict(name="甲" * 81), dict(name="虚构\n计划"),
                        dict(version=1), dict(id="S1-P1"), dict(enabled=1), dict(cycle="有时"),
                        dict(reason=" "), dict(workPlan=""), dict(bindings=[]),
                        dict(bindings=[dict(id="S1-STD1", version=1)] * 2),
                        dict(bindings=[dict(id=empty["id"], version=1)])):
            self.rejects(400, "plans", "POST", new_plan(**changes))
        for ref in (dict(id="S2-STD1", version=1), dict(id="S1-STD1", version=99)):
            self.rejects(404, "plans", "POST", new_plan(bindings=[new_plan()["bindings"][0], ref]))
        self.rejects(409, "plans", "POST", new_plan(name=domain.plans("S1")[0]["name"]))
        self.assertEqual(self.call("plans"), before)
        self.assertEqual(domain.plans("S1", self.db), domain.plans("S1"))
        created = self.call("plans", "POST", new_plan(name="  虚构联合核对 A  "))
        self.assertEqual(created["name"], new_plan()["name"])
        self.rejects(409, "plans", "POST", new_plan(name="虚构联合核对 a"))
        self.assertEqual(len(self.call("plans/" + created["id"] + "/history")), 1)

    def test_new_plan_rolls_back_both_writes_without_committing_the_caller(self):
        existing = self.call(method="POST", body=draft())
        before = self.db.execute("SELECT COUNT(*) FROM standards_versions").fetchone()[0]
        append = standards._append

        def failed_append(*args):
            append(*args)
            raise database.IntegrityError("虚构保存失败")

        with patch.object(standards, "_append", side_effect=failed_append):
            with self.assertRaises(database.IntegrityError):
                self.call("plans", "POST", new_plan())
        self.assertEqual(self.call(existing["id"]), existing)
        self.assertEqual(domain.plans("S1", self.db), domain.plans("S1"))
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM standards_versions").fetchone()[0], before)
        self.db.begin_write()
        self.db.execute("SAVEPOINT caller")
        created = self.call("plans", "POST", new_plan())
        self.db.execute("ROLLBACK TO caller")
        self.assertEqual(domain.plans("S1", self.db), domain.plans("S1"))
        self.rejects(404, "plans/" + created["id"])
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM standards_versions").fetchone()[0], before)
        self.db.commit()
        self.rejects(409, "plans", "POST", new_plan(name=domain.plans("S1")[0]["name"]))
        self.assertFalse(self.db.in_transaction)
        self.call("plans", "POST", new_plan())
        self.db.rollback()
        self.assertEqual(domain.plans("S1", self.db), domain.plans("S1"))

    def test_plan_keeps_order_and_pinned_versions_after_standard_changes(self):
        original = self.call("plans/S1-P1")
        old = original["standards"][0]
        changed = self.call("S1-STD1", "PUT", draft(version=1, reason="修改卡片", items=[item()]))
        self.assertEqual(self.call("plans/S1-P1"), original)
        refs = [dict(id="S1-STD2", version=1), dict(id="S1-STD1", version=2)]
        body = config(bindings=refs, enabled=False)
        saved = self.call("plans/S1-P1", "PUT", body)
        self.rejects(409, "plans/S1-P1", "PUT", body)
        self.assertEqual(self.call("plans/S1-P1", version=1), original)
        self.assertEqual(self.call("plans/S1-P1")["standards"], [self.call("S1-STD2"), changed])
        self.assertEqual(self.call("S1-STD1", version=1), old)
        self.assertEqual(self.call("plans/S1-P1/history")[0]["bindings"], refs)
        self.assertEqual(self.call("plans", enabled="false", q="月计划")["items"][0]["version"], saved["version"])
        self.assertEqual(self.call("plans", enabled="true", q="逆变器")["items"], [])
        self.assertEqual(len(self.call(planId="S1-P1")["items"]), 2)
        self.assertEqual(self.call("plans/S1-P2")["version"], 1)
        self.assertEqual(self.call("plans/S2-P1", role="manager", sid="S2")["version"], 1)

    def test_plan_rejects_bad_bindings_and_missing_fields(self):
        path = "plans/S1-P1"
        before = self.call(path)
        for changes in (dict(version=False), dict(enabled=1), dict(workPlan=" "), dict(reason=""),
                        dict(cycle="有时"), dict(bindings=[]), dict(bindings=[None]),
                        dict(bindings=[dict(id="S1-STD1", version=True)]), dict(bindings="S1-STD1"),
                        dict(bindings=[dict(id="S1-STD1", version=1)] * 2),
                        dict(bindings=[dict(id="S1-STD1", version=1, name="额外字段")])):
            self.rejects(400, path, "PUT", config(**changes))
        self.rejects(404, path, "PUT", config(bindings=[dict(id="S1-STD1", version=100)]))
        self.rejects(400, path, "PUT", {"version": 1})
        self.assertEqual(self.call(path), before)

    def test_read_only_execution_counts_and_unchanged_tasks(self):
        def assign():
            return domain.change_task(self.db, "S1", None, "operator", {"planId": "S1-P1"})

        def action(task, role, name):
            return domain.change_task(self.db, "S1", task["id"], role,
                                      dict(action=name, version=task["version"], note="虚构结果"))

        def stored_tasks():
            return [tuple(row) for row in self.db.execute("SELECT * FROM tasks ORDER BY id")]

        with patch.object(domain, "now", return_value="2026-11-30T23:59:59+08:00"):
            first = assign()
            assign()
        with patch.object(domain, "now", return_value="2026-12-01T00:00:01+08:00"):
            first = action(first, "operator", "submit")
            first = action(first, "reviewer", "return")
            first = action(first, "operator", "submit")
            action(first, "reviewer", "archive")
            assign()
        snapshot = stored_tasks()
        self.call("S1-STD1", "PUT", draft(version=1, reason="修改", items=[item()]))
        self.call("plans/S1-P1", "PUT", config(enabled=False, bindings=[dict(id="S1-STD1", version=2)]))
        for month, expected in [("2026-11", (2, 1)), ("2026-12", (1, 0)), ("2026-10", (0, 0))]:
            plan = self.call("plans", month=month)["items"][0]
            self.assertEqual((plan["taskCount"], plan["executedCount"]), expected)
        self.assertEqual(self.call("plans", role="manager", sid="S2")["items"][0]["taskCount"], 0)
        self.assertEqual(snapshot, stored_tasks())
        # 直接调用领域函数只用于构造旧单。启停与派单快照由 HTTP 入口处理。
        self.assertEqual(assign()["status"], "assigned")

    def test_plan_counts_validate_only_relevant_task_histories(self):
        with patch.object(domain, "now", return_value="2026-11-30T23:59:59+08:00"):
            task = domain.change_task(self.db, "S1", None, "operator", {"planId": "S1-P1"})
        with patch.object(domain, "now", return_value="2026-12-01T00:00:01+08:00"):
            for action, role in (("submit", "operator"), ("archive", "reviewer")):
                task = domain.change_task(self.db, "S1", task["id"], role,
                                          dict(version=task["version"], action=action, note="虚构结果"))
            domain.change_task(self.db, "S1", None, "operator", {"planId": "S1-P2"})
        self.assertNotIn("plannedDate", task)
        self.assertNotIn("planVersion", task)
        self.call("plans/S1-P1", "PUT", config(enabled=False))
        for filters in ({}, {"month": "2026-11"}):
            row, = self.call("plans", q="逆变器", **filters)["items"]
            self.assertEqual((row["taskCount"], row["executedCount"]), (1, 1))

        healthy = self.call("plans", q="箱变")
        other = self.call("plans", sid="S2", role="manager")
        december = self.call("plans", month="2026-12")
        assign, submit, archive = task["history"]
        missing = dict(task)
        del missing["history"]
        for cause, broken, month_known in (
            ("缺少历史", missing, False),
            ("空值", dict(task, history=None), False),
            ("空列表", dict(task, history=[]), False),
            ("无派单", dict(task, history=[submit, archive]), False),
            ("派单角色不符", dict(task, history=[dict(assign, role="reviewer"), submit, archive]), False),
            ("无效派单日", dict(task, history=[dict(assign, at="2026-11-31T10:00:00"), submit, archive]), False),
            ("缺中间提交", dict(task, history=[assign, archive]), True),
            ("中间记录为空", dict(task, history=[assign, None, archive]), True),
            ("长度吻合但越级归档", dict(task, history=[assign, archive], version=2), True),
            ("状态矛盾", dict(task, status="submitted"), True),
        ):
            with self.subTest(cause=cause):
                raw = json.dumps(broken)
                self.db.execute("UPDATE tasks SET data=? WHERE id=?", (raw, task["id"]))
                for filters in ({}, {"month": "2026-11"}, {"q": "逆变器"}, {"enabled": "false"}):
                    self.rejects(409, "plans", **filters)
                if month_known:
                    self.assertEqual(self.call("plans", month="2026-12"), december)
                else:
                    self.rejects(409, "plans", month="2026-12")
                self.assertEqual(self.call("plans", enabled="true"), healthy)
                self.assertEqual(self.call("plans", q="箱变", month="2026-12")["items"], healthy["items"])
                self.assertEqual(self.call("plans", q="虚构无匹配")["items"], [])
                self.assertEqual(self.call("plans", sid="S2", role="manager"), other)
                stored = self.db.execute("SELECT data FROM tasks WHERE id=?", (task["id"],)).fetchone()
                self.assertEqual(stored[0], raw)

    def test_impact_is_separate_from_immutable_plan_and_legacy_tasks(self):
        path = "plans/S1-P1"
        initial = self.call(path)
        first = self.call(path + "/impact")
        self.assertEqual(first["plan"], initial)
        self.assertIsNone(first["previous"])
        self.assertEqual(first["updates"], [])
        self.assertEqual(first["taskCount"], 0)
        domain.change_task(self.db, "S1", None, "operator", {"planId": "S1-P1"})
        domain.change_task(self.db, "S1", None, "operator", {"planId": "S1-P2"})
        # 同一任务的多个巡视项目只计一张。保留缺少版本或项目快照的旧数据。
        ref = dict(standardId="S1-STD1", standardVersion=1)
        for station, key, version, items in [
                ("S1", "a", 1, [ref, ref]), ("S1", "b", 1, [dict(standardId="S1-STD1")]),
                ("S1", "c", 2, [ref]), ("S2", "d", 1, [ref])]:
            row = dict(planId="S1-P1", planVersion=version, inspectionItems=items)
            self.db.execute("INSERT INTO tasks VALUES(?,?,?)", (station, key, json.dumps(row)))
        before = self.db.execute("SELECT data FROM tasks ORDER BY id").fetchall()
        self.call(path, "PUT", config(enabled=False))
        latest = self.call("S1-STD1", "PUT", draft(version=1, items=[item()], reason="核对版本"))
        for v, expected in [(1, 2), (2, 1)]:
            report = self.call(path + "/impact", version=v, role="reviewer")
            self.assertEqual(report["taskCount"], 4)
            self.assertEqual(report["versionTaskCount"], expected)
            self.assertEqual(report["unversionedTaskCount"], 1)
            self.assertEqual(report["referenceCounts"], [dict(id="S1-STD1", version=1, taskCount=2)])
            self.assertEqual(report["updates"], [latest])
        self.assertEqual(self.call(path + "/impact")["previous"], initial)
        self.assertEqual(self.call(path, version=1), initial)
        self.assertEqual(self.db.execute("SELECT data FROM tasks ORDER BY id").fetchall(), before)
        self.rejects(400, path + "/impact", month="2026-11")
        self.rejects(404, path + "/impact", version=9)
        self.rejects(404, "S1-STD1/impact")
        self.rejects(403, path + "/impact", sid="S2")
        self.rejects(404, path + "/impact", sid="S2", role="manager")

    def test_confirm_updates_only_selected_references_without_changing_order(self):
        path = "plans/S1-P1"
        refs = [dict(id="S1-STD2", version=1), dict(id="S1-STD1", version=1)]
        self.call(path, "PUT", config(bindings=refs, enabled=False))
        original = self.call(path)
        for ref in refs:
            self.call(ref["id"], "PUT", draft(name=ref["id"], version=1, items=[item()], reason="核对项目"))
        body = dict(version=2, bindings=[dict(id="S1-STD1", version=2)], reason="仅更新第二条")
        updated = self.call(path + "/references", "PUT", body)
        self.assertEqual(updated["bindings"], [refs[0], body["bindings"][0]])
        self.assertEqual(updated["version"], 3)
        for field in ("name", "workPlan", "enabled", "cycle"):
            self.assertEqual(updated[field], original[field])
        self.assertEqual(self.call(path, version=2), original)
        self.assertEqual(self.call(path + "/impact")["previous"], original)
        self.assertEqual([row["id"] for row in self.call(path + "/impact")["updates"]], ["S1-STD2"])
        self.rejects(409, path + "/references", "PUT", body)
        self.rejects(400, path + "/references", "PUT", dict(body, version=3))
        self.assertEqual(len(self.call(path + "/history")), 3)

    def test_reference_update_rejects_stale_preview_empty_latest_and_unrelated_fields(self):
        path = "plans/S1-P1/references"
        body = dict(version=1, bindings=[dict(id="S1-STD1", version=2)], reason="核对项目")
        self.call("S1-STD1", "PUT", draft(version=1, items=[item()], reason="调整选项"))
        for role in ("reviewer", "manager"):
            self.rejects(403, path, "PUT", body, role=role)
        self.rejects(403, path, "PUT", body, sid="S2")
        self.rejects(404, "plans/S2-P1/references", "PUT", body)
        self.rejects(404, path, "PUT", dict(body, bindings=[dict(id="S2-STD1", version=1)]))
        for patch_body in (dict(enabled=False), dict(cycle="每日"), dict(reason=""),
                           dict(bindings=[]), dict(bindings=body["bindings"] * 2),
                           dict(bindings=body["bindings"] + [dict(id="S1-STD2", version=1)])):
            self.rejects(400, path, "PUT", dict(body, **patch_body))
        self.call("S1-STD1", "PUT", draft(version=2, items=[], reason="新版只有框架"))
        self.rejects(409, path, "PUT", body)
        self.rejects(400, path, "PUT", dict(body, bindings=[dict(id="S1-STD1", version=3)]))
        self.assertEqual(self.call("plans/S1-P1/impact")["updates"][0]["items"], [])
        self.assertEqual(len(self.call("plans/S1-P1/history")), 1)

    def test_station_route_freezes_confirmed_references_only_for_new_assignments(self):
        path = "plans/S1-P1"
        url = urlsplit("/api/stations/S1/tasks")

        def issue(**kwargs):
            return server.route(self.db, "POST", url, "operator", dict(planId="S1-P1", **kwargs))

        legacy = issue()
        first = issue(planVersion=1)
        self.assertNotIn("planVersion", legacy)
        self.assertTrue(first["inspectionItems"])
        self.call("S1-STD1", "PUT", draft(version=1, items=[item()], reason="调整项目"))
        self.assertEqual(issue(planVersion=1)["inspectionItems"], first["inspectionItems"])
        ref = dict(id="S1-STD1", version=2)
        self.call(path + "/references", "PUT", dict(version=1, bindings=[ref], reason="确认更新"))
        with self.assertRaises(domain.Problem) as stale:
            issue(planVersion=1)
        self.assertEqual(stale.exception.status, 409)
        second = issue(planVersion=2)
        self.assertEqual([(i["standardVersion"], i["name"]) for i in second["inspectionItems"]],
                         [(2, item()["name"])])
        result = self.call(path + "/impact")
        self.assertEqual((result["taskCount"], result["versionTaskCount"], result["unversionedTaskCount"]),
                         (4, 1, 1))
        self.assertEqual(result["referenceCounts"], [dict(ref, taskCount=1)])
        self.assertEqual(self.call(path + "/impact", version=1)["referenceCounts"][0]["taskCount"], 2)
        self.call(path, "PUT", config(version=2, enabled=False, bindings=[ref]))
        for body in ({}, dict(planVersion=3)):
            with self.assertRaises(domain.Problem) as disabled:
                issue(**body)
            self.assertEqual(disabled.exception.status, 409)
        tasks = server.route(self.db, "GET", url, "operator", {})
        self.assertEqual(len(tasks), 4)
        self.assertIn(first, tasks)
        self.assertIn(legacy, tasks)


class QuietHandler(server.Handler):
    def log_message(self, *args):
        pass


class StandardsHttpTest(unittest.TestCase):
    def test_http_role_filter_and_two_concurrent_writers(self):
        storage = testkit.fresh(self)
        with server.create_server(storage) as http:
            http.RequestHandlerClass = QuietHandler

            def request(suffix, method="GET", body=None, role="operator"):
                with closing(HTTPConnection(*http.server_address, timeout=5)) as conn:
                    payload = None if body is None else json.dumps(body)
                    conn.request(method, "/api/stations/S1/standards" + suffix, payload,
                                 headers={"X-Demo-Role": role, "Content-Type": "application/json"})
                    response = conn.getresponse()
                    return response.status, json.loads(response.read())

            worker = threading.Thread(target=http.serve_forever, kwargs={"poll_interval": 0.02})
            worker.start()
            try:
                status, result = request("?" + urlencode({"deviceType": "箱变"}))
                self.assertEqual(status, 200)
                self.assertEqual(len(result["items"]), 1)
                self.assertEqual(request("", "POST", draft(), "manager")[0], 403)
                self.assertEqual(request("/plans/S1-P1", "PUT", config(), "reviewer")[0], 403)
                status, created = request("", "POST", draft())
                self.assertEqual(status, 200)
                suffix = "/" + created["id"]

                def save(label):
                    return request(suffix, "PUT", draft(version=1, reason=label, items=[item(name=label)]))[0]

                with ThreadPoolExecutor(max_workers=2) as pool:
                    self.assertEqual(sorted(pool.map(save, ["项目甲", "项目乙"])), [200, 409])
                self.assertEqual(len(request(suffix + "/history")[1]), 2)
                plan = config(bindings=[dict(id=created["id"], version=2)])
                self.assertEqual(request("/plans/S1-P1", "PUT", plan)[0], 200)
                self.assertEqual(request("/plans/S1-P1")[1]["standards"][0], request(suffix)[1])
                edit = draft(version=2, reason="增补选项", items=[item(options=["一致", "不同", "缺失"])])
                self.assertEqual(request(suffix, "PUT", edit)[0], 200)
                impact = request("/plans/S1-P1/impact")[1]
                self.assertEqual(impact["updates"][0]["version"], 3)
                refs = dict(version=2, bindings=[dict(id=created["id"], version=3)], reason="更新引用")
                with ThreadPoolExecutor(max_workers=2) as pool:
                    attempts = list(pool.map(lambda _: request("/plans/S1-P1/references", "PUT", refs)[0], range(2)))
                self.assertEqual(sorted(attempts), [200, 409])
                self.assertEqual(request("/plans/S1-P1?version=2")[1], impact["plan"])
            finally:
                http.shutdown()
                worker.join()
        with database.session(storage, "demo", prepare=True) as db:
            standards.initialize(db)
            row = standards.handle(db, "GET", "S1", ["plans", "S1-P1"], {}, "operator", {})
            self.assertEqual(row["bindings"], refs["bindings"])


class NewPlanHttpTest(unittest.TestCase):
    # 每种模式分别新建临时业务库，重启同一服务时复用本用例的数据库。
    setUp = test_business.BusinessTest.setUp
    service = test_business.BusinessTest.service
    plans = "/stations/S1/standards/plans"
    tasks = "/stations/S1/tasks"

    def exchange(self, role, method, path, body):
        headers = dict(self.headers[role]) if role else {}
        if body is not None:
            headers["Content-Type"] = "application/json"
            body = json.dumps(body, ensure_ascii=False).encode()
        with closing(HTTPConnection("127.0.0.1", self.port, timeout=5)) as conn:
            conn.request(method, "/api" + path, body, headers)
            response = conn.getresponse()
            data = json.loads(response.read())
        if response.status >= 400:
            self.assertTrue(isinstance(data.get("error"), str) and data["error"].strip(), path)
        return response.status, data

    def request(self, role, path, body=None, status=200, *, method=None):
        method = method or ("POST" if body is not None else "GET")
        code, data = self.exchange(role, method, path, body)
        self.assertEqual(code, status, (method, path))
        return data

    def create_once(self):
        ready = threading.Barrier(2, timeout=5)

        def create():
            ready.wait()
            return self.exchange("operator", "POST", self.plans, new_plan())

        with ThreadPoolExecutor(max_workers=2) as pool:
            calls = [pool.submit(create) for _ in range(2)]
            responses = [f.result() for f in calls]
        self.assertCountEqual([status for status, _ in responses], [200, 409])
        saved, = [row for status, row in responses if status == 200]
        self.assertEqual((saved["version"], saved["enabled"]), (1, False))
        query = urlencode(dict(q=saved["name"], enabled="false"))
        self.assertEqual(self.request("reviewer", self.plans + "?" + query)["items"],
                         [dict(saved, taskCount=0, executedCount=0)])
        return saved

    def test_damaged_task_does_not_block_other_plans_after_restart(self):
        for demo in (True, False):
            with self.subTest(demo=demo):
                other = self.plans.replace("/S1/", "/S2/")
                with self.service(demo=demo):
                    other_before = self.request("manager", other)
                    task = self.request("operator", self.tasks, dict(planId="S1-P1"))
                    legacy = self.request("operator", self.tasks, dict(planId="S1-P2"))
                    self.assertNotIn("plannedDate", legacy)
                    self.assertNotIn("inspectionItems", legacy)
                    self.request("operator", self.tasks + "/" + legacy["id"] + "/actions",
                                 dict(action="submit", version=1, note="虚构旧单"))
                    month = legacy["history"][0]["at"][:7]

                # 仅在停服后的独立库中构造缺失字段，重启时保留旧版的纯文字工单。
                del task["history"]
                raw = json.dumps(task)
                storage = self.demo if demo else self.business
                with database.session(storage, "demo" if demo else "business", write=True) as db:
                    db.execute("UPDATE tasks SET data=? WHERE id=?", (raw, task["id"]))

                with self.service(demo=demo):
                    for suffix in ("", "?month=" + month):
                        error = self.request("reviewer", self.plans + suffix, status=409)
                        self.assertIn("流转资料不完整", error["error"])
                    self.assertEqual(self.request("manager", other), other_before)
                    self.request("operator", other, status=403)
                    if not demo:
                        self.request("manager", self.plans, status=403)
                    path = self.plans + "/S1-P2"
                    plan = self.request("operator", path)
                    filtered = self.plans + "?" + urlencode(dict(q=plan["name"], month=month))
                    row, = self.request("reviewer", filtered)["items"]
                    self.assertEqual((row["taskCount"], row["executedCount"]), (1, 1))
                    edit = config(bindings=plan["bindings"])
                    self.request("reviewer", path, edit, 403, method="PUT")
                    saved = self.request("operator", path, edit, method="PUT")
                    self.request("operator", path, edit, 409, method="PUT")
                    self.request("operator", self.tasks, dict(planId=plan["id"], planVersion=1), 409)
                    issued = self.request("operator", self.tasks,
                                          dict(planId=plan["id"], planVersion=saved["version"]))
                    self.assertEqual((issued["planId"], issued["planVersion"]), (plan["id"], 2))
                    self.assertTrue(issued["inspectionItems"])
                    self.assertEqual(self.request("reviewer", path + "/impact")["taskCount"], 2)
                    self.assertEqual(len(self.request("reviewer", path + "/history")), 2)
                with database.session(storage, "demo" if demo else "business", write=True) as db:
                    stored = db.execute("SELECT data FROM tasks WHERE id=?", (task["id"],)).fetchone()
                    self.assertEqual(stored[0], raw)

    def test_create_enable_dispatch_disable_and_restart(self):
        for demo in (True, False):
            with self.subTest(demo=demo):
                with self.service(demo=demo):
                    other = self.plans.replace("/S1/", "/S2/")
                    before = self.request("manager", other)
                    for role in ("manager", "reviewer"):
                        self.request(role, self.plans, new_plan(), 403)
                    self.request("operator", other, new_plan(), 403)
                    self.request("operator", self.plans, new_plan(bindings=[]), 400)
                    self.request("operator", self.plans, new_plan(bindings=[dict(id="S2-STD1", version=1)]), 404)
                    created = self.create_once()
                    key = created["id"]
                    path = self.plans + "/" + key
                    self.request("manager", other + "/" + key, status=404)
                    self.assertEqual(self.request("manager", other), before)
                    self.assertIn(dict(id=key, name=created["name"]), self.request("operator", "/stations/S1/plans"))
                    self.assertEqual(self.request("operator", self.tasks), [])
                    self.request("operator", self.tasks, dict(planId=key), 409)
                    self.request("operator", self.tasks, dict(planId=key, planVersion=1), 409)

                    edit = config(bindings=created["bindings"], workPlan=created["workPlan"], reason="虚构启用")
                    enabled = self.request("operator", path, edit, method="PUT")
                    self.assertEqual((enabled["version"], enabled["enabled"]), (2, True))
                    self.request("operator", path, edit, 409, method="PUT")
                    self.assertEqual(self.request("operator", self.tasks), [])
                    self.request("operator", self.tasks, dict(planId=key, planVersion=1), 409)
                    legacy = self.request("operator", self.tasks, dict(planId=key))
                    self.assertNotIn("planVersion", legacy)
                    task = self.request("operator", self.tasks, dict(planId=key, planVersion=2))
                    self.assertEqual((task["title"], task["workPlan"], task["cycle"]),
                                     (created["name"], created["workPlan"], created["cycle"]))
                    self.assertEqual([i["standardId"] for i in task["inspectionItems"]],
                                     ["S1-STD2"] * 2 + ["S1-STD1"] * 3)
                    stop = dict(edit, version=2, enabled=False, reason="虚构停用")
                    self.request("operator", path, stop, method="PUT")
                    self.request("operator", self.tasks, dict(planId=key), 409)
                    self.request("operator", self.tasks, dict(planId=key, planVersion=3), 409)
                    impact = self.request("reviewer", path + "/impact?version=2")
                    self.assertEqual((impact["taskCount"], impact["versionTaskCount"], impact["unversionedTaskCount"]),
                                     (2, 1, 1))
                    self.assertEqual([r["taskCount"] for r in impact["referenceCounts"]], [1, 1])
                    history = self.request("reviewer", path + "/history")
                    self.assertEqual([(v["version"], v["enabled"]) for v in history], [(3, False), (2, True), (1, False)])

                with self.service(demo=demo):
                    self.assertEqual(self.request("reviewer", path + "/history"), history)
                    self.assertEqual(self.request("reviewer", path + "/impact?version=2"), impact)
                    self.assertEqual(self.request("operator", self.tasks), [task, legacy])
                    self.request("operator", self.plans, new_plan(), 409)
                    self.assertEqual(self.request("manager", other), before)


if __name__ == "__main__":
    unittest.main()
