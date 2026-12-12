"""在独立 HTTP 服务核对虚构安全检查和隐患修订、历史、周月报及导出。"""
import csv
import io
import json
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from datetime import datetime, timedelta
from http.client import HTTPConnection
from threading import Barrier
from urllib.parse import urlencode

if __package__:
    from . import test_safety_overview as reports
else:
    import test_safety_overview as reports

ROOT = "/stations/S1/safety"
OTHER = "/stations/S2/safety"
CHECKS = ROOT + "/inspections"
HAZARDS = ROOT + "/hazards"
PROJECT = "虚构资料复核部"
PLAN = dict(project="虚构资料登记部", unit="虚构甲组", content="虚构目录检查",
            plannedDate="2024-12-29")
CHECKED = "2025-01-02"


def detail(item):
    return (CHECKS if "plannedDate" in item else HAZARDS) + "/" + item["id"]


class SafetyChangesTest(unittest.TestCase):
    setUp = reports.SafetyAccountTest.setUp
    service = reports.SafetyAccountTest.service

    def exchange(self, role, method, path, body):
        headers = dict(self.headers[role]) if role else {}
        if body is not None:
            headers["Content-Type"] = "application/json"
            body = json.dumps(body, ensure_ascii=False).encode()
        with closing(HTTPConnection("127.0.0.1", self.port, timeout=5)) as client:
            client.request(method, "/api" + path, body, headers)
            response = client.getresponse()
            data = response.read().decode("utf-8-sig")
            mime = response.headers.get_content_type()
        if response.status == 200 and path.startswith(ROOT + "/export?"):
            self.assertEqual(mime, "text/csv")
            return response.status, list(csv.DictReader(io.StringIO(data, newline="")))
        self.assertEqual(mime, "application/json")
        data = json.loads(data)
        if response.status >= 400:
            self.assertTrue(isinstance(data.get("error"), str) and data["error"].strip(), path)
        return response.status, data

    def request(self, role, path, body=None, status=200, *, method=None):
        method = method or ("POST" if body is not None else "GET")
        code, data = self.exchange(role, method, path, body)
        self.assertEqual(code, status, (method, path))
        return data

    def read(self, path, **filters):
        return self.request("reviewer", path + ("?" + urlencode(filters) if filters else ""))

    def action(self, item, action, note, status=200, **fields):
        role = "reviewer" if action in ("return", "archive") else "operator"
        body = dict(action=action, version=item["version"], note=note, **fields)
        result = self.request(role, detail(item) + "/actions", body, status)
        if status == 200:
            self.assertEqual(result["version"], item["version"] + 1)
            self.assertEqual(result["history"][:-1], item["history"])
            event = result["history"][-1]
            self.assertEqual((event["action"], event["role"], event["note"]), (action, role, note))
        return result

    def change(self, item, reason, **changes):
        body = dict(version=item["version"], reason=reason, **changes)
        path = detail(item)
        saved = self.request("operator", path, body, method="PUT")
        self.request("operator", path, body, 409, method="PUT")
        if "plannedDate" in item:
            action, keys = "revise", ("project", "unit", "content", "plannedDate", "inspector")
        else:
            action, keys = "reassign", ("owner", "dueDate")
        before = {k: item.get(k, "") for k in keys}
        after = dict(before, **changes)
        at = saved["history"][-1]["at"]
        self.assertEqual(datetime.fromisoformat(at).utcoffset(), timedelta(hours=8))
        event = dict(action=action, role="operator", note=reason.strip(), at=at,
                     version=item["version"] + 1, before=before, after=after)
        expected = dict(item, **after, version=event["version"], history=[*item["history"], event])
        self.assertEqual(saved, expected)
        self.assertEqual(self.read(path), expected)
        return saved

    def rejected_changes(self, item, demo, **changes):
        path = detail(item)
        body = dict(version=item["version"], reason="虚构变更", **changes)
        other = path.replace(ROOT, OTHER)
        self.request("reviewer", path, body, 403, method="PUT")
        self.request("manager", path, body, 403, method="PUT")
        self.request("operator", other, body, 403, method="PUT")
        self.request("manager", other, status=404)
        self.request("operator", path + "-missing", body, 404, method="PUT")
        if not demo:
            self.request("manager", path, status=403)
        for bad in (dict(reason=" "), dict(version=True), dict(status="archived")):
            self.request("operator", path, dict(body, **bad), 400, method="PUT")
        self.assertEqual(self.read(path), item)

    def frozen(self, item, **changes):
        body = dict(version=item["version"], reason="虚构调整", **changes)
        self.request("operator", detail(item), body, 409, method="PUT")
        self.assertEqual(self.read(detail(item)), item)

    def revised_inspection(self, demo):
        original = self.request("operator", CHECKS, PLAN)
        self.assertNotIn("inspector", original)
        self.assertEqual(self.read(CHECKS, project=PLAN["project"], week="2024-W52"), [original])
        self.rejected_changes(original, demo, inspector="虚构检查员甲")
        changed = self.change(original, "  虚构计划移交  ", project=PROJECT, inspector="虚构检查员甲",
                              unit="虚构乙组", content="虚构清册核对", plannedDate="2024-12-31")
        plan = self.change(changed, "虚构人员调整", inspector="虚构检查员乙")
        self.assertEqual(self.read(CHECKS, project=PLAN["project"]), [])
        self.assertEqual(self.read(CHECKS, project=PROJECT, q="虚构检查员甲"), [])
        self.assertEqual(self.read(CHECKS, project=PROJECT, q="虚构检查员乙", week="2025-W01"), [plan])
        self.assertEqual(self.read(ROOT + "/stats", project=PROJECT, week="2025-W01")["inspectionCount"], 0)
        self.action(changed, "execute", "旧计划", 409, checkedDate=CHECKED)
        checked = self.action(plan, "execute", "虚构资料需补录", checkedDate=CHECKED)
        self.assertEqual((checked["status"], checked["inspector"]), ("executed", "虚构检查员乙"))
        self.assertEqual(self.read(CHECKS, project=PROJECT, month="2024-12"), [])
        self.assertEqual(self.read(CHECKS, project=PROJECT, month="2025-01"), [checked])
        self.assertEqual(self.read(ROOT + "/stats", project=PLAN["project"], week="2025-W01")["inspectionCount"], 0)
        self.frozen(checked, inspector="虚构丙")
        return checked

    def linked_hazard(self, checked, demo):
        fields = dict(inspectionId=checked["id"], location="虚构资料区", description="虚构附件缺页",
                      owner="虚构初始组", dueDate="2025-01-08")
        hazard = self.request("operator", HAZARDS, fields)
        self.assertEqual((hazard["project"], hazard["foundDate"]), (PROJECT, CHECKED))
        self.rejected_changes(hazard, demo, owner="虚构经办组")
        for bad in (dict(dueDate="2025-01-01"), dict(inspectionId=""), dict(owner=" ")):
            body = dict(version=1, reason="虚构错误输入", **bad)
            self.request("operator", detail(hazard), body, 400, method="PUT")
        reassigned = self.change(hazard, "虚构责任转交", owner="虚构经办组", dueDate="2025-02-03")
        self.assertEqual(self.read(HAZARDS, project=PROJECT, q=fields["owner"]), [])
        self.assertEqual(self.read(HAZARDS, inspectionId=checked["id"], month="2025-01"), [reassigned])
        self.assertEqual(self.read(HAZARDS, project=PROJECT, month="2025-02"), [])
        self.action(hazard, "submit", "虚构旧版反馈", 409)
        first = self.action(reassigned, "submit", "虚构首份补录")
        self.frozen(first, owner="虚构代办组")
        returned = self.action(first, "return", "虚构退回意见")
        extended = self.change(returned, "虚构延期", dueDate="2025-03-03")
        moved = self.change(extended, "虚构换组", owner="虚构复查组")
        self.assertEqual((moved["status"], moved["rectification"]), ("returned", "虚构首份补录"))
        self.assertEqual(self.read(HAZARDS, status="returned", q="虚构复查组"), [moved])
        self.action(checked, "archive", "仍待补录", 409)
        return moved

    def audit_period(self, period, check, hazard):
        kind, start, end = reports.period_bounds(period)
        query = {kind: period, "project": PROJECT}
        expected = {key: [] for key in reports.METRICS}
        # 跨年周包含实际检查和发现日。改派及期限所在月份不产生新的检查或发现。
        if start <= CHECKED <= end:
            expected["inspectionCount"].append((check["id"], CHECKED, check["version"]))
            expected["hazardCount"].append((hazard["id"], CHECKED, hazard["version"]))
        closed = reports.local_day(hazard["archivedAt"]) if hazard["archivedAt"] else None
        balance = (hazard["id"], CHECKED, hazard["version"])
        if CHECKED < start and (not closed or closed >= start):
            expected["openAtStart"].append(balance)
        if CHECKED <= end and (not closed or closed > end):
            expected["openAtEnd"].append(balance)
        # 事先按本例固定序号。两次整改之间有退回和两次改派，明细应为第 3、7 版。
        for version, metric in [(3, "submissionCount"), (4, "returnCount"),
                                (7, "submissionCount"), (8, "closedCount")]:
            if version <= hazard["version"]:
                day = reports.local_day(hazard["history"][version - 1]["at"])
                if start <= day <= end:
                    expected[metric].append((hazard["id"], day, version))

        totals = self.read(ROOT + "/stats", **query)
        self.assertEqual((totals["period"], totals["startDate"], totals["endDate"]), (period, start, end))
        sheet = self.read(ROOT + "/export", **query)
        for metric, rows in expected.items():
            self.assertEqual(totals[metric], len(rows), (period, metric))
            details = self.read(ROOT + "/stats/details", metric=metric, **query)
            self.assertCountEqual([(d["id"], d["date"], d["version"]) for d in details], rows)
            exported = [r for r in sheet if r["指标"] == reports.METRICS[metric]]
            self.assertEqual([int(r["数量"]) for r in exported if r["行类型"] == "汇总"], [len(rows)])
            self.assertCountEqual([(r["编号"], r["业务日期"], int(r["版本"])) for r in exported
                                   if r["行类型"] == "明细"], rows)
        self.assertEqual(totals["openAtStart"] + totals["hazardCount"] - totals["closedCount"],
                         totals["openAtEnd"])

    def audit(self, check, hazard):
        periods = reports.periods_for(e["at"] for e in hazard["history"])
        for period in sorted(periods | {"2024-12", "2025-W01", "2025-01", "2025-02"}):
            with self.subTest(period=period, version=hazard["version"]):
                self.audit_period(period, check, hazard)

    def test_changes_follow_actual_dates_and_preserve_report_versions(self):
        for demo in (True, False):
            with self.subTest(demo=demo):
                with self.service(demo=demo):
                    checked = self.revised_inspection(demo)
                    moved = self.linked_hazard(checked, demo)
                    self.assertEqual([e["action"] for e in moved["history"]],
                                     ["register", "reassign", "submit", "return", "reassign", "reassign"])
                    self.audit(checked, moved)

                with self.service(demo=demo):
                    self.assertEqual(self.read(detail(checked)), checked)
                    self.assertEqual(self.read(detail(moved)), moved)
                    again = self.action(moved, "submit", "虚构补齐附件")
                    self.assertEqual(again["rectification"], "虚构补齐附件")
                    closed = self.action(again, "archive", "虚构验收完成")
                    archived = self.action(checked, "archive", "虚构检查完成")
                    self.assertEqual((closed["status"], closed["version"]), ("archived", 8))
                    self.assertEqual((archived["status"], archived["version"]), ("archived", 5))
                    self.frozen(closed, owner="虚构代办组", dueDate="2025-04-01")
                    self.frozen(archived, plannedDate="2025-01-31")
                    self.assertEqual(self.read(HAZARDS, inspectionId=checked["id"]), [closed])
                    self.audit(archived, closed)

    def race(self, item, changes, action):
        # 用户确认变更的同时，另一端已用同一版本提交业务动作。只能有一方落库。
        ready = Barrier(2, timeout=5)
        path = detail(item)

        def write(method, url, fields):
            ready.wait()
            return self.exchange("operator", method, url, dict(fields, version=item["version"]))

        with ThreadPoolExecutor(max_workers=2) as pool:
            edit = pool.submit(write, "PUT", path, dict(changes, reason="虚构同时变更"))
            advance = pool.submit(write, "POST", path + "/actions", action)
            (edit_code, edited), (action_code, advanced) = edit.result(), advance.result()
        self.assertCountEqual([edit_code, action_code], [200, 409])
        saved = self.read(path)
        self.assertEqual(saved["version"], item["version"] + 1)
        self.assertEqual(saved["history"][:-1], item["history"])
        if edit_code == 200:
            self.assertEqual(saved, edited)
            self.assertEqual(saved["status"], item["status"])
            self.assertEqual({k: saved[k] for k in changes}, changes)
            self.assertEqual(saved["history"][-1]["action"], "revise" if "plannedDate" in item else "reassign")
            for key in ("result", "checkedDate", "rectification"):
                self.assertEqual(saved.get(key), item.get(key))
        else:
            self.assertEqual(saved, advanced)
            self.assertEqual(saved["history"][-1]["action"], action["action"])
            self.assertEqual({k: saved[k] for k in changes}, {k: item[k] for k in changes})
            if action["action"] == "execute":
                self.assertEqual((saved["status"], saved["result"], saved["checkedDate"]),
                                 ("executed", action["note"], CHECKED))
            else:
                self.assertEqual((saved["status"], saved["rectification"]), ("submitted", action["note"]))
        return saved

    def test_legacy_history_and_concurrent_workflow_actions(self):
        for demo in (True, False):
            with self.subTest(demo=demo):
                with self.service(demo=demo):
                    # 初始样例沿用没有变更快照的原始时间线，二站已有完整的整改和销号历史。
                    other = {kind: self.request("manager", OTHER + "/" + kind)
                             for kind in ("inspections", "hazards")}
                    for kind, rows in other.items():
                        self.assertTrue(rows)
                        path = ROOT + "/" + kind + "/" + rows[0]["id"]
                        field = "inspector" if kind == "inspections" else "owner"
                        body = {"version": rows[0]["version"], "reason": "虚构跨站变更", field: "虚构代办"}
                        self.request("operator", path, body, 404, method="PUT")
                        self.request("manager", path.replace(ROOT, OTHER), body, 403, method="PUT")

                    original = self.read(HAZARDS + "/S1-H1")
                    self.assertEqual(original["status"], "registered")
                    self.assertNotIn("version", original["history"][0])
                    self.assertNotIn("before", original["history"][0])
                    before = self.read(ROOT + "/stats", month=original["foundDate"][:7])
                    assigned = self.change(original, "虚构存量移交", owner="虚构接收组")
                    self.assertEqual(self.read(ROOT + "/stats", month=original["foundDate"][:7]), before)
                    hazard = self.race(assigned, dict(dueDate="2026-12-31"),
                                       dict(action="submit", note="虚构整改反馈"))
                    plan = self.request("operator", CHECKS, dict(PLAN, inspector="虚构检查员甲"))
                    check = self.race(plan, dict(inspector="虚构检查员乙"),
                                      dict(action="execute", checkedDate=CHECKED, note="虚构检查反馈"))

                with self.service(demo=demo):
                    self.assertEqual(self.read(detail(hazard)), hazard)
                    self.assertEqual(self.read(detail(check)), check)
                    for kind, rows in other.items():
                        self.assertEqual(self.request("manager", OTHER + "/" + kind), rows)


if __name__ == "__main__":
    unittest.main(verbosity=2)
