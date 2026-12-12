"""用虚构培训材料和持证台账核对站内操作记录，只通过业务接口读写。"""
import json
import unittest

if __package__:
    from . import test_activity_link
else:
    import test_activity_link


RECORDS = "training/records"
CERTIFICATES = "training/certificates"


class LearningActivityTest(unittest.TestCase):
    def setUp(self):
        self.api = test_activity_link.ActivityLinkTest()
        self.addCleanup(self.api.doCleanups)
        self.api.setUp()

    def save(self, path, body, resource, action, method="POST"):
        api = self.api
        for role in (api.reader, "reviewer"):
            api.send(path, body, 403, role=role, method=method)
        api.request("operator", "/stations/S2/" + path, body, 403, method=method)
        api.unchanged()

        saved = api.send(path, body, method=method)
        version = body.get("version", 0) + 1
        self.assertEqual((saved["stationId"], saved["version"]), ("S1", version))
        # 活动记录只引用保存后的对象编号，证件号码和人员编号均不能代替它。
        api.changed(resource, (action, saved["id"], version, "operator"))
        if "version" in body:
            self.assertEqual(saved["id"], path.removesuffix("/void").rsplit("/", 1)[1])
            api.send(path, body, 409, method=method)
            api.unchanged()
        return saved

    def check_scope(self, resource, detail):
        api = self.api
        query = "activity?resource=" + resource
        for role in ("operator", "reviewer"):
            api.send(query, role=role, status=403)
        api.request("manager", "/stations/S2/" + detail, status=404)
        self.assertEqual(api.request("manager", "/stations/S2/" + query), test_activity_link.EMPTY)
        api.check_pages(1, resource=resource)

    def check_private(self, *values):
        # 操作时间的日期有可能碰巧等于培训日或复审日。其格式已由逐条元数据断言核对。
        log = json.dumps([dict(row, at=None) for row in self.api.page()["items"]], ensure_ascii=False)
        for value in values:
            self.assertNotIn(value, log)

    def test_training_changes_and_material_preview(self):
        api = self.api
        lesson = dict(date="2028-02-29", project="虚构交流组", title="虚构台账演练", owner="虚构讲师甲",
                      content="虚构培训原文", attendees=0)
        for demo in (True, False):
            with self.subTest(demo=demo), api.station(demo):
                api.send(RECORDS, dict(lesson, assessment="虚构未签到评估"), 400)
                created = self.save(RECORDS, lesson, "training", "新增培训记录")
                path = RECORDS + "/" + created["id"]
                revision = dict(lesson, version=1, title="虚构复盘培训", attendees=3,
                                content="虚构补充讲义", assessment="虚构评估意见")
                edited = self.save(path, revision, "training", "修订培训记录", "PUT")
                detail = api.send(path, role=api.reader)
                materials = detail.pop("attachments")
                self.assertIs(detail.pop("photoUploads"), True)
                self.assertEqual(detail.pop("photos"), [])
                self.assertEqual(detail, edited)
                self.assertEqual(detail["assessment"], revision["assessment"])
                self.assertEqual({item["mime"] for item in materials}, {"image/svg+xml", "application/pdf"})
                self.assertIn(revision["content"], json.dumps(materials, ensure_ascii=False))
                report = api.send(RECORDS + "?month=2028-02", role=api.reader)
                self.assertIn(edited, report["records"])
                api.unchanged()
                self.check_scope("training", path)
                self.assertEqual(api.page(resource="certificate"), test_activity_link.EMPTY)
                self.check_private(lesson["date"], lesson["project"], lesson["title"], lesson["owner"], lesson["content"],
                                   revision["title"], revision["content"], revision["assessment"],
                                   *(item[key] for item in materials for key in ("name", "base64")))

    def test_certificate_history_and_confirmed_void(self):
        api = self.api
        fields = dict(personId="DEMO-HOLDER", person="虚构学员甲", department="虚构培训部",
                      project="虚构项目组", category="虚构证件类别", number="DEMO-CERT", reviewDate="2028-03-01")
        for demo in (True, False):
            with self.subTest(demo=demo), api.station(demo):
                created = self.save(CERTIFICATES, fields, "certificate", "新增证件")
                path = CERTIFICATES + "/" + created["id"]
                api.send(CERTIFICATES, fields, 400)
                update = dict(fields, reviewDate="2028-04-01")
                self.save(path, dict(update, version=1), "certificate", "修订证件", "PUT")
                cancel = dict(version=2, confirm=True, reason="虚构档案重复登记")
                api.send(path + "/void", dict(cancel, confirm=False), 400)
                api.send(path + "/void", dict(cancel, version=1), 409)
                voided = self.save(path + "/void", cancel, "certificate", "作废证件")
                self.assertEqual((voided["status"], voided["voidReason"]), ("voided", cancel["reason"]))
                # 即使用作废后的最新版本，也不能重复作废、修改或复用原号码。
                api.send(path + "/void", dict(cancel, version=3), 409)
                api.send(path, dict(fields, version=3), 409, method="PUT")
                api.send(CERTIFICATES, fields, 400)
                history = api.send(path + "/history", role=api.reader)
                self.assertEqual([(h["version"], h["action"]) for h in history],
                                 [(3, "void"), (2, "update"), (1, "create")])
                self.assertEqual([h["fields"] for h in history], [update, update, fields])
                self.assertEqual(history[0]["reason"], cancel["reason"])
                self.assertNotIn(fields["number"], api.send(CERTIFICATES + "/export", role=api.reader))
                api.unchanged()
                self.check_scope("certificate", path + "/history")
                self.assertEqual(api.page(resource="training"), test_activity_link.EMPTY)
                self.check_private(*fields.values(), update["reviewDate"], cancel["reason"])

    def test_first_revision_keeps_existing_business_history_separate(self):
        api = self.api
        for demo in (True, False):
            with self.subTest(demo=demo), api.station(demo):
                # 已有证件仅有业务基线，首次修订不能补造一条新增操作。
                original = api.send(CERTIFICATES, role=api.reader)["certificates"][0]
                path = CERTIFICATES + "/" + original["id"]
                baseline, = api.send(path + "/history")
                self.assertEqual(baseline["action"], "baseline")
                revision = dict(baseline["fields"], version=original["version"], category="虚构更正类别")
                self.save(path, revision, "certificate", "修订证件", "PUT")
                lesson = dict(project="虚构学习组", owner="虚构讲师乙", date="2028-03-01",
                              title="虚构持证培训", content="虚构资料复核", attendees=1)
                self.save(RECORDS, lesson, "training", "新增培训记录")
                latest, previous = api.send(path + "/history", role=api.reader)
                self.assertEqual(previous, baseline)
                self.assertEqual(latest["fields"]["category"], revision["category"])
                for resource in ("training", "certificate"):
                    api.check_pages(1, resource=resource)
                api.check_pages(1)


if __name__ == "__main__":
    unittest.main(verbosity=2)
