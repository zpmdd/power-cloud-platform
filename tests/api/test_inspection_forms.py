"""对本机虚构巡检项目走真实派发、退回、改版和归档。"""
import unittest

if __package__:
    from . import test_http
else:
    import test_http


class InspectionFormTest(unittest.TestCase):
    setUp = test_http.ApiTest.setUp
    start_server = test_http.ApiTest.start_server
    stop_server = staticmethod(test_http.ApiTest.stop_server)
    request = test_http.ApiTest.request
    get = test_http.ApiTest.get
    tasks = "/S1/tasks"
    plan = "/S1/standards/plans/S1-P1"

    def assign(self, version=1, plan="S1-P1", day="2026-11-18", status=200):
        return self.request("POST", self.tasks, dict(planId=plan, planVersion=version,
                                                     plannedDate=day), status=status)

    def action(self, task, action, status=200, **extra):
        role = "operator" if action == "submit" else "reviewer"
        body = dict(action=action, version=task["version"], note="虚构记录", **extra)
        return self.request("POST", self.tasks + "/" + task["id"] + "/actions",
                            body, role=role, status=status)

    def test_frozen_project_and_submission_history(self):
        original = self.assign()
        items = original["inspectionItems"]
        self.assertEqual([i["inputType"] for i in items], ["choice", "number", "text"])
        self.assertEqual(original["plannedDate"], "2026-11-18")
        answers = [dict(itemId=i["id"], value=i["example"]) for i in items]
        submitted = self.action(original, "submit", answers=list(reversed(answers)))
        self.assertEqual(submitted["answers"], answers)

        plan = self.get(self.plan)
        self.assertEqual(original["workPlan"], plan["workPlan"])
        self.assertEqual(original["cycle"], plan["cycle"])
        standard = plan["standards"][0]
        body = {k: standard[k] for k in ["version", "name", "items", "deviceType", "sortOrder", "inspectionType"]}
        body["items"][0]["name"] = "变更后的样例项目"
        body["reason"] = "虚构标准变更"
        new = self.request("PUT", "/S1/standards/" + standard["id"], body)
        self.assertEqual(new["version"], 2)
        edit = {k: plan[k] for k in ["version", "enabled", "bindings", "cycle", "workPlan"]}
        edit["bindings"][0]["version"] = 2
        edit.update(workPlan="虚构季度资料复核", cycle="每季")
        edit["reason"] = "采用新版"
        self.request("PUT", self.plan, edit)
        self.assign(status=409)
        newer = self.assign(version=2)
        self.assertEqual((newer["workPlan"], newer["cycle"]), (edit["workPlan"], edit["cycle"]))
        self.assertEqual(newer["inspectionItems"][0]["name"], body["items"][0]["name"])
        self.assertEqual(newer["inspectionItems"][0]["standardVersion"], 2)
        self.assertNotEqual(newer["inspectionItems"], items)

        returned = self.action(submitted, "return")
        self.assertEqual(returned["answers"], answers)
        revised = [dict(a) for a in answers]
        revised[1]["value"] = "0"
        amended = self.action(returned, "submit", answers=revised)
        self.action(amended, "archive", status=400, answers=revised)
        archived = self.action(amended, "archive")
        self.assertEqual((archived["version"], archived["status"]), (5, "archived"))
        self.assertEqual(archived["inspectionItems"], items)
        self.assertEqual((archived["workPlan"], archived["cycle"]), (plan["workPlan"], plan["cycle"]))
        self.assertEqual(archived["history"][1]["answers"], answers)
        self.assertEqual(archived["history"][3]["answers"], revised)
        self.action(archived, "submit", status=409, answers=answers)
        self.stop_server(self.server)
        self.start_server()
        self.assertEqual(self.get(self.tasks), [newer, archived])

    def test_typo_never_changes_assignment_mode_or_day(self):
        for fields in ({"planVerison": 1}, {"planVersion": 1, "plannedData": "2028-02-29"},
                       {"plannedDate": "2028-02-29"}, {"answers": []}, {"photos": []}):
            self.request("POST", self.tasks, dict(planId="S1-P1", **fields), status=400)
        self.assertEqual(self.get(self.tasks), [])
        legacy = self.request("POST", self.tasks, {"planId": "S1-P1"})
        current = self.request("POST", self.tasks, {"planId": "S1-P1", "planVersion": 1})
        self.assertNotIn("inspectionItems", legacy)
        self.assertNotIn("workPlan", legacy)
        self.assertNotIn("cycle", legacy)
        self.assertTrue(current["inspectionItems"])
        self.assertEqual(current["plannedDate"], current["history"][0]["at"][:10])

    def test_disabled_and_stale_plans(self):
        task = self.assign()
        plan = self.get(self.plan)
        edit = {k: plan[k] for k in ["version", "bindings", "cycle", "workPlan"]}
        self.request("PUT", self.plan, dict(edit, enabled=False, reason="虚构停用"))
        self.assign(version=2, status=409)
        self.request("POST", self.tasks, {"planId": "S1-P1"}, status=409)
        self.assertEqual(self.get(self.tasks), [task])
        saved = self.action(task, "submit", answers=[
            dict(itemId=i["id"], value=i["example"]) for i in task["inspectionItems"]])
        self.assertEqual(saved["status"], "submitted")

    def test_invalid_answers_are_atomic(self):
        self.assign(version=True, status=400)
        self.assign(day="2026-02-29", status=400)
        self.assign(plan="S2-P2", status=400)
        task = self.assign()
        items = task["inspectionItems"]
        answers = [dict(itemId=i["id"], value=i["example"]) for i in items]
        self.action(task, "submit", status=400)
        self.action(task, "submit", status=400, answers=answers[:-1])
        self.action(task, "submit", status=400, answers=[answers[0]] * len(items))
        for n, value in [(0, "不在选项中"), (1, "1e4"), (1, "0.0000001"), (1, 1), (2, "  "), (2, "字" * 301)]:
            invalid = [dict(a) for a in answers]
            invalid[n]["value"] = value
            self.action(task, "submit", status=400, answers=invalid)
        self.assertEqual(self.get(self.tasks), [task])

    def test_multi_choice(self):
        task = self.assign(plan="S1-P2")
        choice, text = task["inspectionItems"]
        answers = [dict(itemId=choice["id"], value=[]), dict(itemId=text["id"], value="虚构说明")]
        first, second = choice["options"][:2]
        for value in [[], [first, first], first, [first, "不存在"], [None], [{}]]:
            answers[0]["value"] = value
            self.action(task, "submit", status=400, answers=answers)
        answers[0]["value"] = [first, second]
        self.assertEqual(self.action(task, "submit", answers=answers)["answers"], answers)
