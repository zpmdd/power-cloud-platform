"""电力云平台业务模块的 HTTP 联动回归。操作角色和所有业务数据均为虚构样例。"""

import unittest
from collections import Counter
from urllib.parse import urlencode

if __package__:
    from . import test_http
else:
    import test_http


class ModuleTest(unittest.TestCase):
    # 共享首批用例的进程、HTTP 客户端和证据格式，避免继承并重复执行其测试。
    setUp = test_http.ApiTest.setUp
    start_server = test_http.ApiTest.start_server
    stop_server = staticmethod(test_http.ApiTest.stop_server)
    request = test_http.ApiTest.request
    get = test_http.ApiTest.get
    check_time = test_http.ApiTest.check_time
    evidence = test_http.ApiTest.evidence

    def restart(self):
        self.stop_server(self.server)
        self.start_server()

    def fields(self, record, **expected):
        self.assertEqual({key: record[key] for key in expected}, expected)

    def post(self, path, body, **options):
        return self.request("POST", path, body, **options)

    def create(self, path, body, status, action):
        before = self.get(path)
        for role in ("reviewer", "manager"):
            self.post(path, body, role=role, status=403)
        self.post(path.replace("/S1/", "/S2/"), body, status=403)
        self.assertEqual(self.get(path), before)
        record = self.post(path, body)
        self.fields(record, stationId="S1", status=status, version=1)
        self.assertEqual(len(record["history"]), 1)
        self.fields(record["history"][0], action=action, role="operator")
        self.check_time(record["history"][0]["at"])
        self.get(path.replace("/S1/", "/S2/") + "/" + record["id"], role="manager", status=404)
        return record

    def advance(self, path, record, action, status, note, **extra):
        url = path + "/" + record["id"] + "/actions"
        role = "reviewer" if action in ("return", "archive") else "operator"
        other = "operator" if role == "reviewer" else "reviewer"
        version = record["version"]
        body = dict(action=action, version=version, note=note, **extra)
        self.post(url, body, role=other, status=403)
        self.post(url, {**body, "version": version - 1}, role=role, status=409)
        updated = self.post(url, body, role=role)
        self.fields(updated, id=record["id"], status=status, version=version + 1)
        self.assertEqual(updated["history"][:-1], record["history"])
        event = updated["history"][-1]
        self.fields(event, role=role, action=action, note=note)
        self.check_time(event["at"])
        return updated

    def review(self, path, record, first=None, revised=None):
        """三类审核都校验退回重提、归档不可改，以及拒绝操作不追加历史。"""
        detail = path + "/" + record["id"]
        actions = detail + "/actions"
        submitted = self.advance(path, record, "submit", "submitted", "虚构初报", **(first or {}))
        reject = dict(action="return", version=submitted["version"], note=" ")
        self.post(actions, reject, role="reviewer", status=400)
        if first:
            self.post(actions, {**reject, **first, "note": "虚构改填"}, role="reviewer", status=400)
        returned = self.advance(path, submitted, "return", "returned", "虚构补充要求")
        self.post(actions, dict(action="archive", version=returned["version"]),
                  role="reviewer", status=409)
        final = self.advance(path, returned, "submit", "submitted", "虚构补报", **(revised or {}))
        archived = self.advance(path, final, "archive", "archived", "虚构复核通过")
        for action, role in (("submit", "operator"), ("return", "reviewer"), ("archive", "reviewer")):
            body = dict(action=action, version=archived["version"], note="虚构归档后变更")
            if action == "submit":
                body.update(revised or {})
            self.post(actions, body, role=role, status=409)
        self.assertEqual(self.get(detail, role="manager"), archived)
        return archived

    def test_station_access(self):
        endpoints = ("reports/annual", "defects/stats", "assets/stats",
                     "inspections/report", "safety/stats", "production")
        for endpoint in endpoints:
            path = "/S2/" + endpoint
            for role in ("operator", "reviewer"):
                self.get(path, role=role, status=403)
            self.assertEqual(self.get(path, role="manager")["stationId"], "S2")
            self.assertEqual(self.get("/S1/" + endpoint, role="reviewer")["stationId"], "S1")
        self.evidence(endpoints=endpoints)

    def test_reports_follow_daily_revision(self):
        path = "/S1/reports"
        self.get(path + "?month=2026-13", status=400)
        self.get(path + "/annual?year=2025&year=2026", status=400)
        self.post(path, {}, status=405)
        annual = self.get(path + "/annual?year=2026")
        other = self.get("/S2/reports/annual?year=2026", role="manager")
        day = self.get("/S1/energy?month=2026-11")["days"][0]
        body = dict(version=day["version"], kwh=day["kwh"] + 37, reason="虚构报表复核")
        self.request("PUT", "/S1/energy/" + day["date"], body)
        self.request("PUT", "/S1/energy/" + day["date"], {**body, "kwh": 0}, status=409)
        updated = self.get(path + "/annual?year=2026", role="manager")
        self.fields(updated, stationId="S1", year="2026")
        self.assertEqual(len(updated["months"]), 12)

        def summary(plan, actual, days):
            # 用整型运算将完成百分比四舍五入到小数点后两位。
            return dict(planKwh=plan, actualKwh=actual, dayCount=days,
                        hasPlan=plan > 0, hasData=days > 0,
                        deviationKwh=actual - plan if days else None,
                        completionRate=(actual * 10000 + plan // 2) // plan / 100 if plan else None)

        plan = actual = days = 0
        for n, row in enumerate(updated["months"], 1):
            month = f"2026-{n:02d}"
            energy = self.get("/S1/energy?month=" + month)
            value = sum(day["kwh"] for day in energy["days"])
            expected = summary(energy["planKwh"], value, len(energy["days"]))
            self.fields(self.get(path + "?month=" + month), stationId="S1", month=month, **expected)
            plan += energy["planKwh"]
            actual += value
            days += len(energy["days"])
            self.fields(row, month=month, cumulative=summary(plan, actual, days), **expected)
            previous = annual["months"][n - 1]["actualKwh"]
            self.assertEqual(row["actualKwh"] - previous, 37 if n == 11 else 0)
        self.assertEqual(updated["total"], summary(plan, actual, days))
        self.assertEqual(updated["total"]["planKwh"], annual["total"]["planKwh"])
        self.assertEqual(self.get("/S2/reports/annual?year=2026", role="manager"), other)
        self.assertEqual(self.get(path + "/annual?year=2027")["total"], summary(0, 0, 0))
        self.evidence(before=annual["total"]["actualKwh"], after=updated["total"])

    def test_reports_distinguish_zero_from_missing(self):
        energy = self.get("/S1/energy?month=2026-11")
        self.assertEqual(len(energy["days"]), 30)
        for day in energy["days"]:
            self.request("PUT", "/S1/energy/" + day["date"],
                         dict(kwh=0, version=day["version"], reason="虚构零电量样例"))
        zero = self.get("/S1/reports?month=2026-11")
        missing = self.get("/S1/reports?month=2026-09")
        self.fields(zero, actualKwh=0, dayCount=30, hasData=True, hasPlan=True,
                    completionRate=0, deviationKwh=-energy["planKwh"])
        self.fields(missing, actualKwh=0, dayCount=0, hasData=False, hasPlan=False,
                    completionRate=None, deviationKwh=None)
        self.evidence(zero=zero, missing=missing)

    def test_defects_link_equipment_and_audit(self):
        base = "/S1/defects"
        device = self.get("/S1/assets?status=warning")[0]
        initial = self.get(base + "/stats")
        other = self.get("/S2/defects", role="manager")
        choices = self.get(base + "/categories?deviceId=" + device["id"])
        self.assertEqual({c["deviceType"] for c in choices}, {device["type"]})
        category = choices[0]
        wrong = next(c for c in self.get(base + "/categories") if c["deviceType"] != device["type"])
        body = dict(deviceId=device["id"], categoryId=category["id"], level="major",
                    description="虚构联查记录", shutdown=False, lostKwh=0)
        self.post(base, {**body, "deviceId": other[0]["deviceId"]}, status=404)
        self.post(base, {**body, "categoryId": wrong["id"]}, status=400)
        self.post(base, {**body, "lostKwh": True}, status=400)
        self.assertEqual(self.get(base + "/stats"), initial)
        defect = self.create(base, body, "reported", "report")
        self.fields(defect, deviceName=device["name"], categoryName=category["name"], **body)
        query = "?" + urlencode(dict(keyword="联查", deviceId=device["id"], level="major",
                                     month=defect["reportedAt"][:7], categoryId=category["id"]))
        self.fields(self.get(base + "/stats" + query), total=1, open=1)
        closed = self.review(base, defect)
        self.assertEqual(closed["result"], "虚构补报")
        self.restart()
        history = self.get(f"{base}/{closed['id']}/history", role="reviewer")
        self.assertEqual(history, closed["history"])
        self.assertEqual([e["version"] for e in history], [1, 2, 3, 4, 5])
        self.assertEqual(self.get(base + query + "&status=archived"),
                         [{key: value for key, value in closed.items() if key != "history"}])
        stats = self.get(base + "/stats" + query)
        self.fields(stats, total=1, open=0, byCategory={category["id"]: 1}, byDeviceType={device["type"]: 1})
        self.assertEqual(stats["byStatus"]["archived"], 1)
        self.fields(self.get(base + "/stats"), total=initial["total"] + 1, open=initial["open"])
        self.assertEqual(self.get("/S2/defects", role="manager"), other)
        self.assertEqual(self.get("/S1/assets?status=warning")[0], device)
        self.evidence(device=device["id"], actions=[e["action"] for e in history], stats=stats)

    def test_assets_catalog_and_area_filters(self):
        base = "/S1/assets"
        items = self.get(base)
        devices = self.get("/S1/devices")
        self.assertCountEqual([a["id"] for a in items], [d["id"] for d in devices])
        for asset in items:
            self.fields(asset, **self.get("/S1/devices/" + asset["id"]))
        parts = self.get(base + "/components")
        stats = self.get(base + "/stats")
        self.fields(stats, total=len(devices), componentCount=len(parts),
                    byType=Counter(d["type"] for d in devices),
                    byStatus=Counter(d["status"] for d in devices),
                    byModel=Counter(a["model"] for a in items))
        types = self.get(base + "/types")
        self.assertEqual({t["type"]: t["deviceCount"] for t in types}, stats["byType"])
        models = self.get(base + "/models")
        self.assertEqual({m["model"]: m["deviceCount"] for m in models}, stats["byModel"])

        def check_area(area, parent=None):
            self.assertEqual(area["parentId"], parent)
            members = list(area["deviceIds"])
            for child in area["children"]:
                members.extend(check_area(child, area["id"]))
            self.assertEqual(area["deviceCount"], len(members))
            self.assertCountEqual(members, [a["id"] for a in items if area["id"] in a["areaPath"]])
            return members

        self.assertCountEqual(check_area(self.get(base + "/areas")), [d["id"] for d in devices])
        nested = next(a for a in items if len(a["areaPath"]) > 2)
        parent = nested["areaPath"][-2]
        query = "?" + urlencode(dict(areaId=parent, type=nested["type"]))
        matched = [a for a in items if parent in a["areaPath"] and a["type"] == nested["type"]]
        self.assertCountEqual(self.get(base + query), matched)
        self.assertEqual(self.get(base + "/stats" + query)["total"], len(matched))
        detail = self.get(base + "/" + nested["id"])
        self.assertIn(nested["id"], self.get(base + "/models/" + nested["model"])["deviceIds"])
        self.assertEqual(len(detail["components"]), detail["componentCount"])
        self.assertCountEqual(detail["components"], [p for p in parts if p["deviceId"] == nested["id"]])
        part = detail["components"][0]
        self.assertEqual(self.get(base + "/components/" + part["id"]), part)
        self.get("/S2/assets/components/" + part["id"], role="manager", status=404)
        self.evidence(devices=len(items), parts=len(parts), types=len(types), matched=len(matched))

    def test_assets_position_lock_and_restart(self):
        base = "/S1/assets"
        asset = self.get(base + "?marked=false")[0]
        detail = base + "/" + asset["id"]
        path = detail + "/position"
        before = self.get(base + "/stats")
        other = self.get("/S2/assets", role="manager")
        version = asset["version"]
        point = dict(x=0, y=1)
        body = dict(version=version, locked=True, **point)
        for role in ("reviewer", "manager"):
            self.request("PUT", path, body, role=role, status=403)
        self.request("PUT", "/S2/assets/" + other[0]["id"] + "/position", body, status=403)
        self.request("PUT", base + "/" + other[0]["id"] + "/position", body, status=404)
        for invalid in ({"x": 0}, {"x": True, "y": 0}, {"x": 1.1, "y": 0}, {"locked": True}):
            self.request("PUT", path, dict(version=version, **invalid), status=400)
        locked = self.request("PUT", path, body)
        self.fields(locked, position=point, locked=True, marked=True, version=version + 1)
        self.check_time(locked["updatedAt"])
        self.fields(self.get(base + "/stats"), marked=before["marked"] + 1, locked=before["locked"] + 1)
        self.request("PUT", path, dict(locked=False, version=version), status=409)
        unlock = dict(locked=False, version=locked["version"])
        self.request("PUT", path, dict(x=0.5, y=0.5, **unlock), status=409)
        self.assertEqual(self.get(detail), locked)
        unlocked = self.request("PUT", path, unlock)
        self.fields(unlocked, locked=False, position=point, version=version + 2)
        moved = self.request("PUT", path, dict(x=0.25, y=0.75, version=unlocked["version"]))
        self.fields(moved, position=dict(x=0.25, y=0.75), areaId=asset["areaId"], version=version + 3)
        self.restart()
        self.assertEqual(self.get(detail), moved)
        cleared = self.request("PUT", path, dict(x=None, y=None, version=moved["version"]))
        self.fields(cleared, marked=False, locked=False, position=None, version=version + 4)
        self.assertEqual(self.get(base + "/stats"), before)
        self.assertEqual(self.get("/S2/assets", role="manager"), other)
        self.evidence(device=asset["id"], restoredStats=True, version=cleared["version"])

    def test_inspections_use_original_tasks(self):
        base = "/S1/inspections"
        tasks = "/S1/tasks"
        self.fields(self.get(base)["summary"], total=0, executionRate=None, archiveRate=None)
        first, second = self.get("/S1/plans")[:2]
        self.post(base, dict(planId=first["id"]), status=403)
        self.get(base + "?year=2026&month=2026-11", status=400)
        task = self.post(tasks, dict(planId=first["id"]))
        pending = self.post(tasks, dict(planId=second["id"]))
        for attempt in (1, 2):
            task = self.advance(tasks, task, "submit", "submitted", f"虚构巡检 {attempt}")
            task = self.advance(tasks, task, "return", "returned", f"虚构退回 {attempt}")
            returned = self.get(base + "?status=returned")
            self.fields(returned["summary"], total=1, returnedTaskCount=1, returnCount=attempt)
            self.assertEqual(returned["items"][0]["id"], task["id"])
        task = self.advance(tasks, task, "submit", "submitted", "虚构最终巡检记录")
        task = self.advance(tasks, task, "archive", "archived", "虚构验收")
        assigned = task["history"][0]["at"]
        day = assigned[:10]
        query = "?" + urlencode(dict(planId=first["id"], startDate=day, endDate=day))
        trace = self.get(f"{base}/{task['id']}/history", role="reviewer")
        self.fields(trace, **task, assignedAt=assigned, updatedAt=task["history"][-1]["at"],
                    submitCount=3, returnCount=2)
        self.get(f"/S2/inspections/{task['id']}/history", role="manager", status=404)
        filtered = self.get(base + query)
        self.assertEqual(filtered["items"], [{k: v for k, v in trace.items() if k != "history"}])
        report = self.get(base + "/report" + query)
        self.assertEqual(report["summary"], filtered["summary"])
        self.assertEqual(report["byMonth"], [dict(month=day[:7], **filtered["summary"])])
        self.assertEqual(report["byPlan"], [dict(planId=first["id"], planName=first["name"],
                                                 **filtered["summary"])])
        summary = self.get(base + "/report")["summary"]
        self.fields(summary, total=2, returnedTaskCount=1, returnCount=2, executedCount=1,
                    executionRate=50, archiveRate=50,
                    byStatus=dict(assigned=1, submitted=0, returned=0, archived=1))
        self.assertCountEqual(self.get(tasks), [task, pending])
        self.evidence(summary=summary, historyLength=len(trace["history"]))

    def test_safety_closure_and_reporting_periods(self):
        checks = "/S1/safety/inspections"
        hazards = "/S1/safety/hazards"
        project = "虚构跨年检查组"
        stats = "/S1/safety/stats?" + urlencode(dict(project=project)) + "&"
        plan = dict(project=project, unit="虚构一组", content="虚构标识检查", plannedDate="2024-12-29")
        inspection = self.create(checks, plan, "planned", "plan")
        body = dict(inspectionId=inspection["id"], owner="虚构二组", location="虚构区域",
                    description="虚构标识模糊", dueDate="2025-01-08")
        self.post(hazards, body, status=409)
        checked = self.advance(checks, inspection, "execute", "executed", "虚构标识待更新",
                               checkedDate="2025-01-01")
        self.post(hazards, {**body, "dueDate": "2024-12-31"}, status=400)
        issue = self.create(hazards, body, "registered", "register")
        self.fields(issue, project=project, foundDate=checked["checkedDate"], **body)
        self.assertEqual(self.get(hazards + "?inspectionId=" + checked["id"]), [issue])
        detail = checks + "/" + checked["id"]
        self.post(detail + "/actions", dict(action="archive", version=checked["version"]),
                  role="reviewer", status=409)
        self.assertEqual(self.get(detail), checked)
        closed = self.review(hazards, issue)
        self.assertEqual(closed["rectification"], "虚构补报")
        archived = self.advance(checks, checked, "archive", "archived", "虚构复查完成")
        self.post(hazards, body, status=409)
        self.restart()
        self.assertEqual(self.get(detail), archived)
        self.assertEqual(self.get(hazards + "?inspectionId=" + checked["id"]), [closed])
        self.get(stats + "week=2025-W01&month=2025-01", status=400)
        week = self.get(stats + "week=2025-W01")
        self.fields(week, startDate="2024-12-30", endDate="2025-01-05")
        for period in (week, self.get(stats + "month=2025-01")):
            self.fields(period, inspectionCount=1, hazardCount=1, openAtStart=0, openAtEnd=1,
                        submissionCount=0, returnCount=0, closedCount=0)
        # 发现按补录日期统计，整改和复查按实际操作月份统计。动作可能跨月。
        month = closed["archivedAt"][:7]
        counts = Counter(e["action"] for e in closed["history"] if e["at"].startswith(month))
        final = self.get(stats + "month=" + month)
        self.fields(final, inspectionCount=0, hazardCount=0, openAtStart=1, openAtEnd=0,
                    submissionCount=counts["submit"], returnCount=counts["return"], closedCount=1)
        self.evidence(discoveryWeek=week["period"], closedMonth=final)

    def test_production_results_are_separate_from_inspections(self):
        root = "/S1/production"
        tasks = root + "/tasks"
        inspection_plan = self.get("/S1/plans")[0]["id"]
        inspection = self.post("/S1/tasks", dict(planId=inspection_plan))
        before = self.get("/S1/inspections/report")
        plans = self.get(root + "/plans")
        plan = next(p for p in plans if {i["type"] for i in p["items"]} == {"integer", "choice"})
        self.assertEqual(self.get(root + "/plans/" + plan["id"]), plan)
        other = self.get("/S2/production", role="manager")
        for pid in (inspection_plan, other["plans"][0]["id"]):
            self.post(tasks, dict(planId=pid), status=404)
        self.post(tasks, dict(planId=plan["id"], startDate="2026-12-01", endDate="2026-12-20"),
                  status=400)
        self.post(tasks, dict(planId=plan["id"], startDate="2026-11-20", endDate="2026-11-01"),
                  status=400)
        self.assertEqual(self.get(tasks), [])
        body = dict(planId=plan["id"], startDate="2026-11-01", endDate="2026-11-20")
        assigned = self.create(tasks, body, "assigned", "assign")
        self.fields(assigned, **body, planName=plan["name"], items=plan["items"])
        number = next(i["id"] for i in plan["items"] if i["type"] == "integer")
        choice = next(i for i in plan["items"] if i["type"] == "choice")
        first = {number: 3, choice["id"]: choice["options"][-1]}
        final = {number: 4, choice["id"]: choice["options"][0]}
        detail = tasks + "/" + assigned["id"]
        for invalid in ({number: 1}, {**first, number: True}, {**first, choice["id"]: "无效选项"}):
            self.post(detail + "/actions", dict(action="submit", version=assigned["version"],
                                                 note="虚构校验", itemResults=invalid), status=400)
        self.assertEqual(self.get(detail), assigned)
        result = self.review(tasks, assigned, dict(itemResults=first), dict(itemResults=final))
        self.fields(result, itemResults=final, result="虚构补报")
        self.assertEqual([e["itemResults"] for e in result["history"] if e["action"] == "submit"],
                         [first, final])
        self.restart()
        query = urlencode(dict(status="archived", month="2026-11", q=plan["name"], planId=plan["id"]))
        self.assertEqual(self.get(tasks + "?" + query, role="reviewer"), [result])
        self.assertEqual(self.get(tasks + "?month=2026-12"), [])
        self.assertEqual(self.get("/S2/production", role="manager"), other)
        self.assertEqual(self.get("/S1/tasks"), [inspection])
        self.assertEqual(self.get("/S1/inspections/report"), before)
        self.evidence(status=result["status"], version=result["version"], itemResults=result["itemResults"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
