"""以后台实际的列表、详情、下钻和下载请求联查虚构培训与持证数据。"""
import base64
import csv
import io
import re
import unittest
from urllib.parse import urlencode
from xml.etree import ElementTree

if __package__:
    from . import test_http
else:
    import test_http


RECORDS = "/S1/training/records"
CERTS = "/S1/training/certificates"
PROJECT = "虚构资料组 & 甲"
FILTERS = dict(project=PROJECT, person="demo-r1", asOf="2028-02-22",
               reviewFrom="2028-02-21", reviewTo="2028-03-24")


class TrainingRecordsTest(unittest.TestCase):
    setUp = test_http.ApiTest.setUp
    start_server = test_http.ApiTest.start_server
    stop_server = staticmethod(test_http.ApiTest.stop_server)
    request = test_http.ApiTest.request
    get = test_http.ApiTest.get
    evidence = test_http.ApiTest.evidence

    def ledger(self, params, status=200, role="reviewer"):
        return self.get(CERTS + "?" + urlencode(params), role=role, status=status)

    def export(self, params, group=None, status=200):
        if group:
            params = dict(params, groupBy=group)
        result = self.get(CERTS + "/export?" + urlencode(params), role="manager", status=status,
                          mime="text/csv" if status == 200 else "application/json")
        if status == 200:
            return list(csv.reader(io.StringIO(result)))

    def create_certificates(self):
        # 同名学员中，第一人的编号是第二人的前缀。另设一张刚好超出日期上限的证件。
        first = dict(project=PROJECT, person="虚构学员甲", personId="DEMO-R1", department="虚构资料甲组",
                     number="DEMO-A", category="虚构培训,甲", reviewDate="2028-02-29")
        second = dict(first, number="DEMO-B", category="虚构培训乙", reviewDate="2028-03-24")
        outside = dict(first, number="DEMO-C", reviewDate="2028-03-25")
        other = dict(first, number="DEMO-D", personId="DEMO-R10", department="虚构资料乙组",
                     reviewDate="2028-03-01")
        for fields in (first, second, outside):
            self.request("POST", CERTS, fields)
        return other, self.request("POST", CERTS, other)

    def check_materials(self, saved, stage):
        detail = self.get(RECORDS + "/" + saved["id"], role="reviewer")
        image, pdf = detail.pop("attachments")
        self.assertIs(detail.pop("photoUploads"), True)
        self.assertEqual(detail.pop("photos"), [])
        self.assertEqual(detail, saved)
        self.assertEqual((image["mime"], pdf["mime"]), ("image/svg+xml", "application/pdf"))
        for attachment, suffix in ((image, "svg"), (pdf, "pdf")):
            self.assertIn(saved["id"], attachment["name"])
            self.assertTrue(attachment["name"].endswith(f"-v{saved['version']}.{suffix}"))
        root = ElementTree.fromstring(base64.b64decode(image["base64"], validate=True))
        progress = " ".join(root.itertext())
        for value in (saved["date"], f"S1 · V{saved['version']}", f"{saved['attendees']} 人次",
                      "已记录" if saved["assessment"] else "待填写"):
            self.assertIn(value, progress)

        # 逐页比对顺序，避免翻页内容、文字备选或完整下载仍指向旧版。
        pages = pdf["pages"]
        full = base64.b64decode(pdf["base64"], validate=True)
        streams = re.findall(rb"\nstream\n(.*?)endstream", full, re.S)
        self.assertEqual(len(pages), pdf["pageCount"])
        self.assertEqual(len(streams), len(pages))
        self.assertGreaterEqual(len(pages), 2)
        text = {}
        for index, sheet in enumerate(pages, 1):
            self.assertEqual(sheet["page"], index)
            self.assertTrue(sheet["heading"])
            preview = base64.b64decode(sheet["pdfBase64"], validate=True)
            self.assertEqual(re.findall(rb"\nstream\n(.*?)endstream", preview, re.S), [streams[index - 1]])
            for key, value in sheet["fields"]:
                label = key.split()[0]
                text[label] = text.get(label, "") + value
        self.assertIn(saved["date"], text["培训日期"])
        self.assertIn(f"S1 V{saved['version']}", text["培训日期"])
        self.assertIn(f"{saved['attendees']} 人", text["签到人数"])
        self.assertIn(stage, text["签到人数"])
        for label, key in (("培训项目", "title"), ("项目部", "project"), ("负责人", "owner"),
                           ("培训内容", "content"), ("效果评估", "assessment")):
            self.assertEqual(text[label], " ".join(saved[key].split()) or "待填写")
        return len(pages)

    def test_record_revision_refreshes_filtered_list_and_materials(self):
        body = dict(date="2028-02-28", project=PROJECT, title="虚构档案初稿", owner="虚构讲师",
                    content="虚构培训摘要", attendees=3, assessment="")
        old = self.request("POST", RECORDS, body)
        self.request("POST", RECORDS, dict(body, project="虚构资料组乙", attendees=10))
        query = RECORDS + "?" + urlencode(dict(month="2028-02", project=PROJECT, keyword="初稿"))
        self.assertEqual(self.get(query)["records"], [old])
        old_pages = self.check_materials(old, "待评估")
        path = RECORDS + "/" + old["id"]
        edit = dict(body, version=old["version"], date="2028-02-29", title="虚构档案终稿",
                    content="虚构资料汇总。\n" + "虚构月度复盘，补充图册说明。" * 10 + "末页核对。",
                    attendees=8, assessment="已完成虚构交流。")
        saved = self.request("PUT", path, edit)
        self.assertEqual((saved["version"], saved["status"]), (old["version"] + 1, "evaluated"))
        self.request("PUT", path, dict(edit, attendees=5), status=409)
        self.assertEqual(self.get(query)["records"], [])
        fresh = self.get(RECORDS + "?" + urlencode(dict(month="2028-02", project=PROJECT, keyword="末页")))
        self.assertEqual((fresh["records"], fresh["attendees"]), ([saved], 8))
        pages = self.check_materials(fresh["records"][0], "已评估")
        self.assertGreater(pages, old_pages)
        self.get(path.replace("/S1/", "/S2/"), role="manager", status=404)
        self.evidence(pages=[old_pages, pages], version=saved["version"])

    def test_pinned_group_drills_preserve_filters_and_distinct_holders(self):
        self.create_certificates()
        report = self.ledger(FILTERS)
        pinned = dict(FILTERS, snapshot=report["snapshot"], asOf=report["asOf"])
        self.assertEqual(report["asOf"], FILTERS["asOf"])
        self.assertEqual(report["summary"], dict(total=3, people=2, valid=1, due=2, urgent=1, expired=0))
        self.assertEqual(sum(row["people"] for row in report["byCategory"]), 3)
        # 部门、人员两行虽然与类别行数量相同，实际证件组合不同。
        expected = {
            "category": {"虚构培训,甲": ["DEMO-A", "DEMO-D"], "虚构培训乙": ["DEMO-B"]},
            "department": {"虚构资料甲组": ["DEMO-A", "DEMO-B"], "虚构资料乙组": ["DEMO-D"]},
            "person": {"DEMO-R1": ["DEMO-A", "DEMO-B"], "DEMO-R10": ["DEMO-D"]},
        }
        for group, members in expected.items():
            with self.subTest(group=group):
                field = "personId" if group == "person" else group
                groups = report["by" + group.title()]
                self.assertCountEqual([entry[field] for entry in groups], members)
                header, *rows, total = self.export(pinned, group)
                scoped = self.export(dict(pinned, includeScope="1"), group)
                scope = f"项目部『{PROJECT}』、复审日自 2028-02-21 至 2028-03-24、人员关键词已筛选"
                self.assertEqual(scoped[0][-8], "筛选范围")
                self.assertEqual({row[-8] for row in scoped[1:]}, {scope})
                self.assertEqual([row[:-8] + row[-7:] for row in scoped], [header, *rows, total])
                self.assertEqual(total[2], "合计")
                self.assertEqual(total[-7:], ["100%", "2", "3", "1", "2", "1", "0"])
                self.assertEqual(len(rows), len(groups))
                for row, counts in zip(rows, groups):
                    self.assertEqual(len(row), len(header))
                    self.assertEqual(row[2], counts[field])
                    self.assertEqual(row[-7], {1: "33.3%", 2: "66.7%"}[counts["total"]])
                    drill = dict(pinned, **{field: counts[field]})
                    item = self.ledger(drill)
                    self.assertEqual(item["snapshot"], pinned["snapshot"])
                    self.assertEqual([c["number"] for c in item["certificates"]], members[row[2]])
                    metrics = ("people", "total", "valid", "due", "urgent", "expired")
                    self.assertEqual(list(map(int, row[-6:])), [item["summary"][k] for k in metrics])
                    self.assertEqual(item["summary"], {k: counts[k] for k in metrics})

        # 人员行应精确匹配，不能把另一人的同名前缀证件或超出日期范围的证件带回。
        by_holder = dict(pinned, personId="DEMO-R1")
        self.assertEqual([r[6] for r in self.export(by_holder)[1:]], ["DEMO-A", "DEMO-B"])
        due = self.ledger(dict(pinned, status="due"))
        self.assertEqual((due["summary"]["total"], due["summary"]["urgent"]), (2, 1))
        urgent = dict(pinned, status="due", urgent="1")
        detail = self.ledger(urgent)
        self.assertEqual([c["number"] for c in detail["certificates"]], ["DEMO-A"])
        _, row = self.export(urgent)
        self.assertEqual(row[6:], ["DEMO-A", "2028-02-29", pinned["asOf"], "7", "即将到期", "是"])
        self.evidence(summary=report["summary"], groups=3)

    def test_revision_and_void_invalidate_old_drills_but_preserve_training(self):
        other_url = "/S2/training/certificates?asOf=" + FILTERS["asOf"]
        other_site = self.get(other_url, role="manager")
        fields, holder = self.create_certificates()
        path = CERTS + "/" + holder["id"]
        report = self.ledger(FILTERS)
        before = dict(FILTERS, snapshot=report["snapshot"], personId=holder["personId"])
        lesson_body = dict(project=PROJECT, owner=fields["person"], title="虚构复盘",
                           date="2028-02-22", attendees=2, content="虚构资料")
        lesson = self.request("POST", RECORDS, lesson_body)
        lesson_url = RECORDS + "/" + lesson["id"]
        original = self.get(lesson_url)
        self.assertEqual(self.ledger(before)["summary"]["due"], 1)
        changed = dict(fields, reviewDate="2028-02-21")
        saved = self.request("PUT", path, dict(changed, version=holder["version"]))
        self.ledger(before, status=409)
        self.export(before, status=409)
        self.export(dict(before, includeScope="1"), "department", status=409)
        updated = self.ledger(FILTERS)
        expired = dict(FILTERS, snapshot=updated["snapshot"], department=fields["department"], status="expired")
        self.assertEqual(self.ledger(expired)["certificates"][0]["version"], saved["version"])
        self.assertEqual(self.export(expired)[1][-3:], ["-1", "已过期", "否"])

        confirmation = dict(confirm=True, version=saved["version"], reason="虚构资料重复登记")
        self.request("POST", path + "/void", confirmation, role="reviewer", status=403)
        self.request("POST", path + "/void", dict(confirmation, confirm=False), status=400)
        self.request("POST", path + "/void", dict(confirmation, version=holder["version"]), status=409)
        self.assertEqual(self.ledger(expired)["summary"]["total"], 1)
        void = self.request("POST", path + "/void", confirmation)
        self.assertEqual((void["status"], void["version"]), ("voided", saved["version"] + 1))
        self.ledger(expired, status=409)
        self.export(expired, status=409)
        self.export(dict(FILTERS, snapshot=updated["snapshot"]), "person", status=409)

        self.stop_server(self.server)
        self.start_server()
        current = self.ledger(FILTERS)
        self.assertEqual(current["summary"], dict(total=2, people=1, valid=1, due=1, urgent=1, expired=0))
        self.assertNotIn(fields["department"], current["filters"]["department"])
        fresh = dict(FILTERS, snapshot=current["snapshot"])
        self.assertEqual(self.export(fresh, "person")[-1][-6:], ["1", "2", "1", "1", "1", "0"])
        empty = dict(fresh, personId=fields["personId"])
        self.assertEqual(self.ledger(empty)["certificates"], [])
        self.assertEqual(len(self.export(empty)), 1)
        history = self.get(path + "/history", role="reviewer")
        self.assertEqual([(h["version"], h["action"]) for h in history],
                         [(3, "void"), (2, "update"), (1, "create")])
        self.assertEqual([h["fields"] for h in history], [changed, changed, fields])
        self.assertEqual(history[0]["reason"], confirmation["reason"])
        self.assertIn(history[0], self.get(CERTS + "/voided", role="manager"))
        self.assertEqual(self.get(lesson_url, role="manager"), original)
        self.get(path.replace("/S1/", "/S2/") + "/history", role="manager", status=404)
        self.get("/S2/training/certificates/export", role="reviewer", status=403)
        self.get("/S2/training/certificates/export?" + urlencode(dict(fresh, groupBy="person")),
                 role="manager", status=409)
        self.assertEqual(self.get(other_url + "&snapshot=" + other_site["snapshot"], role="manager"), other_site)
        self.evidence(version=void["version"], remaining=current["summary"])


if __name__ == "__main__":
    unittest.main()
