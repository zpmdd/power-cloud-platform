"""电力云平台业务扩展 HTTP 回归。所有角色、档案及操作数据均为本地虚构样例。"""

import base64
import csv
import io
import re
import unittest
from contextlib import closing
from functools import wraps
from http.client import HTTPConnection
from urllib.parse import urlencode

if __package__:
    from . import test_http
else:
    import test_http


def isolated(module, listing=""):
    """每个业务场景前后对照另一站的真实查询结果。"""
    def decorate(test):
        @wraps(test)
        def run(self):
            other = f"/S2/{module}{listing}"
            for role in ("operator", "reviewer"):
                self.get(other, role=role, status=403)
            before = self.get(other, role="manager")
            facts = test(self, "/S1/" + module)
            self.assertEqual(self.get(other, role="manager"), before, other)
            self.evidence(module=module, **facts)
        return run
    return decorate


class ExtendedTest(unittest.TestCase):
    # 只复用 HTTP 夹具，避免继承并重复运行基础用例。
    setUp = test_http.ApiTest.setUp
    start_server = test_http.ApiTest.start_server
    stop_server = staticmethod(test_http.ApiTest.stop_server)
    request = test_http.ApiTest.request
    get = test_http.ApiTest.get
    evidence = test_http.ApiTest.evidence

    def fields(self, row, **values):
        self.assertEqual({key: row[key] for key in values}, values)

    def reject(self, method, path, body, code, view, role="operator"):
        before = self.get(view)
        self.request(method, path, body, role=role, status=code)
        self.assertEqual(self.get(view), before, f"拒绝 {method} {path} 后 {view} 发生变化")

    def revise(self, path, body, view=None, *, method="PUT", role="operator"):
        """同一有效请求先检查越权，再成功写入，最后用旧版本重试并回读。"""
        view = view or path
        for actor in sorted({"operator", "reviewer", "manager"} - {role}):
            self.reject(method, path, body, 403, view, actor)
        self.reject(method, path.replace("/S1/", "/S2/"), body, 403, view, role)
        # 当前状态允许该动作，单独验证版本不符，避免把状态冲突当成版本校验。
        self.reject(method, path, {**body, "version": body["version"] + 1}, 409, view, role)
        saved = self.request(method, path, body, role=role)
        self.assertEqual(saved["version"], body["version"] + 1)
        self.reject(method, path, body, 409, view, role)
        return saved

    @isolated("organization")
    def test_organization_draft_is_only_a_preview(self, base):
        stations = self.get("")
        current = self.get(base)
        draft = dict(departmentIds=[], userIds=[], roleIds=[])
        body = dict(version=current["version"], **draft)
        preview = self.request("POST", base + "/preview", body)
        self.assertFalse(preview["applied"])
        self.assertGreater(preview["counts"]["removed"], 0)
        self.assertEqual(self.get(base), current)
        foreign = self.get("/S2/organization/users", role="manager")[0]
        self.reject("PUT", base + "/draft", {**body, "userIds": [foreign["id"]]}, 404, base)
        saved = self.revise(base + "/draft", body, base)
        self.fields(saved, applied=False, draft=draft, baseline=current["baseline"])
        self.assertEqual(saved["preview"], {**preview, "version": saved["version"]})
        self.assertEqual(self.get(base), saved)
        self.assertEqual(self.get(""), stations)
        self.get("/S2/organization", status=403)
        return dict(version=saved["version"], applied=saved["applied"], changes=preview["counts"])

    @isolated("terminals")
    def test_terminals_confirmation_and_filtered_csv(self, base):
        body = dict(code="demo-921", name='=虚构终端,"示例"', taskType="inspection", note="虚构内部备注")
        item = self.request("POST", base, body)
        self.fields(item, code="DEMO-921", status="disabled", version=1)
        detail = base + "/" + item["id"]
        self.get(detail.replace("/S1/", "/S2/"), role="manager", status=404)
        self.reject("POST", base, {**body, "code": item["code"]}, 400, base)
        change = dict(status="enabled", version=item["version"], confirmed=True)
        self.reject("PUT", detail + "/status", {**change, "confirmed": False}, 400, detail)
        saved = self.revise(detail + "/status", change, detail)
        self.fields(saved, status="enabled", name=body["name"])
        query = "?code=demo-921&status=enabled&taskType=inspection"
        self.assertEqual([r["id"] for r in self.get(base + query)], [saved["id"]])
        data = self.get(base + "/export" + query, role="manager", mime="text/csv")
        header, row = list(csv.reader(io.StringIO(data)))
        self.assertEqual(len(row), len(header))
        self.assertEqual(row[0], "S1")
        self.assertEqual(row[2:7], [saved["code"], "'" + saved["name"], "巡检任务", "启用", "2"])
        self.assertNotIn(body["note"], data)
        self.assertEqual(self.get(detail), saved)
        return dict(status=saved["status"], version=saved["version"], csvRows=1)

    @isolated("assessments")
    def test_assessments_integer_amount_and_confirmation(self, base):
        initial = self.get(base)
        item = initial["items"][0]
        body = dict(month=initial["month"], itemId=item["id"], value=3, amountFen=12345,
                    kind="penalty", note="虚构登记")
        self.reject("POST", base, {**body, "amountFen": 123.45}, 400, base)
        self.reject("POST", base, body, 403, base, "reviewer")
        record = self.request("POST", base, body)
        self.fields(record, status="pending", itemName=item["name"], version=1)
        detail = base + "/" + record["id"]
        self.get(detail.replace("/S1/", "/S2/"), role="manager", status=404)
        confirm = dict(version=record["version"], note="虚构复核确认")
        saved = self.revise(detail + "/confirm", confirm, detail, method="POST", role="reviewer")
        self.fields(saved, status="confirmed", amountFen=body["amountFen"])
        self.assertEqual([(e["action"], e["role"], e["version"]) for e in saved["history"]],
                         [("register", "operator", 1), ("confirm", "reviewer", 2)])
        self.reject("POST", detail + "/confirm", {**confirm, "version": saved["version"]},
                    409, detail, "reviewer")
        filtered = self.get(base + "?status=confirmed")["records"]
        self.assertIn(saved["id"], [r["id"] for r in filtered])
        self.fields(self.get(base), penaltyFen=initial["penaltyFen"] + body["amountFen"],
                    rewardFen=initial["rewardFen"])
        return dict(amountFen=saved["amountFen"], status=saved["status"], version=saved["version"])

    @isolated("tickets")
    def test_tickets_read_only_pdf_and_pages(self, base):
        rows = self.get(base + "?month=2026-11&type=work")
        self.assertEqual({r["type"] for r in rows}, {"work"})
        detail = base + "/" + rows[0]["id"]
        record = self.get(detail)
        self.fields(record, **rows[0])
        self.reject("PUT", detail, dict(title="虚构变更"), 403, detail)
        info = record["attachment"]
        url = detail + "/attachments/" + info["id"]
        self.get(url.replace("/S1/", "/S2/"), role="manager", status=404)
        self.get(url.replace("/S1/", "/S2/"), status=403)
        # 完整附件是二进制，不能经过通用 JSON 客户端的 UTF-8 解码。
        with closing(HTTPConnection(test_http.HOST, self.port, timeout=5)) as client:
            client.request("GET", "/api/stations" + url, headers={"X-Demo-Role": "reviewer"})
            response = client.getresponse()
            self.statuses.append(response.status)
            payload = response.read()
        self.assertEqual(response.status, 200)
        self.assertEqual(response.headers.get_content_type(), "application/pdf")
        self.assertEqual(response.headers.get_content_disposition(), "attachment")
        self.assertEqual(response.headers.get_filename(), info["filename"])
        self.assertEqual(len(payload), int(response.headers["Content-Length"]))
        self.assertTrue(payload.startswith(b"%PDF-") and payload.rstrip().endswith(b"%%EOF"))
        count = len(re.findall(rb"/Type\s*/Page\b", payload))
        self.assertGreater(count, 1)
        self.assertEqual(count, info["pageCount"])
        pages = set()
        for number in range(1, count + 1):
            page = self.get(f"{url}/pages/{number}")
            self.fields(page, page=number, pageCount=count)
            pdf = base64.b64decode(page["pdfBase64"], validate=True)
            self.assertTrue(pdf.startswith(b"%PDF-"))
            self.assertEqual(len(re.findall(rb"/Type\s*/Page\b", pdf)), 1)
            pages.add(pdf)
        self.assertEqual(len(pages), count)
        self.get(f"{url}/pages/{count + 1}", status=404)
        self.assertEqual(self.get(detail), record)
        return dict(pages=count, bytes=len(payload))

    @isolated("metering")
    def test_metering_generation_and_independent_readings(self, base):
        original = self.get(base)
        metrics = original["metrics"]
        energy = self.get("/S1/energy")
        self.fields(metrics["generation"], planKwh=energy["planKwh"], actualKwh=energy["actualKwh"])
        day = next(row for row in original["days"] if row["auxiliaryKwh"] is None)
        self.assertTrue(any(row["importKwh"] == 0 for row in original["days"]))
        self.assertEqual(metrics["import"]["dayCount"], len(original["days"]))
        change = dict(kwh=day["generationKwh"] + 7, version=day["generationVersion"],
                      reason="虚构发电复核")
        corrected = self.request("PUT", "/S1/energy/" + day["date"], change)
        after = self.get(base)
        self.assertEqual(after["metrics"]["generation"]["actualKwh"], corrected["actualKwh"])
        for kind in ("export", "import", "auxiliary"):
            self.assertEqual(after["metrics"][kind], metrics[kind])

        path = base + "/daily/" + day["date"]
        body = dict(version=day["version"], auxiliaryKwh=0, exportKwh=day["exportKwh"] + 11,
                    reason="虚构独立读数")
        self.reject("PUT", path, {**body, "generationKwh": 10}, 400, base)
        saved = self.revise(path, body, path + "/history")
        history = self.get(path + "/history")
        self.assertEqual(len(history), 1)
        self.assertIsNone(history[0]["before"]["auxiliaryKwh"])
        self.fields(history[0]["after"], auxiliaryKwh=0, exportKwh=body["exportKwh"])
        self.fields(history[0], version=saved["version"], role="operator", reason=body["reason"])
        target = base + "/plans/" + original["month"]
        plan = dict(version=original["exportPlanVersion"], kwh=0, reason="虚构零上网计划")
        self.revise(target, plan, target + "/history")
        monthly = self.get(base)["metrics"]
        self.fields(monthly["export"], actualKwh=metrics["export"]["actualKwh"] + 11,
                    planKwh=0, completionRate=None)
        self.fields(monthly["auxiliary"], actualKwh=metrics["auxiliary"]["actualKwh"],
                    dayCount=metrics["auxiliary"]["dayCount"] + 1)
        self.assertEqual(monthly["import"], metrics["import"])
        self.assertEqual(self.get("/S1/energy"), corrected)
        annual = self.get(base + "/annual?year=2026&startMonth=11&endMonth=11")
        self.assertEqual(annual["total"]["metrics"], monthly)
        self.assertIsNone(self.get(base + "?month=2027-01")["metrics"]["export"]["planKwh"])
        return dict(generationKwh=monthly["generation"]["actualKwh"], export=monthly["export"],
                    auxiliaryDays=monthly["auxiliary"]["dayCount"])

    @isolated("standards")
    def test_standards_preserve_bound_versions_and_existing_tasks(self, base):
        plan_id = self.get("/S1/plans")[0]["id"]
        task = self.request("POST", "/S1/tasks", dict(planId=plan_id))
        plan_url = base + "/plans/" + plan_id
        plan = self.get(plan_url)
        standard = plan["standards"][0]
        path = base + "/" + standard["id"]
        self.get(path.replace("/S1/", "/S2/"), role="manager", status=404)
        fields = ("name", "deviceType", "inspectionType", "sortOrder", "version", "items")
        body = {key: standard[key] for key in fields}
        body.update(name="虚构修订资料标准", reason="虚构调整")
        invalid = {**body["items"][0], "inputType": "choice", "options": ["重复", "重复"]}
        self.reject("PUT", path, {**body, "items": [invalid]}, 400, path + "/history")
        updated = self.revise(path, body, path + "/history")
        self.assertEqual(self.get(path + "/history"), [updated, standard])
        self.assertEqual(self.get(plan_url), plan)
        ref = dict(id=updated["id"], version=updated["version"])
        binding = {k: plan[k] for k in ("version", "workPlan", "cycle", "enabled")}
        binding.update(bindings=[ref], reason="虚构更新引用")
        self.revise(plan_url, binding)
        self.assertEqual(self.get(plan_url)["standards"], [updated])
        self.assertEqual(self.get(plan_url + "?version=" + str(plan["version"])), plan)
        self.assertEqual(self.get("/S1/tasks"), [task])
        plans = self.get(base + "/plans")["items"]
        self.fields(next(p for p in plans if p["id"] == plan_id), taskCount=1, executedCount=0)
        return dict(boundVersion=updated["version"], priorVersion=standard["version"])

    @isolated("knowledge", "/shares")
    def test_knowledge_batch_sharing_is_atomic(self, base):
        shares = base + "/shares"
        defects = "/S1/defects"
        device = self.get("/S1/devices")[0]["id"]
        category = self.get(base + "/categories?deviceId=" + device)[0]
        records = []
        for index in (1, 2):
            defect = self.request("POST", defects, dict(deviceId=device, categoryId=category["id"],
                                                        description=f"虚构联查知识样例 {index}"))
            path = f"{defects}/{defect['id']}/actions"
            pending = dict(shared=True, items=[dict(id=defect["id"], version=0)])
            self.reject("POST", shares, pending, 409, shares)
            submit = dict(action="submit", version=defect["version"], note="虚构处理记录")
            submitted = self.request("POST", path, submit)
            archive = dict(action="archive", version=submitted["version"])
            records.append(self.request("POST", path, archive, role="reviewer"))
        refs = [dict(id=r["id"], version=0) for r in records]
        publish = dict(shared=True, items=refs)
        for actor in ("manager", "reviewer"):
            self.reject("POST", shares, publish, 403, shares, actor)
        self.reject("POST", "/S2/knowledge/shares", publish, 403, shares)
        foreign = self.get("/S2/knowledge", role="manager")[0]
        mixed = [refs[0], dict(id=foreign["id"], version=foreign["version"])]
        self.reject("POST", shares, dict(shared=True, items=mixed), 404, shares)
        result = self.request("POST", shares, publish)
        versions = [dict(id=r["id"], version=1) for r in records]
        self.assertCountEqual(result["items"], versions)
        query = "?" + urlencode(dict(categoryId=category["id"], keyword="联查知识样例"))
        self.assertCountEqual([c["id"] for c in self.get(base + query)], [r["id"] for r in records])
        self.reject("POST", shares, dict(shared=False, items=[versions[0], refs[1]]), 409, shares)
        cancel = self.request("POST", shares, dict(shared=False, items=versions[:1]))
        self.fields(cancel["items"][0], id=refs[0]["id"], version=2)
        self.get(base + "/" + records[0]["id"], status=404)
        self.assertEqual([c["id"] for c in self.get(base + query)], [records[1]["id"]])
        for record in records:
            self.assertEqual(self.get(defects + "/" + record["id"]), record)
        return dict(published=len(versions), withdrawn=len(cancel["items"]))

    @isolated("training", "/records?month=2026-11")
    def test_training_attendance_and_attachments(self, base):
        path = base + "/records"
        before = self.get(path + "?month=2026-11")
        body = dict(date="2026-11-09", project="虚构项目组", title="虚构培训联查",
                    owner="虚构讲师", content="虚构档案说明", attendees=0)
        self.reject("POST", path, dict(**body, assessment="虚构提前评价"), 400, path)
        record = self.request("POST", path, body)
        self.fields(record, status="planned", version=1)
        detail = path + "/" + record["id"]
        self.get(detail.replace("/S1/", "/S2/"), role="manager", status=404)
        change = {**body, "attendees": 6, "assessment": "虚构评价", "version": record["version"]}
        saved = self.revise(detail, change)
        self.fields(saved, status="evaluated", attendees=6)
        info = self.get(detail, role="reviewer")
        self.fields(info, **saved)
        files = {a["mime"]: base64.b64decode(a["base64"], validate=True) for a in info["attachments"]}
        self.assertIn(b"<svg", files["image/svg+xml"])
        self.assertTrue(files["application/pdf"].startswith(b"%PDF-"))
        monthly = self.get(path + "?month=2026-11")
        self.assertEqual(monthly["attendees"], before["attendees"] + 6)
        self.assertIn(saved, monthly["records"])
        return dict(version=saved["version"], attachments=sorted(files), attendees=saved["attendees"])

    @isolated("training", "/certificates?asOf=2026-11-01")
    def test_training_certificate_deadlines(self, base):
        path = base + "/certificates"
        body = dict(personId="DEMO-961", person="虚构人员甲", department="虚构部门",
                    project="虚构项目", category="虚构类别", number="DEMO-961-A", reviewDate="2026-11-08")
        cert = self.request("POST", path, body)
        detail = path + "/" + cert["id"]
        self.reject("POST", path, body, 400, path)
        query = path + "?person=DEMO-961&asOf=2026-11-01"
        due = self.get(query)
        self.fields(due["summary"], total=1, people=1, urgent=1, due=1)
        self.fields(due["certificates"][0], id=cert["id"], daysToReview=7, status="due")
        self.request("POST", path, {**body, "number": "DEMO-961-B", "reviewDate": "2026-10-31"})
        change = {**body, "version": cert["version"], "reviewDate": "2026-12-02"}
        self.revise(detail, change)
        after = self.get(query)
        self.fields(after["summary"], total=2, people=1, urgent=0, valid=1, expired=1, due=0)
        for group in ("byPerson", "byDepartment", "byCategory"):
            self.assertEqual(len(after[group]), 1)
            self.fields(after[group][0], **after["summary"])
        return dict(asOf=after["asOf"], summary=after["summary"])

    @isolated("equipment", "/tools")
    def test_equipment_review_dates_keep_history(self, base):
        path = base + "/tools"
        body = dict(project="虚构项目", name="虚构工器具", code="DEMO-906", status="stored",
                    cycleMonths=1, lastCheckDate="2024-01-31")
        item = self.request("POST", path, body)
        self.fields(item, nextCheckDate="2024-02-29", version=1)
        detail = path + "/" + item["id"]
        self.reject("PUT", detail, dict(version=item["version"], cycleMonths=0), 400, detail)
        saved = self.revise(detail, dict(version=item["version"], cycleMonths=13))
        self.fields(saved, nextCheckDate="2025-02-28")
        cleared = self.revise(detail, dict(version=saved["version"], lastCheckDate=None))
        self.fields(cleared, nextCheckDate=None, dueStatus="missing", daysRemaining=None)
        dates = [h["nextCheckDate"] for h in cleared["history"]]
        self.assertEqual(dates, ["2024-02-29", "2025-02-28", None])
        matches = self.get(path + "?dueStatus=missing&q=DEMO-906")["items"]
        self.assertEqual([m["id"] for m in matches], [item["id"]])
        return dict(version=cleared["version"], dates=dates)

    @isolated("equipment", "/events")
    def test_equipment_event_review(self, base):
        path = base + "/events"
        event = self.get(path + "?status=submitted")["items"][0]
        detail = path + "/" + event["id"]
        self.get(detail.replace("/S1/", "/S2/"), role="manager", status=404)
        early = dict(action="close", version=event["version"], note="虚构提前结案")
        self.reject("POST", detail + "/actions", early, 409, detail, "reviewer")
        for action, role, status in (("return", "reviewer", "returned"),
                                     ("submit", "operator", "submitted"),
                                     ("evaluate", "reviewer", "evaluated"),
                                     ("close", "reviewer", "closed")):
            body = dict(action=action, version=event["version"], note="虚构跟踪记录")
            event = self.revise(detail + "/actions", body, detail, method="POST", role=role)
            self.fields(event, status=status)
            self.fields(event["history"][-1], action=action, role=role, version=event["version"])
        self.assertEqual(event["completedAt"], event["history"][-1]["at"])
        self.assertEqual(self.get(detail)["actions"], [])
        return dict(status=event["status"], version=event["version"])

    @isolated("checklists")
    def test_checklist_template_snapshot_and_final_lock(self, base):
        reports = base + "/reports"
        form = self.get(base + "/form?month=2026-11")
        self.fields(form, status="pending", version=0)
        item = form["items"][0]
        answer = dict(id=item["id"], result="issue", note="虚构缺页")
        save = dict(month=form["month"], templateVersion=form["templateVersion"],
                    action="save", answers=[answer])
        draft = self.request("POST", reports, save)
        detail = reports + "/" + draft["id"]
        self.fields(draft, status="draft", version=1, issues=1, filled=1)
        self.reject("POST", reports, save, 409, detail)
        self.get(detail.replace("/S1/", "/S2/"), role="manager", status=404)
        items = base + "/items"
        change = dict(name="虚构更新项目", categoryId=item["categoryId"],
                      version=item["version"], enabled=False)
        self.revise(items + "/" + item["id"], change, items)
        next_form = base + "/form?month=2026-12"
        self.assertNotIn(item["id"], [i["id"] for i in self.get(next_form)["items"]])
        self.reject("POST", reports, {**save, "month": "2026-12"}, 409, next_form)
        self.assertEqual(self.get(detail), draft)
        submit = dict(version=draft["version"], action="submit", answers=[])
        self.reject("PUT", detail, submit, 400, detail)
        submit["answers"] = [dict(id=i["id"], result="ok", note="") for i in form["items"][1:]]
        saved = self.revise(detail, submit)
        self.fields(saved, status="submitted", filled=form["total"], issues=1,
                    templateVersion=form["templateVersion"])
        self.fields(saved["items"][0], name=item["name"], **answer)
        self.reject("PUT", detail, dict(version=saved["version"], action="save", answers=[answer]),
                    409, detail)
        self.stop_server(self.server)
        self.start_server()
        self.assertEqual(self.get(base + "/form?month=2026-11"), saved)
        return dict(status=saved["status"], filled=saved["filled"], issues=saved["issues"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
