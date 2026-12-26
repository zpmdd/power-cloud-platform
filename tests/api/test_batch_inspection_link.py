"""真实临时 HTTP 服务联验虚构巡检派单、逐项填报、随单图片、批审及统计。"""
import csv
import io
import json
import unittest
from collections import Counter
from contextlib import closing
from hashlib import sha256
from http.client import HTTPConnection

if __package__:
    from . import test_activity_link, test_inspection_photos
else:
    import test_activity_link
    import test_inspection_photos


HEADER = ["电站编号", "巡检方案编号", "方案版本", "计划开始日期", "计划结束日期"]
DAYS = ("2024-12-31", "2025-01-01")
PLAN = "standards/plans/S1-P1"
IMPORT = "tasks/import"
REVIEW = "tasks/review"


def worksheet(plans):
    output = io.StringIO(newline="")
    writer = csv.writer(output)
    writer.writerow(HEADER)
    for plan, day in zip(plans, DAYS):
        writer.writerow([plan["stationId"], plan["id"], plan["version"], day, day])
    return "\ufeff" + output.getvalue()


def review(action, tasks):
    return dict(action=action, note="请分别补充虚构记录" if action == "return" else "虚构记录复核通过",
                items=[dict(id=t["id"], version=t["version"]) for t in tasks])


def task_record(task):
    # 写入依据只随可办理的回执返回，不属于原始工单和只读统计。
    return {k: v for k, v in task.items() if k != "taskRevision"}


def expected_task(task):
    record = task_record(task)
    if record["status"] == "archived":
        return record
    data = json.dumps(record, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False)
    return dict(record, taskRevision=sha256(data.encode()).hexdigest())


def summary(count, status, submits, returns):
    states = dict(assigned=0, submitted=0, returned=0, archived=0)
    states[status] = count
    return dict(total=count, byStatus=states, executedCount=count if submits else 0,
                returnedTaskCount=count if returns else 0, returnCount=count * returns,
                executionRate=100 if submits else 0, archiveRate=100 if status == "archived" else 0)


class BatchInspectionLinkTest(unittest.TestCase):
    # 沿用原有独立进程和身份夹具，账号模式另有仅限一站的只读管理者。
    fixture = test_activity_link.ActivityLinkTest
    setUp = fixture.setUp
    service = fixture.service
    station = fixture.station
    request = fixture.request
    send = fixture.send
    page = fixture.page
    changed = fixture.changed
    unchanged = fixture.unchanged

    def preview(self, *plans):
        text = worksheet(plans)
        report = self.send(IMPORT, dict(preview=True, csv=text))
        self.assertNotIn("tasks", report)
        self.assertEqual((report["stationId"], report["total"], report["valid"], report["invalid"],
                          report["duplicates"]), ("S1", 2, 2, 0, 0))
        self.assertTrue(report["previewId"])
        self.assertEqual(len(report["rows"]), 2)
        for line, (row, plan, day) in enumerate(zip(report["rows"], plans, DAYS), 2):
            count = sum(len(s["items"]) for s in plan["standards"])
            self.assertGreater(count, 0)
            self.assertEqual(row, dict(line=line, stationId="S1", planId=plan["id"],
                                       planVersion=plan["version"], currentVersion=plan["version"],
                                       planName=plan["name"], startDate=day, endDate=day,
                                       itemCount=count, errors=[]))
        self.unchanged()
        return dict(csv=text, previewId=report["previewId"], preview=False, requestId="two-inspections")

    def import_pair(self):
        plan = self.send(PLAN)
        sample = list(csv.reader(io.StringIO(self.send(IMPORT))))
        self.assertEqual(sample[0], HEADER)
        self.assertIn(["S1", plan["id"], str(plan["version"])], [row[:3] for row in sample[1:]])
        foreign = dict(plan, stationId="S2", id="S2-P1")
        mixed = self.send(IMPORT, dict(preview=True, csv=worksheet([plan, foreign])))
        self.assertIsNone(mixed["previewId"])
        self.assertEqual((mixed["valid"], mixed["invalid"]), (1, 1))
        invalid = mixed["rows"][1]
        self.assertTrue(invalid["errors"])
        self.assertEqual((invalid["line"], invalid["currentVersion"], invalid["planName"]), (3, None, ""))
        confirm = self.preview(plan, plan)
        for role in ("reviewer", self.reader):
            self.send(IMPORT, confirm, 403, role=role)
        self.request("operator", "/stations/S2/" + IMPORT, confirm, 403)
        altered = confirm["csv"].replace(DAYS[1], "2025-01-02")
        self.send(IMPORT, dict(confirm, csv=altered), 409)
        self.assertEqual(self.send("tasks", role=self.reader), [])
        self.assertEqual(self.send("inspections/report", role=self.reader)["summary"]["total"], 0)
        self.unchanged()

        tasks = self.send(IMPORT, confirm)["tasks"]
        self.assertEqual(len({task["id"] for task in tasks}), 2)
        self.assertEqual([task["plannedDate"] for task in tasks], list(DAYS))
        for task in tasks:
            self.assertEqual((task["stationId"], task["planId"], task["planVersion"], task["title"]),
                             ("S1", plan["id"], plan["version"], plan["name"]))
            self.assertEqual([e["action"] for e in task["history"]], ["assign"])
            self.assertEqual(task["answers"], [])
            self.assertEqual([i["inputType"] for i in task["inspectionItems"]], ["choice", "number", "text"])
        self.assertEqual(tasks[0]["inspectionItems"], tasks[1]["inspectionItems"])
        self.changed("task", *(("巡检派单", task["id"], 1, "operator") for task in tasks))
        self.assertEqual(self.send(IMPORT, confirm), dict(tasks=tasks))
        self.send(IMPORT, dict(confirm, csv=altered), 409)
        self.unchanged()
        return confirm, tasks

    def check_stage(self, tasks, version, role):
        # 同名同方案，计划日跨年。所有报表均应按原始派发时间归集，每单只执行一次。
        status, submits, returns = {
            1: ("assigned", 0, 0), 2: ("submitted", 1, 0), 3: ("returned", 1, 1),
            4: ("submitted", 2, 1), 5: ("archived", 2, 1),
        }[version]
        self.assertCountEqual(self.send("tasks", role=role), tasks)
        expected = summary(2, status, submits, returns)
        flat = []
        for task in tasks:
            self.assertEqual((task["status"], task["version"], len(task["history"])), (status, version, version))
            history = task["history"]
            self.assertEqual(task, expected_task(task))
            detail = dict(task_record(task), assignedAt=history[0]["at"], updatedAt=history[-1]["at"],
                          submitCount=submits, returnCount=returns)
            self.assertEqual(self.send("inspections/" + task["id"] + "/history", role=role), detail)
            flat.append({k: v for k, v in detail.items() if k != "history"})
        data = self.send("inspections", role=role)
        self.assertCountEqual(data["items"], flat)
        self.assertEqual(data["summary"], expected)
        dates = [row["assignedAt"][:10] for row in flat]
        overview = self.send(f"safety/overview?from={min(dates)}&to={max(dates)}", role=role)
        self.assertCountEqual(overview["inspections"], [
            dict(id=row["id"], title=row["title"], date=row["assignedAt"][:10], status=status)
            for row in flat])
        report = self.send("inspections/report?planId=S1-P1", role=role)
        self.assertEqual(report["summary"], expected)
        self.assertEqual(report["byPlan"], [dict(expected, planId="S1-P1", planName=tasks[0]["title"])])
        months = Counter(row["assignedAt"][:7] for row in flat)
        self.assertCountEqual(report["byMonth"], [dict(summary(n, status, submits, returns), month=m)
                                                  for m, n in months.items()])
        for period, n in months.items():
            year, month = period.split("-")
            params = f"taskType=inspection&year={year}&startMonth={month}&endMonth={month}"
            group, = self.send("inspections/execution?" + params, role=role)["groups"]
            active = n if status in ("assigned", "returned") else 0
            by_month = dict(summary(n, status, submits, returns), inProgressCount=active)
            self.assertEqual(group["dateField"], "assignedAt")
            self.assertEqual(group["summary"], by_month)
            self.assertEqual(group["byMonth"], [dict(by_month, month=period)])
            plans = self.send("standards/plans?month=" + period, role=role)["items"]
            row, = [p for p in plans if p["id"] == "S1-P1"]
            self.assertEqual((row["taskCount"], row["executedCount"]), (n, by_month["executedCount"]))

    def submit(self, task, side, retain=False, wrong_ref=None):
        choice, number, memo = task["inspectionItems"]
        note = f"虚构记录 {task['plannedDate']} 第 {task['version'] // 2 + 1} 次"
        answers = [dict(itemId=choice["id"], value=choice["options"][side % 3]),
                   dict(itemId=number["id"], value=str(side)),
                   dict(itemId=memo["id"], value=note)]
        photos = [test_inspection_photos.photo(side)]
        if retain:
            photos.append(dict(id=task["photos"][0]["id"]))
        path = "tasks/" + task["id"] + "/actions"
        body = dict(action="submit", version=task["version"], note=note,
                    answers=answers[::-1], photos=photos)
        if wrong_ref:
            self.send(path, dict(body, photos=[dict(id=wrong_ref)]), 400)
            self.unchanged()
        saved = self.send(path, body)
        ref = saved["photos"][0]
        original = test_inspection_photos.sample(side)
        self.assertEqual(ref, dict(id=ref["id"], name="虚构样例.png", mime="image/png",
                                   size=len(original), sha256=sha256(original).hexdigest()))
        refs = [ref] + (task["photos"] if retain else [])
        event = dict(action="submit", note=note, role="operator", at=saved["history"][-1]["at"],
                     answers=answers, photos=refs)
        expected = dict(task, status="submitted", version=task["version"] + 1, result=note,
                        answers=answers, photos=refs, history=[*task["history"], event])
        self.assertEqual(saved, expected_task(expected))
        self.changed("task", ("提交巡检结果", task["id"], saved["version"], "operator"))
        return saved

    def bulk_review(self, action, submitted, old):
        # 第一张有效，第二张混入同一任务的真实旧版。确认整体拒绝后再以当前版本操作。
        first, second = submitted
        self.assertEqual(second["id"], old["id"])
        bad = review(action, [first, old])
        error = self.send(REVIEW, bad, 409, role="reviewer")["error"]
        self.assertIn("第 2 行", error)
        self.assertIn(second["id"], error)
        body = review(action, submitted)
        for role in ("operator", self.reader):
            self.send(REVIEW, body, 403, role=role)
        self.request("reviewer", "/stations/S2/" + REVIEW, body, 403)
        self.unchanged()
        self.check_stage(submitted, first["version"], self.reader)

        status, label = ("returned", "退回巡检结果") if action == "return" else ("archived", "巡检归档")
        result = self.send(REVIEW, body, role="reviewer")["tasks"]
        self.assertEqual(len(result), 2)
        for task, changed in zip(submitted, result):
            event = dict(action=action, note=body["note"], role="reviewer", at=changed["history"][-1]["at"])
            expected = dict(task, status=status, version=task["version"] + 1, history=[*task["history"], event])
            self.assertEqual(changed, expected_task(expected))
        self.changed("task", *((label, t["id"], t["version"], "reviewer") for t in result))
        self.send(REVIEW, body, 409, role="reviewer")
        self.unchanged()
        return result

    def check_images(self, archived, role):
        ids = set()
        for index, task in enumerate(archived):
            # 同名虚构图按字节核对。一单保留初图，另一单只在首次历史保留初图。
            first, second = task["history"][1], task["history"][3]
            self.assertNotEqual(first["answers"], second["answers"])
            self.assertEqual((task["answers"], task["photos"]), (second["answers"], second["photos"]))
            if index == 0:
                self.assertEqual(second["photos"][1:], first["photos"])
            else:
                self.assertEqual(len(second["photos"]), 1)
            for entry, side in [(first, index + 2), (second, index + 4)]:
                ref = entry["photos"][0]["id"]
                ids.add(ref)
                path = f"evidence/{task['id']}/{ref}"
                with closing(HTTPConnection("127.0.0.1", self.port, timeout=5)) as client:
                    client.request("GET", "/api/stations/S1/" + path, headers=self.headers[role])
                    response = client.getresponse()
                    self.assertEqual(response.status, 200)
                    self.assertEqual(response.headers.get_content_type(), "image/png")
                    self.assertEqual(response.read(), test_inspection_photos.sample(side))
                self.send(f"evidence/{archived[1 - index]['id']}/{ref}", role=role, status=404)
                self.request("manager", "/stations/S2/" + path, status=404)
        self.assertEqual(len(ids), 4)

    def test_two_days_review_resubmit_and_archive(self):
        for demo in (True, False):
            with self.subTest(demo=demo):
                with self.station(demo):
                    confirm, assigned = self.import_pair()
                    self.check_stage(assigned, 1, self.reader)
                    first = [self.submit(t, i + 2) for i, t in enumerate(assigned)]
                    # 反转批审顺序，检查回执顺序及意见、答案和照片的任务归属。
                    returned_b, returned_a = self.bulk_review("return", first[::-1], assigned[0])
                    self.check_stage([returned_a, returned_b], 3, self.reader)
                    second = [self.submit(returned_a, 4, retain=True, wrong_ref=returned_b["photos"][0]["id"]),
                              self.submit(returned_b, 5)]
                    archived = self.bulk_review("archive", second, first[1])
                    self.check_stage(archived, 5, self.reader)
                    self.assertEqual(len(self.records), 10)
                    self.check_images(archived, self.reader)
                    self.assertEqual(self.send(IMPORT, confirm), dict(tasks=assigned))
                    self.unchanged()
                    self.assertEqual(self.request("manager", "/stations/S2/tasks"), [])
                    if not demo:
                        self.send("tasks", role="manager", status=403)
                        self.request(self.reader, "/stations/S2/tasks", status=403)

                with self.service(demo=demo):
                    self.assertEqual(self.send(IMPORT, confirm), dict(tasks=assigned))
                    self.check_stage(archived, 5, "reviewer")
                    self.check_images(archived, "reviewer")

    def test_stale_preview_leaves_existing_text_task_and_counts_intact(self):
        for demo in (True, False):
            with self.subTest(demo=demo), self.station(demo):
                # 老客户端沿用文字派单、单张提交。预检第二条方案随后停用。
                other = self.send("standards/plans/S1-P2")
                legacy = self.send("tasks", dict(planId=other["id"]))
                path = "tasks/" + legacy["id"] + "/actions"
                submitted = self.send(path, dict(action="submit", version=1, note="虚构文字结果"))
                self.assertNotIn("inspectionItems", submitted)
                self.assertNotIn("answers", submitted)
                self.changed("task", ("巡检派单", legacy["id"], 1, "operator"),
                             ("提交巡检结果", legacy["id"], 2, "operator"))
                before = self.send("inspections/report", role=self.reader)
                plan = self.send(PLAN)
                confirm = self.preview(other, plan)
                changes = {k: plan[k] for k in ("version", "workPlan", "cycle", "bindings")}
                disabled = self.send(PLAN, dict(changes, enabled=False, reason="虚构停用"), method="PUT")
                self.assertFalse(disabled["enabled"])
                self.assertEqual(disabled["version"], plan["version"] + 1)
                self.changed("inspectionPlan", ("修订巡检方案", plan["id"], disabled["version"], "operator"))
                error = self.send(IMPORT, confirm, 409)["error"]
                self.assertIn("第 3 行", error)
                preview = self.send(IMPORT, dict(preview=True, csv=confirm["csv"]))
                self.assertIsNone(preview["previewId"])
                self.assertNotIn("tasks", preview)
                self.assertEqual((preview["valid"], preview["invalid"]), (1, 1))
                self.assertEqual(preview["rows"][0]["errors"], [])
                self.assertTrue(preview["rows"][1]["errors"])
                self.assertEqual(self.send("tasks", role=self.reader), [submitted])
                self.assertEqual(self.send("inspections/report", role=self.reader), before)
                self.unchanged()

                done, = self.send(REVIEW, review("archive", [submitted]), role="reviewer")["tasks"]
                self.assertEqual(done["history"][:-1], submitted["history"])
                self.assertEqual((done["status"], done["result"]), ("archived", "虚构文字结果"))
                self.changed("task", ("巡检归档", done["id"], 3, "reviewer"))
                impact = self.send("standards/plans/S1-P2/impact", role=self.reader)
                self.assertEqual((impact["taskCount"], impact["unversionedTaskCount"]), (1, 1))
                self.assertEqual(self.send(PLAN + "/impact", role=self.reader)["taskCount"], 0)


if __name__ == "__main__":
    unittest.main(verbosity=2)
