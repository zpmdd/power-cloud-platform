"""仅在独立测试库验证虚构生产方案、下达重试与批量审核。"""
import json
import unittest
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

import database
import testkit
from domain import Problem, _snapshot_digest
from modules import production


def example():
    return dict(name="资料统计计划（虚构）", title="汇总资料", category="资料整理",
                cycle="逐月", months=[12, 11],
                items=[dict(id="count", type="integer", label="份数", min=0, max=30),
                       dict(id="kind", type="choice", label="类别", options=["电子", "纸质"])])


def order(plan="S1-PP1", end="2026-11-26"):
    return dict(planId=plan, startDate="2026-11-25", endDate=end)


def selection(tasks):
    return [dict(id=t["id"], version=t["version"]) for t in tasks]


class WorkflowTest(unittest.TestCase):
    def setUp(self):
        self.db = testkit.module_db(self)
        production.initialize(self.db)
        self.db.begin_write()

    def call(self, path="", body=None, role="operator", *, sid="S1", method=None):
        verb = method or ("GET" if body is None else "POST")
        tail = path.split("/") if path else []
        return production.handle(self.db, verb, sid, tail, {}, role, body or {})

    def reject(self, status, *args, **kwargs):
        with self.assertRaises(Problem) as caught:
            self.call(*args, **kwargs)
        self.assertEqual(caught.exception.status, status)
        self.assertTrue(str(caught.exception).strip())
        return str(caught.exception)

    def submit(self, task, **fields):
        return self.call(f"tasks/{task['id']}/actions",
                         dict(action="submit", version=task["version"], note="虚构填报", **fields))

    def test_optional_description_legacy_edit_clear_and_history(self):
        self.assertEqual(self.call()["plans"][0]["description"], "")
        self.assertEqual(self.call("plans/S1-PP1/history")[0]["plan"]["description"], "")
        desc = "虚构交接班说明"
        plan = self.call("plans", dict(example(), description=f"  {desc}  "))
        path = "plans/" + plan["id"]
        self.assertEqual(plan["description"], desc)
        self.assertEqual(self.call(path)["description"], desc)
        old_client = dict(example(), title="旧客户端修改标题", version=1, reason="虚构修订")
        second = self.call(path, old_client, method="PUT")
        self.assertEqual(second["description"], desc)
        self.reject(409, path, dict(old_client, description=""), method="PUT")
        self.reject(403, path, dict(old_client, version=2), "reviewer", method="PUT")
        self.reject(404, path, role="manager", sid="S2")
        third = self.call(path, dict(old_client, version=2, description=""), method="PUT")
        self.assertEqual(third["description"], "")
        production.initialize(self.db)
        self.assertEqual([e["plan"] for e in self.call(path + "/history")], [plan, second, third])
        self.assertEqual(self.call(path).get("description", ""), "")

    def test_description_limits_reject_nontext_without_new_revision(self):
        for value in (None, True, 1, {}, [], "字" * 301):
            self.reject(400, "plans", dict(example(), description=value))
            fields = dict(example(), description=value, version=1, reason="虚构修订")
            self.reject(400, "plans/S1-PP1", fields, method="PUT")
        self.assertEqual(len(self.call("plans/S1-PP1/history")), 1)
        self.assertEqual(len(self.call("plans")), 2)
        self.assertEqual(self.call("plans", dict(example(), description="字" * 300))["description"], "字" * 300)

    def test_plan_text_limits_and_frozen_revisions(self):
        title = "题" * 1000
        first = dict(example(), name="　" + "名" * 224 + " " * 775, category="类" * 224,
                     cycle="期" * 224, title=title)
        plan = self.call("plans", first)
        path = "plans/" + plan["id"]
        original = self.call("tasks", dict(order(plan["id"]), planVersion=1))
        second = dict(first, name="𠀀" * 224, category="类 " + "𠀀" * 222, cycle="期" + "𠀀" * 223,
                      version=1, reason="虚构修订")
        revised = self.call(path, second, method="PUT")
        latest = self.call("tasks", dict(order(plan["id"]), planVersion=2))
        self.assertEqual([row["plan"] for row in self.call(path + "/history")], [plan, revised])
        for version, fields, task in ((1, first, original), (2, second, latest)):
            frozen = self.call("tasks/" + task["id"])
            self.assertEqual((frozen["planVersion"], frozen["planName"], frozen["category"],
                              frozen["cycle"], frozen["title"]),
                             (version, fields["name"].strip(), fields["category"], fields["cycle"], title))

    def test_plan_text_overflow_rejects_create_and_edit_without_writes(self):
        before = testkit.contents(self.db)
        for key, label in (("name", "方案名称"), ("category", "任务类别"), ("cycle", "执行周期")):
            for value, limit in (("汉" * 225, 224), (" " + "𠀀" * 225 + "　", 224),
                                 (" " * 777 + "汉" * 224, 1000)):
                with self.subTest(field=key, size=len(value)):
                    fields = dict(example(), **{key: value})
                    edit = dict(fields, version=1, reason="虚构修订")
                    for message in (self.reject(400, "plans", fields),
                                    self.reject(400, "plans/S1-PP1", edit, method="PUT")):
                        self.assertIn(label, message)
                        self.assertIn(str(limit), message)
        self.assertEqual(testkit.contents(self.db), before)

    def test_description_frozen_on_single_and_batch_orders(self):
        plan = self.call("plans", dict(example(), description="按原版汇总（虚构）"))
        fields = dict(order(plan["id"]), planVersion=1)
        self.reject(400, "tasks", dict(fields, description="额外字段"))
        direct = self.call("tasks", fields)
        batch = dict(items=[fields], requestId="demo-description", preview=False)
        preview = self.call("dispatch", dict(batch, preview=True))["tasks"][0]
        task = self.call("dispatch", batch)["tasks"][0]
        self.call("plans/" + plan["id"], dict(example(), version=1, reason="修改说明",
                                               description="按新版汇总（虚构）"), method="PUT")
        self.assertEqual(preview["description"], plan["description"])
        self.assertEqual(self.call("dispatch", batch)["tasks"], [task])
        self.reject(409, "dispatch", dict(batch, requestId="changed-description"))
        for original in (direct, task):
            self.assertEqual(original["description"], plan["description"])
            self.assertEqual(original["history"][0]["description"], plan["description"])
            self.assertEqual(self.call("tasks/" + original["id"]), original)
        self.assertEqual(self.call("tasks"), [task, direct])

    def test_plan_revision_and_task_snapshots(self):
        old_keys = {"stationId", "id", "name", "title", "category", "cycle", "months", "items"}
        self.assertEqual(self.call("plans")[0].keys(), old_keys)
        self.assertEqual(self.call()["plans"][0]["version"], 1)
        p = self.call("plans", example())
        path = "plans/" + p["id"]
        self.assertEqual((p["version"], p["months"]), (1, [11, 12]))
        self.assertEqual(self.call(path), {k: p[k] for k in old_keys})
        task = self.call("tasks", order(p["id"]))
        update = dict(example(), name="资料汇总计划（虚构）", version=1, reason="  简化填报  ",
                      items=[dict(id="memo", label="备注", type="text")])
        revised = self.call(path, update, method="PUT")
        self.assertEqual(revised["version"], 2)
        self.reject(409, path, update, method="PUT")
        self.reject(409, "tasks", dict(order(p["id"]), planVersion=1))
        production.initialize(self.db)
        self.assertIn(revised, self.call()["plans"])
        history = self.call(path + "/history", role="manager")
        self.assertEqual([entry["plan"] for entry in history], [p, revised])
        self.assertEqual(history[1]["reason"], "简化填报")
        self.assertEqual(history[1]["role"], "operator")
        self.assertTrue(history[1]["at"].endswith("+08:00"))
        self.assertEqual(self.call("tasks/" + task["id"]), task)
        original = self.submit(task, itemResults=dict(count=0, kind="电子"))
        newer = self.submit(self.call("tasks", dict(order(p["id"]), planVersion=2)))
        self.assertEqual((original["planVersion"], original["items"]), (1, p["items"]))
        self.assertEqual((newer["planVersion"], newer["itemResults"]), (2, {"memo": "虚构填报"}))

    def test_template_validation_and_rejected_edits(self):
        f = example()["items"][0]
        bad_sets = [[], [None], [f, f], [dict(f, id="")], [dict(f, label=" ")],
                    [dict(f, min=True)], [dict(f, max=-1)], [dict(f, max=2**53)],
                    [dict(f, type="text")], [dict(f, type="other")]]
        for options in ([], ["A", " A "], ["A", " "], "A", [3]):
            bad_sets.append([dict(id="c", label="类别", type="choice", options=options)])
        changes = [dict(items=items) for items in bad_sets]
        changes += [dict(months=m) for m in ([], [1, 1], [1.5], [True], [0], [13], [[]], 3)]
        changes += [dict(name=" "), dict(cycle=None), dict(title=[]), dict(category=False),
                    dict(stationId="S2"), dict(version=1)]
        for change in changes:
            with self.subTest(change=change):
                self.reject(400, "plans", dict(example(), **change))
        p = self.call("plans", example())
        self.reject(409, "plans", dict(example(), name="  " + p["name"]))
        for change in [dict(reason=" "), dict(version=True), dict(version=1.0)]:
            update = dict(example(), version=1, reason="虚构修订")
            self.reject(400, "plans/" + p["id"], {**update, **change}, method="PUT")
        self.reject(409, "plans/S1-PP1", dict(example(), version=1, reason="重名"), method="PUT")
        self.assertEqual(len(self.call("plans")), 3)
        self.assertEqual(len(self.call("plans/" + p["id"] + "/history")), 1)

    def test_single_retry_returns_original_even_after_change(self):
        req = dict(order(), requestId="single", planVersion=1)
        first = self.call("tasks", req)
        sent = self.submit(first)
        self.call("plans/S1-PP1", dict(example(), version=1, reason="调整模板"), method="PUT")
        self.assertEqual(self.call("tasks", dict(reversed(list(req.items())))), first)
        self.assertEqual(self.call("tasks"), [sent])
        self.reject(409, "tasks", dict(req, endDate="2026-11-27"))
        self.reject(409, "dispatch", dict(items=[order()], preview=False, requestId="single"))
        self.reject(403, "tasks", req, "manager")
        self.reject(403, "tasks", req, "reviewer")
        for key in ("", "   ", "x" * 129, True, None, []):
            self.reject(400, "tasks", dict(order(), requestId=key))
        second = self.call("tasks", dict(order(), requestId="another"))
        self.assertNotEqual(first["id"], second["id"])
        self.assertNotEqual(self.call("tasks", order())["id"], self.call("tasks", order())["id"])

    def test_preview_no_writes_and_confirm_retry(self):
        rows = [dict(order(), planVersion=1), order("S1-PP2")]
        req = dict(preview=True, items=rows, requestId="batch")
        changes = self.db.total_changes
        draft = self.call("dispatch", req)["tasks"]
        self.assertEqual(self.db.total_changes, changes)
        self.assertEqual(self.call("tasks"), [])
        self.assertEqual([t["id"] for t in draft], ["preview-1", "preview-2"])
        self.assertTrue(all(t["version"] == 0 and not t["history"] for t in draft))
        req["preview"] = False
        initial = self.call("dispatch", req)
        tasks = initial["tasks"]
        self.assertEqual([t["planId"] for t in tasks], ["S1-PP1", "S1-PP2"])
        for before, after in zip(draft, tasks):
            self.assertNotIn("taskRevision", before)
            issued = dict(before, id=after["id"], version=1, history=after["history"])
            self.assertEqual(dict(issued, taskRevision=_snapshot_digest(issued)), after)
            self.assertEqual(after["history"][0]["action"], "assign")
        self.submit(tasks[0])
        production.initialize(self.db)
        self.assertEqual(self.call("dispatch", req), initial)
        self.reject(409, "dispatch", dict(req, items=rows[::-1]))
        self.assertEqual(len(self.call("tasks")), 2)

    def test_bad_batch_never_issues_partial_tasks_or_reserves_request(self):
        for error, row in [(400, order()), (400, None), (400, {"planId": "S1-PP2"}),
                           (400, order("S1-PP2", "2026-11-01")), (404, order("S2-PP1")),
                           (400, dict(order("S1-PP2"), planVersion=True))]:
            self.reject(error, "dispatch", dict(items=[order(), row], preview=False, requestId="test"))
        for payload in [dict(items=[]), dict(items=[order()]), dict(items=[], preview=False),
                        dict(items=[order()], preview=1), dict(items=[order()], preview="false")]:
            self.reject(400, "dispatch", payload)
        req = dict(items=[order(), dict(order("S1-PP2"), planVersion=1)], preview=True, requestId="test")
        self.call("dispatch", req)
        self.call("plans/S1-PP2", dict(example(), version=1, reason="调整方案"), method="PUT")
        req["preview"] = False
        self.reject(409, "dispatch", req)
        self.assertEqual(self.call("tasks"), [])
        req["items"][1]["planVersion"] = 2
        self.assertEqual(len(self.call("dispatch", req)["tasks"]), 2)

    def test_reschedule_only_before_first_execution(self):
        task = self.call("tasks", order("S1-PP2"))
        path = "tasks/" + task["id"]
        dates = dict(startDate="2026-12-27", endDate="2027-01-03")
        change = dict(dates, version=1, reason="  虚构场次延期  ")
        for bad in [dict(version=True), dict(reason=" "), dict(endDate="2026-12-20"),
                    dict(startDate=task["startDate"], endDate=task["endDate"]), dict(title="改名")]:
            self.reject(400, path, {**change, **bad}, method="PUT")
        revised = self.call(path, change, method="PUT")
        self.assertEqual((revised["version"], revised["status"]), (2, "assigned"))
        self.assertEqual(revised["history"][:-1], task["history"])
        event = revised["history"][-1]
        self.assertEqual((event["action"], event["note"]), ("reschedule", "虚构场次延期"))
        self.assertEqual(event["before"], dict(startDate=task["startDate"], endDate=task["endDate"]))
        self.assertEqual(event["after"], dates)
        self.reject(409, path, change, method="PUT")
        results = dict(attendees=3, record="已整理")
        sent = self.submit(revised, itemResults=results)
        for action in ("return", "archive"):
            self.reject(409, path, dict(change, version=sent["version"]), method="PUT")
            reviewed = self.call(path + "/actions", dict(action=action, note="意见", version=sent["version"]),
                                 "reviewer")
            self.reject(409, path, dict(change, version=reviewed["version"]), method="PUT")
            self.assertEqual(self.call(path), reviewed)
            if action == "return":
                sent = self.submit(reviewed, itemResults=results)
        self.assertEqual(reviewed["history"][1], event)

    def test_review_rolls_back_every_row_then_returns_and_archives(self):
        one, two = [self.submit(self.call("tasks", order())) for _ in range(2)]
        other = self.call("tasks", order())
        previous = self.call("tasks")
        entries = selection([one, two])
        decision = dict(action="return", note="虚构补报", items=entries)
        for status, last in [(400, None), (400, dict(id=two["id"])), (400, entries[0]),
                             (400, dict(entries[1], version=True)), (409, dict(entries[1], version=1)),
                             (409, selection([other])[0]), (404, dict(id="missing", version=2))]:
            with self.subTest(last=last):
                self.reject(status, "review", dict(decision, items=[entries[0], last]), "reviewer")
                self.assertEqual(self.call("tasks"), previous)
        for bad in [dict(note=" "), dict(items=[]), dict(action="submit"), dict(action=[]), dict(result="替换")]:
            self.reject(400, "review", {**decision, **bad}, "reviewer")
        back = self.call("review", decision, "reviewer")["tasks"]
        for original, task in zip((one, two), back):
            self.assertEqual(task["id"], original["id"])
            self.assertEqual((task["status"], task["version"]), ("returned", 3))
            self.assertEqual(task["history"][:-1], original["history"])
            self.assertEqual(task["itemResults"], original["itemResults"])
            self.assertEqual(task["history"][-1]["note"], "虚构补报")
        revised = [self.submit(t) for t in back]
        archive = dict(action="archive", items=selection(revised))
        done = self.call("review", archive, "reviewer")["tasks"]
        self.assertEqual([(t["status"], t["version"]) for t in done], [("archived", 5)] * 2)
        self.reject(409, "review", dict(archive, items=selection(done)), "reviewer")
        self.assertEqual(self.call("tasks"), [other, done[1], done[0]])

    def test_roles_and_cross_station_references(self):
        req = dict(preview=True, items=[order()])
        for role in ("manager", "reviewer"):
            self.reject(403, "plans", example(), role)
            self.reject(403, "plans/S1-PP1", dict(example(), version=1, reason="修改"), role, method="PUT")
            self.reject(403, "dispatch", req, role)
            self.reject(403, "dispatch", dict(req, preview=False), role)
            self.reject(403, "tasks/unknown", {}, role, method="PUT")
        for role in ("operator", "manager"):
            self.reject(403, "review", dict(action="archive", items=[]), role)
        self.reject(403, "plans", example(), sid="S2")
        self.reject(403, "dispatch", req, sid="S2")
        self.reject(404, "plans/S1-PP1/history", role="manager", sid="S2")
        self.reject(404, "plans/S2-PP1", dict(example(), version=1, reason="修改"), method="PUT")
        self.reject(404, "dispatch", dict(req, items=[order("S2-PP1")]))
        self.assertEqual(self.call("tasks"), [])

    def test_recover_legacy_rows_without_inventing_versions(self):
        # 模拟旧库已有、尚无版本表记录的模板和已归档工单。
        self.db.execute("""
            INSERT INTO production_plans SELECT stationId,'old','虚构存量',title,category,cycle,months,items
            FROM production_plans WHERE stationId='S1' AND id='S1-PP1'""")
        events = [dict(action=action, role=role, note=note, at="2026-11-10T08:00:00+08:00")
                  for action, role, note in [("assign", "operator", "虚构存量"), ("submit", "operator", "完成"),
                                             ("archive", "reviewer", "同意")]]
        events[1]["itemResults"] = dict(summary="完成")
        self.db.execute("""
            INSERT INTO production_tasks
            SELECT stationId,'old-task',id,name,title,category,cycle,items,'2026-11-01','2026-11-30',
                   'archived','完成',?,3,? FROM production_plans WHERE id='old'""",
            (json.dumps(events[1]["itemResults"]), json.dumps(events)))
        before = self.call("tasks/old-task")
        production.initialize(self.db)
        history = self.call("plans/old/history")
        self.assertEqual([(e["version"], e["role"], e["at"]) for e in history], [(1, None, None)])
        self.call("plans/old", dict(example(), reason="改版", version=1), method="PUT")
        production.initialize(self.db)
        self.assertEqual(self.call("tasks/old-task"), before)
        self.assertNotIn("planVersion", before)
        self.assertEqual(self.call("plans/old/history")[0], history[0])
        self.assertEqual(len(self.call("plans/old/history")), 2)

    def test_dispatch_failure_restores_outer_transaction(self):
        # 在第二行真正入库时模拟写失败。第一行与请求记录均应回滚。
        testkit.reject_write(self.db, "simulate_failure", "production_tasks", "NEW.`planId`='S1-PP2'")
        before = testkit.contents(self.db)
        req = dict(items=[order(), order("S1-PP2")], preview=False, requestId="temporary")
        with self.assertRaises(database.IntegrityError):
            self.call("dispatch", req)
        self.assertEqual(self.call("tasks"), [])
        self.assertTrue(self.db.in_transaction)
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM production_dispatch_requests").fetchone()[0], 0)
        self.call("tasks", order())
        self.assertEqual(len(self.call("tasks")), 1)
        self.db.rollback()
        self.assertEqual(testkit.contents(self.db), before)


class ConcurrentRetryTest(unittest.TestCase):
    def test_concurrent_confirmations_and_restart(self):
        config = testkit.fresh(self)
        with database.session(config, "demo", prepare=True) as db:
            production.initialize(db)
        gate = Barrier(2, timeout=5)
        body = dict(items=[order(), order("S1-PP2")], preview=False, requestId="same-batch")
        def send():
            gate.wait()
            with database.session(config, "demo", write=True) as conn:
                return production.handle(conn, "POST", "S1", ["dispatch"], {}, "operator", body)
        with ThreadPoolExecutor(2) as pool:
            futures = [pool.submit(send) for _ in range(2)]
            first, retry = [job.result() for job in futures]
        self.assertEqual(first, retry)
        with database.session(config, "demo", prepare=True) as db:
            production.initialize(db)
            replay = production.handle(db, "POST", "S1", ["dispatch"], {}, "operator", body)
            self.assertEqual(first, replay)
            self.assertEqual(db.execute("SELECT COUNT(*) FROM production_tasks").fetchone()[0], 2)
            self.assertEqual(db.execute("SELECT COUNT(*) FROM production_dispatch_requests").fetchone()[0], 1)
