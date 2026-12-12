"""通过两种身份模式核对虚构考核奖惩、检查目录和月检报告的站内操作记录。"""
import unittest

if __package__:
    from . import test_activity_link
else:
    import test_activity_link


CATEGORIES = "checklists/categories"
ITEMS = "checklists/items"
REPORTS = "checklists/reports"


class CheckActivityTest(unittest.TestCase):
    def setUp(self):
        self.api = test_activity_link.ActivityLinkTest()
        self.addCleanup(self.api.doCleanups)
        self.api.setUp()

    def save(self, path, body, resource, action, *, method="POST", role="operator"):
        api = self.api
        other = "reviewer" if role == "operator" else "operator"
        for denied in (other, api.reader):
            api.send(path, body, 403, role=denied, method=method)
        api.request(role, "/stations/S2/" + path, body, 403, method=method)
        api.unchanged()

        row = api.send(path, body, role=role, method=method)
        version = body.get("version", 0) + 1
        self.assertEqual((row["stationId"], row["version"]), ("S1", version))
        # 逐字段核对公开元数据。金额、名称、填报内容和审核意见只能留在业务详情。
        api.changed(resource, (action, row["id"], version, role))
        if "version" in body:
            self.assertIn(row["id"], path.split("/"))
            api.send(path, body, 409, role=role, method=method)
            api.unchanged()
        return row

    def check_history(self, *resources):
        api = self.api
        for resource in resources:
            query = "activity?resource=" + resource
            for role in ("operator", "reviewer"):
                api.send(query, role=role, status=403)
            self.assertEqual(api.request("manager", "/stations/S2/" + query), test_activity_link.EMPTY)
            api.check_pages(1, resource)
        api.check_pages(3)

    def test_assessment_registration_and_confirmation(self):
        api = self.api
        for demo in (True, False):
            with self.subTest(demo=demo), api.station(demo):
                report = api.send("assessments?month=2027-01")
                self.assertEqual(report["records"], [])
                body = dict(month=report["month"], itemId=report["items"][0]["id"], value=5,
                            kind="penalty", amountFen=12345, note="虚构考核登记说明")
                api.send("assessments", dict(body, amountFen=0), 400)
                pending = self.save("assessments", body, "assessment", "登记考核奖惩")
                path = "assessments/" + pending["id"]
                confirm = dict(version=1, note="虚构确认意见")
                api.send(path + "/confirm", dict(confirm, note=""), 400, role="reviewer")
                done = self.save(path + "/confirm", confirm, "assessment", "确认考核奖惩", role="reviewer")
                api.send(path + "/confirm", dict(confirm, version=2), 409, role="reviewer")
                self.assertEqual((done["status"], done["amountFen"]), ("confirmed", body["amountFen"]))
                self.assertEqual([row["note"] for row in done["history"]], [body["note"], confirm["note"]])
                self.assertEqual(api.send(path, role=api.reader), done)
                api.request("manager", "/stations/S2/" + path, status=404)
                self.check_history("assessment")

    def test_catalog_and_monthly_reports(self):
        api = self.api
        for demo in (True, False):
            with self.subTest(demo=demo), api.station(demo):
                preview = "checklists/form?month=2027-01"
                old = api.send(preview)
                self.assertEqual((old["id"], old["version"], old["status"]), (None, 0, "pending"))
                category = dict(name="虚构检查类别甲", enabled=True)
                created = self.save(CATEGORIES, category, "checkCategory", "新增检查类别")
                api.send(CATEGORIES, category, 400)
                revised = self.save(CATEGORIES + "/" + created["id"],
                                    dict(category, name="虚构检查类别乙", version=1),
                                    "checkCategory", "修订检查类别", method="PUT")
                item = dict(categoryId=revised["id"], name="虚构检查项甲", enabled=True)
                saved = self.save(ITEMS, item, "checkItem", "新增检查项")
                self.assertEqual((saved["categoryVersion"], saved["version"]), (2, 1))
                updated = self.save(ITEMS + "/" + saved["id"], dict(item, name="虚构检查项乙", version=1),
                                    "checkItem", "修订检查项", method="PUT")

                form = api.send(preview)
                self.assertIn(updated["id"], [entry["id"] for entry in form["items"]])
                answers = [dict(id=entry["id"], result="ok", note="虚构检查结果") for entry in form["items"]]
                body = dict(month=form["month"], templateVersion=form["templateVersion"],
                            action="save", answers=answers[:1])
                api.send(REPORTS, dict(body, templateVersion=old["templateVersion"]), 409)
                api.send(REPORTS, dict(body, action="submit"), 400)
                draft = self.save(REPORTS, body, "monthlyCheck", "保存月检草稿")
                self.assertEqual(draft["status"], "draft")
                api.send(REPORTS, body, 409)
                path = REPORTS + "/" + draft["id"]
                edit = dict(action="save", version=1, answers=answers[1:2])
                continued = self.save(path, edit, "monthlyCheck", "保存月检草稿", method="PUT")
                self.assertEqual((continued["status"], continued["filled"]), ("draft", 2))
                submit = dict(action="submit", version=2, answers=answers[2:])
                done = self.save(path, submit, "monthlyCheck", "提交月检报告", method="PUT")
                api.send(path, dict(edit, version=3), 409, method="PUT")
                self.assertEqual((done["status"], done["version"]), ("submitted", 3))
                self.assertEqual(api.send(path, role=api.reader), done)
                api.request("manager", "/stations/S2/" + path, status=404)

                direct = dict(body, month="2027-02", action="submit", answers=answers)
                sent = self.save(REPORTS, direct, "monthlyCheck", "提交月检报告")
                self.assertEqual((sent["status"], sent["version"]), ("submitted", 1))
                self.assertNotEqual(sent["id"], done["id"])
                self.check_history("checkCategory", "checkItem", "monthlyCheck")


if __name__ == "__main__":
    unittest.main()
