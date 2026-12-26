"""虚构生产工单。冻结项目、各轮答案和当前结果独立于模板、流转与附图。"""
import json
import unittest
from copy import deepcopy

import database
import testkit
from identity import test_business
from modules import production
from modules.evidence.test_evidence import png, upload
from modules.production import test_approvals, test_photos, test_task_history


def path(task):
    return "tasks/" + task["id"]


class TaskItemsTest(unittest.TestCase):
    setUp = test_task_history.TaskHistoryTest.setUp
    call = test_task_history.TaskHistoryTest.call
    reject = test_task_history.TaskHistoryTest.reject
    replace_history = test_task_history.TaskHistoryTest.replace_history

    def test_frozen_definition_and_unsubmitted_state(self):
        task = self.call("tasks", dict(planId="S1-PP2"))
        number, choice = task["items"]
        before = deepcopy(task)
        self.assertIs(production.valid_task_items(task), True)
        self.assertEqual(task, before)
        for invalid in (None, [], {}, [None], [number, number], [dict(number, id=[])],
                        [dict(number, id="_bad")], [dict(number, id="a" * 65)], [dict(number, label=" ")],
                        [dict(number, min=-1)], [dict(number, min=1.0)], [dict(number, max=True)],
                        [dict(number, max=2**53)], [dict(number, min=8, max=7)], [dict(choice, options=[])],
                        [dict(choice, options=["有", "有"])], [dict(choice, options=["有", 1])],
                        [dict(choice, options=[" "])], [dict(choice, options=["有", " 有"])],
                        [dict(choice, type="text")], [dict(choice, type="未知")]):
            with self.subTest(items=invalid):
                self.assertIs(production.valid_task_items(dict(task, items=invalid)), False)
        for change in (dict(result="虚构填报"), dict(itemResults={"record": "已整理"}), dict(itemResults=None),
                       dict(history=None), dict(history=[]), dict(history=[None]),
                       dict(history=[dict(task["history"][0], itemResults={})])):
            self.assertIs(production.valid_task_items(dict(task, **change)), False)
        for field in ("items", "itemResults", "result", "history"):
            self.assertFalse(production.valid_task_items({k: v for k, v in task.items() if k != field}))
        self.assertIs(production.valid_task_items(None), False)

    def test_every_submission_and_current_values_are_checked_by_type(self):
        task = self.call("tasks", dict(planId="S1-PP2"))
        url = path(task) + "/actions"
        first = dict(attendees=0, record="待补齐")
        latest = dict(record="已整理", attendees=1)
        self.call(url, dict(action="submit", version=1, note="虚构初报", itemResults=first))
        self.call(url, dict(action="return", version=2, note="虚构退回"), "reviewer")
        task = self.call(url, dict(action="submit", version=3, note="虚构补报", itemResults=latest))
        self.assertTrue(production.valid_task_items(task))
        self.assertTrue(production.valid_task_items(dict(task, itemResults=dict(reversed(list(latest.items()))))))
        for values in (None, [], {}, dict(latest, other="多余"), {"attendees": 1},
                       dict(latest, record="错误选项"), dict(latest, record=[]),
                       *(dict(latest, attendees=n) for n in (-1, 10001, 1.0, True, False, "1"))):
            with self.subTest(values=values):
                self.assertFalse(production.valid_task_items(dict(task, itemResults=values)))
                for index in (1, 3):
                    damaged = deepcopy(task)
                    damaged["history"][index]["itemResults"] = values
                    self.assertTrue(production.valid_task_history(damaged))
                    self.assertFalse(production.valid_task_items(damaged))
        for field, value in (("result", "虚构初报"), ("itemResults", first)):
            self.assertFalse(production.valid_task_items(dict(task, **{field: value})))
        for index in (1, 3):
            for note in (" ", None, "文" * 1001):
                damaged = deepcopy(task)
                damaged["history"][index]["note"] = note
                self.assertFalse(production.valid_task_items(damaged))
        wrong_flow = deepcopy(task)
        wrong_flow["history"][0]["role"] = "manager"
        self.assertFalse(production.valid_task_history(wrong_flow))
        self.assertTrue(production.valid_task_items(wrong_flow))
        self.assertTrue(production.valid_task_items(dict(task, photosUnavailable=True)))

    def test_legacy_text_results_are_explicit_and_not_recovered_from_notes(self):
        task = self.call("tasks", dict(planId="S1-PP1"))
        event, = task["history"]
        self.replace_history(task, [{k: event[k] for k in ("action", "role", "at", "note")}])
        url = path(task)
        first = self.call(url + "/actions", dict(action="submit", version=1, note="旧版虚构填报"))
        self.assertEqual(first["history"][1]["itemResults"], {"summary": "旧版虚构填报"})
        self.call(url + "/actions", dict(action="return", version=2, note="退回"), "reviewer")
        self.call(url + "/actions", dict(action="submit", version=3, note="虚构补报",
                                        itemResults={"summary": "补报答案不同于说明"}))
        task = self.call(url + "/actions", dict(action="return", version=4, note="再退回"), "reviewer")
        self.assertTrue(production.valid_task_items(task))
        self.assertNotIn("planVersion", task)
        for value in (None, False, " ", "字" * 1001, 1):
            bad = deepcopy(task)
            bad["history"][1]["itemResults"]["summary"] = value
            self.assertFalse(production.valid_task_items(bad))
        damaged = deepcopy(task["history"])
        del damaged[1]["itemResults"]
        self.replace_history(task, damaged)
        self.assertTrue(self.call(url)["itemsIncomplete"])
        body = dict(action="submit", version=5, note="虚构再次补报")
        self.reject(url + "/actions", body, message="执行项")
        self.reject(url + "/submissions", dict(body, photos=[upload(png())]), message="执行项")
        self.replace_history(task, task["history"])
        production.initialize(self.db)
        self.assertEqual(self.call(url), task)
        self.call(url + "/actions", body)
        done = self.call(url + "/actions", dict(action="archive", version=6), "reviewer")
        self.assertTrue(production.valid_task_items(done))
        self.assertEqual(done["history"][:5], task["history"])

    def test_unreadable_field_is_local_and_never_repaired_by_a_write(self):
        broken = self.call("tasks", dict(planId="S1-PP1"))
        healthy = self.call("tasks", dict(planId="S1-PP1"))
        url = path(broken)
        body = dict(action="submit", version=1, note="虚构填报")
        move = dict(version=1, reason="虚构调整", startDate="2027-01-01", endDate="2027-01-02")
        # 原生文本列会把合法字节串转成文字。另核对解码时遇到非文本值的保护。
        row = self.db.execute("SELECT * FROM production_tasks WHERE id=?", (broken["id"],)).fetchone()
        malformed = production._decode_task(dict(row, result=b"bad"))
        self.assertIsNone(malformed["result"])
        self.assertFalse(production.valid_task_items(malformed))
        for field, raw in (("items", "["), ("itemResults", "{"), ("itemResults", "null"),
                           ("itemResults", '{"summary":NaN}'), ("itemResults", '{"summary":1e500}'),
                           ("result", "虚构未提交结果")):
            with self.subTest(field=field, raw=raw):
                self.db.execute("SAVEPOINT damaged")
                self.db.execute(f"UPDATE production_tasks SET {field}=? WHERE id=?", (raw, broken["id"]))
                data = self.call(url)
                self.assertTrue(data["itemsIncomplete"])
                self.assertTrue(production.valid_task_history(data))
                self.assertNotIn("photosUnavailable", data)
                self.assertEqual(self.call("tasks"), [healthy, data])
                json.dumps(self.call("tasks"), allow_nan=False)
                self.reject(url, move, method="PUT", message="执行项")
                self.reject(url + "/actions", body, message="执行项")
                self.reject(url + "/actions", dict(body, version=2), message="已变更")
                self.reject(url + "/actions", body, "manager", code=403, message="权限")
                self.reject(url + "/actions", body, sid="S2", code=403, message="权限")
                self.assertEqual(self.call(path(healthy) + "/actions", body)["status"], "submitted")
                self.db.execute("ROLLBACK TO damaged")
                self.db.execute("RELEASE damaged")

    def test_invalid_frozen_approval_cannot_issue_a_task(self):
        proposal = self.call("requests", test_approvals.proposal())
        proposal["history"][0]["items"] = []
        self.db.execute("UPDATE production_approval_requests SET history=?", (json.dumps(proposal["history"]),))
        self.reject(test_approvals.actions(proposal), dict(action="approve", version=1, note="通过"),
                    "reviewer", message="执行项")
        self.assertEqual(self.call("tasks"), [])


class TaskItemsHttpTest(unittest.TestCase):
    setUp = test_business.BusinessTest.setUp
    service = test_business.BusinessTest.service
    request = test_business.BusinessTest.request
    exchange = test_photos.ProductionPhotoHttpTest.exchange
    image = test_photos.ProductionPhotoHttpTest.image
    root = "/stations/S1/production/"

    def report(self):
        route = "/stations/S1/inspections/execution"
        query = "?year=2027&startMonth=11&endMonth=11&taskType=production"
        data = self.request("reviewer", route + query)
        status, _, csv = self.exchange("reviewer", route + "/export" + query + "&snapshot=" + data["snapshot"])
        self.assertEqual(status, 200)
        self.assertTrue(csv)
        return data, csv

    def prepare(self, demo):
        with self.service(demo=demo):
            tasks = self.root + "tasks"
            self.assertEqual(self.request("reviewer", tasks), [])
            plan = dict(planId="S1-PP1", startDate="2027-11-01", endDate="2027-11-30")
            first = self.request("operator", tasks, plan)
            second = self.request("operator", tasks, dict(plan, startDate="2027-10-01"))
            change = dict(version=1, reason="虚构调期", startDate=plan["startDate"], endDate=plan["endDate"])
            status, _, raw = self.exchange("operator", self.root + path(second), change, "PUT")
            self.assertEqual(status, 200)
            second = json.loads(raw)
            result = []
            for task in (first, second):
                record = dict(action="submit", version=task["version"], note="虚构填报", photos=[upload(png())],
                              itemResults={"summary": "虚构资料"})
                result.append(self.request("operator", self.root + path(task) + "/submissions", record))
            return result, self.report()

    def state(self, config, purpose):
        with database.session(config, purpose) as db:
            return [sorted(db.execute(f"SELECT * FROM {table}"), key=repr) for table in (
                "production_tasks", "production_photos", "production_photo_refs", "activity_records")]

    def test_mixed_review_rejects_the_bad_row_but_keeps_the_station_usable(self):
        for demo in (True, False):
            (good, target), report = self.prepare(demo)
            storage = "demo" if demo else "business"
            source = getattr(self, storage)
            target_url = self.root + path(target)
            for field, value in (("items", []), ("itemResults", {"summary": "虚构矛盾结果"})):
                with self.subTest(demo=demo, field=field):
                    # 停服后每份副本只改第二单一个字段。保留调期、原提交、附图和活动。
                    copy = testkit.clone(self, source)
                    with database.session(copy, storage, write=True) as db:
                        changed = db.execute(f"UPDATE production_tasks SET {field}=? WHERE stationId=? AND id=?",
                                             (json.dumps(value), "S1", target["id"]))
                        self.assertEqual(changed.rowcount, 1)
                    before = self.state(copy, storage)
                    setattr(self, storage, copy)
                    with self.service(demo=demo):
                        damaged = self.request("reviewer", target_url)
                        self.assertEqual(damaged, dict(test_photos.raw_task(self, target), **{field: value}, itemsIncomplete=True))
                        self.assertTrue(production.valid_task_history(damaged))
                        self.assertFalse(production.valid_task_items(damaged))
                        self.assertEqual(self.request("operator", self.root + "tasks"), [damaged, good])
                        self.assertEqual(self.request("reviewer", self.root)["tasks"], [damaged, good])
                        self.assertEqual(self.request("operator", self.root + path(good)), good)
                        self.request("reviewer", target_url.replace("S1", "S2"), status=403)
                        ref, = target["history"][-1]["photos"]
                        self.image("reviewer", target_url + "/photos/" + ref["id"], png())
                        self.assertEqual(self.report(), report)
                        for action in ("archive", "return"):
                            body = dict(action=action, note="虚构复核")
                            error = self.request("reviewer", target_url + "/actions",
                                                 dict(body, version=target["version"]), 409)
                            self.assertIn("执行项", error["error"])
                            for index, tasks in ((2, [good, target]), (1, [target, good])):
                                rows = [dict(id=t["id"], version=t["version"]) for t in tasks]
                                error = self.request("reviewer", self.root + "review", dict(body, items=rows), 409)
                                self.assertIn(f"第 {index} 项", error["error"])
                                self.assertIn("执行项", error["error"])
                        self.assertEqual(self.state(copy, storage), before)
                        self.assertEqual(self.report(), report)
                        done = self.request("reviewer", self.root + path(good) + "/actions",
                                            dict(action="archive", version=good["version"]))
                        self.assertEqual(done["status"], "archived")
                        self.assertEqual(self.request("reviewer", target_url), damaged)
                        self.assertEqual(self.request("reviewer", self.root + "tasks?status=archived"), [done])
                        self.assertEqual(len(self.state(copy, storage)[-1]), len(before[-1]) + 1)
                    setattr(self, storage, source)
