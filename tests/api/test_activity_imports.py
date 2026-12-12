"""用虚构样例逐条核对安全台账、批量导入和巡检复核的站内操作记录。"""
import csv
import io
import json
import unittest

if __package__:
    from . import test_activity_link
    from .test_inspection_photos import photo
else:
    import test_activity_link
    from test_inspection_photos import photo


def sheet(rows):
    out = io.StringIO(newline="")
    csv.writer(out).writerows(rows)
    return out.getvalue()


class ActivityImportsTest(unittest.TestCase):
    def setUp(self):
        # 沿用独立服务、两种身份模式、限站管理者和逐笔元数据断言。
        self.api = test_activity_link.ActivityLinkTest()
        self.addCleanup(self.api.doCleanups)
        self.api.setUp()

    def changes(self, resource, label, rows, role="operator"):
        self.assertEqual(len({row["id"] for row in rows}), len(rows))
        self.api.changed(resource, *((label, row["id"], row["version"], role) for row in rows))

    def save(self, path, body, resource, label, role="operator", method="POST"):
        row = self.api.send(path, body, role=role, method=method)
        self.assertEqual(row["version"], body.get("version", 0) + 1)
        self.changes(resource, label, [row], role)
        if "version" in body:
            self.api.send(path, body, 409, role=role, method=method)
            self.api.unchanged()
        return row

    def test_linked_inspection_and_rectification(self):
        checks, hazards = "safety/inspections", "safety/hazards"
        for demo in (True, False):
            with self.subTest(demo=demo), self.api.station(demo):
                plan = dict(project="虚构检查部", unit="虚构检查组", content="虚构资料核对", plannedDate="2025-01-01")
                check = self.save(checks, plan, "safety", "新建安全检查计划")
                path = checks + "/" + check["id"]
                revised = self.save(path, dict(inspector="虚构组甲", reason="虚构调整", version=1),
                                    "safety", "修订安全检查计划", method="PUT")
                execute = dict(action="execute", checkedDate="2025-01-02", note="虚构检查结果",
                               version=revised["version"])
                checked = self.save(path + "/actions", execute, "safety", "执行安全检查")
                report = dict(inspectionId=check["id"], owner="虚构组甲", location="虚构资料区",
                              description="虚构清册缺页", dueDate="2025-01-08")
                hazard = self.save(hazards, report, "hazard", "登记隐患")
                close = dict(action="archive", version=checked["version"], note="虚构检查归档意见")
                self.api.send(path + "/actions", close, 409, role="reviewer")
                self.api.unchanged()
                hazard_path = hazards + "/" + hazard["id"]
                hazard = self.save(hazard_path, dict(owner="虚构组乙", reason="虚构改派", version=1),
                                   "hazard", "调整整改安排", method="PUT")
                for role, action, label in (("operator", "submit", "提交整改结果"),
                                            ("reviewer", "return", "退回整改结果"),
                                            ("operator", "submit", "提交整改结果"),
                                            ("reviewer", "archive", "隐患销号")):
                    body = dict(action=action, version=hazard["version"], note="虚构整改说明")
                    hazard = self.save(hazard_path + "/actions", body, "hazard", label, role)
                archived = self.save(path + "/actions", close, "safety", "安全检查归档", "reviewer")
                self.assertEqual(self.api.send(path), archived)
                self.assertEqual(self.api.send(hazard_path), hazard)
                self.api.check_pages(2, resource="safety")
                self.api.check_pages(2, resource="hazard")

    def equipment_batch(self, path, resource, label):
        api = self.api
        text = api.send(path + "/template")
        preview = api.send(path + "/preview", dict(csv=text))
        self.assertEqual((preview["valid"], preview["invalid"]), (2, 0))
        self.assertEqual(api.send(path + "/preview", dict(csv=text)), preview)
        body = dict(csv=text, version=preview["version"])
        confirm = path + "/confirm"
        api.send(confirm, body, 403, role="reviewer")
        api.send(confirm, dict(body, csv=text + "\n"), 409)
        api.unchanged()
        batch = api.send(confirm, body)
        self.assertEqual((batch["imported"], len(batch["rows"])), (2, 2))
        details = []
        for row in batch["rows"]:
            item = api.send(f"equipment/{resource}s/" + row[resource + "Id"])
            self.assertEqual((item["id"], item["version"]), (row[resource + "Id"], 1))
            details.append(item)
        self.changes(resource, label, details)
        # 旧式导入确认仅接收版本，重复确认被拒绝，没有新的批次或操作记录。
        api.send(confirm, body, 409)
        self.assertEqual(api.send(path + "/" + batch["id"]), batch)
        self.assertEqual(len(api.send(path)["items"]), 1)
        api.unchanged()
        return details

    def test_event_and_tool_imports_and_updates(self):
        for demo in (True, False):
            with self.subTest(demo=demo), self.api.station(demo):
                events = self.equipment_batch("equipment/event-imports", "event", "导入不安全事件")
                tools = self.equipment_batch("equipment/imports", "tool", "导入安全工器具")
                manual = dict(name="虚构台账样品", code="DEMO-ENTRY", cycleMonths=3,
                              status="stored", project="虚构示例部", remarks="虚构单笔登记")
                self.save("equipment/tools", manual, "tool", "新增安全工器具")
                self.api.send("equipment/tools", manual, 400)
                self.api.unchanged()
                tool_path = "equipment/tools/" + tools[0]["id"]
                update = dict(version=1, status="testing", remarks="虚构台账补充")
                edited = self.save(tool_path, update, "tool", "修订安全工器具", method="PUT")
                self.assertEqual(self.api.send(tool_path), edited)
                report = dict(project="虚构示例部", type="other", occurredAt="2025-01-02T09:00",
                              description="虚构手工登记内容")
                self.save("equipment/events", report, "event", "登记不安全事件")
                event = events[0]
                path = "equipment/events/" + event["id"]
                for action, label in (("analyze", "分析事件"), ("investigate", "调查事件"),
                                      ("plan", "制定事件处理计划"), ("submit", "提交事件处理结果"),
                                      ("return", "退回事件处理结果"), ("submit", "提交事件处理结果"),
                                      ("evaluate", "评价事件处理结果"), ("close", "关闭事件")):
                    role = "reviewer" if action in ("return", "evaluate", "close") else "operator"
                    body = dict(version=event["version"], action=action, note="虚构事件核对意见")
                    event = self.save(path + "/actions", body, "event", label, role)
                self.assertEqual(self.api.send(path)["status"], "closed")
                self.api.check_pages(3, resource="event")
                self.api.check_pages(2, resource="tool")
                self.api.check_pages(4)

    def import_rows(self, path, resource, label, key="tasks"):
        api = self.api
        header, *data = csv.reader(io.StringIO(api.send(path), newline=""))
        if resource == "task":
            # 即使样表仅有一个启用方案，也能验证两张不同日期的单日任务。
            data = [data[0][:3] + [day, day] for day in ("2026-11-29", "2026-11-30")]
        self.assertGreaterEqual(len(data), 2)
        text = sheet([header, *data])
        foreign = sheet([header, data[0], ["S2", *data[1][1:]]])
        invalid = api.send(path, dict(csv=foreign, preview=True))
        self.assertTrue(invalid["rows"][1]["errors"])
        self.assertIsNone(invalid["previewId"])
        preview = dict(csv=text, preview=True)
        valid = api.send(path, preview)
        self.assertEqual((valid["valid"], valid["invalid"]), (len(data), 0))
        self.assertNotIn(key, valid)
        self.assertEqual(api.send(path, preview), valid)
        # 同一批数据换行序后仍可预检，但不能用另一份有效文件占用原请求号。
        reordered = sheet([header, *reversed(data)])
        alternative = api.send(path, dict(csv=reordered, preview=True))
        self.assertEqual(alternative["invalid"], 0)
        self.assertNotEqual(valid["previewId"], alternative["previewId"])
        confirm = dict(csv=text, preview=False, previewId=valid["previewId"],
                       requestId="demo-import-" + resource)
        api.send(path, confirm, 403, role="reviewer")
        api.send(path, dict(confirm, csv=foreign), 409)
        api.unchanged()
        result = api.send(path, confirm)
        rows = result[key]
        self.assertEqual(len(rows), len(data))
        self.assertTrue(all(row["version"] == 1 and row["stationId"] == "S1" for row in rows))
        self.changes(resource, label, rows)
        self.assertEqual(api.send(path, confirm), result)
        api.send(path, dict(confirm, csv=reordered, previewId=alternative["previewId"]), 409)
        for role in ("operator", "reviewer"):
            api.send("activity?resource=" + resource, role=role, status=403)
        api.unchanged()
        return rows, confirm

    def test_standalone_hazard_import(self):
        path = "safety/hazards/import"
        for demo in (True, False):
            with self.subTest(demo=demo), self.api.station(demo):
                hazards, confirm = self.import_rows(path, "hazard", "导入隐患", "hazards")
                for row in hazards:
                    self.assertIsNone(row["inspectionId"])
                    self.assertEqual(self.api.send("safety/hazards/" + row["id"]), row)
                self.assertEqual(self.api.page(resource="safety"), test_activity_link.EMPTY)
                self.api.send(path, dict(confirm, requestId="demo-other-batch"), 409)
                self.api.check_pages(1, resource="hazard")

    def test_production_csv_dispatch(self):
        for demo in (True, False):
            with self.subTest(demo=demo), self.api.station(demo):
                tasks, _ = self.import_rows("production/dispatch/import", "production", "下达生产任务")
                for task in tasks:
                    self.assertEqual(self.api.send("production/tasks/" + task["id"]), task)
                self.assertEqual(self.api.page(resource="request"), test_activity_link.EMPTY)
                self.api.check_pages(1, resource="production")

    def submit(self, task):
        answers = [dict(itemId=item["id"], value=item["example"]) for item in task["inspectionItems"]]
        body = dict(action="submit", version=task["version"], answers=answers,
                    note="虚构巡检填报", photos=[photo()])
        updated = self.api.send("tasks/" + task["id"] + "/actions", body)
        self.assertTrue(updated["photos"])
        self.changes("task", "提交巡检结果", [updated])
        return updated

    def review(self, tasks, action, label):
        # 逆序复核。第二单版本过期，第一单和它的操作记录都不应改变。
        items = [dict(id=row["id"], version=row["version"]) for row in reversed(tasks)]
        body = dict(action=action, note="虚构批量复核说明", items=items)
        stale = [items[0], dict(items[1], version=items[1]["version"] - 1)]
        api = self.api
        api.send("tasks/review", body, 403)
        api.send("tasks/review", dict(body, items=stale), 409, role="reviewer")
        self.assertCountEqual(api.send("tasks"), tasks)
        api.unchanged()
        reviewed = api.send("tasks/review", body, role="reviewer")["tasks"]
        self.assertEqual([row["id"] for row in reviewed], [item["id"] for item in items])
        for old, new in zip(reversed(tasks), reviewed):
            self.assertEqual(new["version"], old["version"] + 1)
            self.assertEqual(new["answers"], old["answers"])
            self.assertEqual(new["photos"], old["photos"])
            self.assertEqual(new["history"][:-1], old["history"])
        self.changes("task", label, reviewed, "reviewer")
        api.send("tasks/review", body, 409, role="reviewer")
        api.unchanged()
        return reviewed

    def test_inspection_import_and_batch_review(self):
        for demo in (True, False):
            with self.subTest(demo=demo), self.api.station(demo):
                tasks, confirm = self.import_rows("tasks/import", "task", "巡检派单")
                submitted = [self.submit(task) for task in tasks]
                returned = self.review(submitted, "return", "退回巡检结果")
                resubmitted = [self.submit(task) for task in returned]
                archived = self.review(resubmitted, "archive", "巡检归档")
                self.assertEqual(self.api.send("tasks/import", confirm)["tasks"], tasks)
                self.assertCountEqual(self.api.send("tasks"), archived)
                self.api.check_pages(3, resource="task")
                public = json.dumps(self.api.page(), ensure_ascii=False)
                for value in (photo()["name"], photo()["dataUrl"].split(",")[1], confirm["requestId"],
                              "虚构批量复核说明", "虚构巡检填报"):
                    self.assertNotIn(value, public)


if __name__ == "__main__":
    unittest.main(verbosity=2)
