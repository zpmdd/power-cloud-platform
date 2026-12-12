"""用临时 HTTP 服务核对虚构事件入库、跟踪及安全报表，兼验同期工器具。"""
import csv
import io
import sys
import unittest
from contextlib import closing
from http.client import HTTPConnection
from pathlib import Path
from urllib.parse import urlencode

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "services" / "api"))
from identity import test_business


BASE = "/stations/S1/equipment"
IMPORTS = BASE + "/event-imports"
TOOLS = BASE + "/imports"
EVENTS = BASE + "/events"
PROJECT = "虚构资料组,甲"
WEEK = "2025-W01"
PERIODS = {
    WEEK: ("2024-12-30", "2025-01-05"),
    "2024-12": ("2024-12-01", "2024-12-31"),
    "2025-01": ("2025-01-01", "2025-01-31"),
}
LABELS = {"reported": "已登记", "returned": "已退回", "closed": "已结案"}


def sheet(header, rows):
    output = io.StringIO(newline="")
    writer = csv.writer(output)
    writer.writerow(header)
    writer.writerows(rows)
    return output.getvalue()


class EventImportTest(unittest.TestCase):
    setUp = test_business.BusinessTest.setUp
    service = test_business.BusinessTest.service
    request = test_business.BusinessTest.request

    def csv_reader(self, path, role="reviewer"):
        with closing(HTTPConnection("127.0.0.1", self.port, timeout=5)) as client:
            client.request("GET", "/api" + path, headers=self.headers[role])
            response = client.getresponse()
            self.assertEqual(response.status, 200, path)
            self.assertEqual(response.headers.get_content_type(), "text/csv")
            self.assertEqual(response.headers.get_content_disposition(), "attachment")
            data = response.read()
        self.assertTrue(data.startswith(b"\xef\xbb\xbf"))
        return csv.DictReader(io.StringIO(data.decode("utf-8-sig"), newline=""), strict=True)

    def preflight(self, base, text, count):
        report = self.request("operator", base + "/preview", dict(csv=text))
        self.assertEqual((report["stationId"], report["total"], report["valid"],
                          report["invalid"], report["duplicates"]), ("S1", count, count, 0, 0))
        self.assertEqual(len(report["rows"]), count)
        self.assertTrue(all(row["errors"] == [] for row in report["rows"]))
        self.assertTrue(report["version"], report["rows"])
        return dict(csv=text, version=report["version"])

    def batches(self, base, *expected):
        summaries = [{k: v for k, v in batch.items() if k != "rows"} for batch in expected]
        self.assertEqual(self.request("reviewer", base), dict(stationId="S1", items=summaries))
        for batch in expected:
            self.assertEqual(self.request("reviewer", base + "/" + batch["id"]), batch)

    def tool_ledger(self):
        # 跨午夜时剩余天数和到期提示正常变化，只比较实际登记的台账。
        items = self.request("reviewer", BASE + "/tools")["items"]
        return [{k: v for k, v in tool.items() if k not in ("daysRemaining", "dueStatus")} for tool in items]

    def check_report(self, period, events, sid="S1"):
        role = "reviewer" if sid == "S1" else "manager"
        base = f"/stations/{sid}/safety/"
        query = ("week=" if period == WEEK else "month=") + period
        start, end = PERIODS[period]
        stats = self.request(role, base + "stats?" + query)
        self.assertEqual((stats["startDate"], stats["endDate"]), (start, end))
        overview = self.request(role, base + "overview?from=" + start + "&to=" + end)
        self.assertCountEqual(overview["events"], [
            dict(id=e["id"], date=e["occurredAt"][:10], title=e["description"], status=e["status"])
            for e in events])
        rows = [r for r in self.csv_reader(base + "export?" + query, role) if r["指标"] == "不安全事件"]
        self.assertEqual([int(r["数量"]) for r in rows if r["行类型"] == "汇总"], [len(events)])
        for row in rows:
            self.assertEqual((row["周期"], row["统计依据"], row["站点（虚构样例）"]), (period, "发生日", sid))
        self.assertCountEqual([
            (r["编号"], r["业务日期"], r["标题"], r["记录项目部"], r["当前状态"])
            for r in rows if r["行类型"] == "明细"], [
            (e["id"], e["occurredAt"][:10], e["description"], e["project"], LABELS[e["status"]])
            for e in events])

    def track(self, event, same_week):
        path = EVENTS + "/" + event["id"]
        steps = (("operator", "analyze", "analyzed"), ("operator", "investigate", "investigated"),
                 ("operator", "plan", "planned"), ("operator", "submit", "submitted"),
                 ("reviewer", "return", "returned"), ("operator", "submit", "submitted"),
                 ("reviewer", "evaluate", "evaluated"), ("reviewer", "close", "closed"))
        for version, (role, action, target) in enumerate(steps, 1):
            body = dict(version=version, action=action, note=f"虚构跟踪记录 {version}")
            self.assertIn(action, self.request(role, path)["actions"])
            if action == "return":
                self.request("operator", path + "/actions", body, status=403)
            updated = self.request(role, path + "/actions", body)
            self.assertEqual((updated["version"], updated["status"]), (version + 1, target))
            self.assertEqual(updated["history"][:-1], event["history"])
            at = updated["history"][-1]["at"]
            self.assertTrue(at.endswith("+08:00"))
            self.assertEqual(updated["history"][-1],
                             dict(body, version=version + 1, status=target, role=role, at=at))
            self.assertEqual(updated["completedAt"], at if target == "closed" else None)
            event = updated
            if target == "returned":
                self.request(role, path + "/actions", body, status=409)
                self.check_report(WEEK, [event, *same_week])
        self.assertEqual(self.request("reviewer", path), event)
        self.assertEqual(event["actions"], [])
        return event

    def test_cross_year_week_and_returned_event_keep_original_batch(self):
        for demo in (True, False):
            with self.subTest(demo=demo):
                self.check_tracking(demo)

    def check_tracking(self, demo):
        # 周一和周日两端各多一秒的对照行。相同描述跨年，必须按记录编号回查。
        dates = ("2024-12-29 23:59:59", "2024-12-30 00:00:00", "2024-12-31 23:59:59",
                 "2025-01-01 00:00:00", "2025-01-05 23:59:59", "2025-01-06 00:00:00")
        title = '虚构记录,"跨年"\n资料待核'
        with self.service(demo=demo):
            header = self.csv_reader(IMPORTS + "/template").fieldnames
            text = sheet(header, [(PROJECT, "其他", stamp, title) for stamp in dates])
            pending = self.preflight(IMPORTS, text, len(dates))
            self.batches(IMPORTS)
            self.check_report(WEEK, [])
            # 事件已预检时，同一项目部的工器具先行入库。
            template = self.csv_reader(TOOLS + "/template")
            tool = next(template)
            tool.update({"项目部": PROJECT, "编号": "DEMO-TOOL-A", "上次校验日期": "2025-01-01"})
            tool_text = sheet(template.fieldnames, [tool.values()])
            tool_batch = self.request("operator", TOOLS + "/confirm", self.preflight(TOOLS, tool_text, 1))
            tool_path = BASE + "/tools/" + tool_batch["rows"][0]["toolId"]
            original = self.request("reviewer", tool_path)
            tools = self.tool_ledger()
            self.assertEqual((original["project"], original["code"]), (PROJECT, tool["编号"]))
            self.check_report(WEEK, [])
            batch = self.request("operator", IMPORTS + "/confirm", pending)
            self.assertEqual((batch["stationId"], batch["role"], batch["total"], batch["imported"]),
                             ("S1", "operator", 6, 6))
            self.assertEqual(len(batch["rows"]), len(dates))
            self.assertEqual(len({row["eventId"] for row in batch["rows"]}), len(dates))
            events = []
            for index, (stamp, row) in enumerate(zip(dates, batch["rows"])):
                event = self.request("operator", EVENTS + "/" + row["eventId"])
                fields = dict(project=PROJECT, type="other", description=title, status="reported",
                              occurredAt=stamp.replace(" ", "T") + "+08:00", completedAt=None, version=1)
                self.assertEqual(row, dict(fields, line=2 + 2 * index, eventId=event["id"]))
                history = [dict(version=1, action="report", status="reported", role="operator",
                                at=batch["at"], note=title)]
                self.assertEqual(event, dict(fields, id=row["eventId"], stationId="S1",
                                             actions=["analyze"], history=history))
                events.append(event)
            self.check_report(WEEK, events[1:5])
            closed = self.track(events[3], [events[1], events[2], events[4]])
            events[3] = closed
            self.check_report("2025-01", events[3:])
            closed_month = closed["completedAt"][:7]
            if closed_month != "2025-01":
                report = self.csv_reader("/stations/S1/safety/export?month=" + closed_month)
                self.assertNotIn(closed["id"], [r["编号"] for r in report])
            self.request("operator", IMPORTS + "/confirm", pending, status=409)
            duplicate = self.request("operator", IMPORTS + "/preview", dict(csv=text))
            self.assertEqual((duplicate["duplicates"], duplicate["version"]), (6, None))
            self.batches(IMPORTS, batch)

        with self.service(demo=demo):
            self.batches(IMPORTS, batch)
            self.batches(TOOLS, tool_batch)
            self.assertEqual(self.tool_ledger(), tools)
            self.assertEqual(self.request("reviewer", tool_path)["history"], original["history"])
            self.assertEqual(self.request("reviewer", EVENTS + "/" + closed["id"]), closed)
            query = urlencode(dict(project=PROJECT, type="other", month="2025-01", status="closed", q="跨年"))
            items = self.request("reviewer", EVENTS + "?" + query)["items"]
            self.assertEqual(items, [{k: v for k, v in closed.items() if k != "history"}])
            self.check_report(WEEK, events[1:5])
            self.check_report("2024-12", events[:3])
            self.check_report("2025-01", events[3:])
            # 项目部报表仅统计检查与隐患，不把本站概览计入项目部小计。
            query = urlencode(dict(week=WEEK, project=PROJECT))
            rows = list(self.csv_reader("/stations/S1/safety/export?" + query))
            self.assertTrue(rows)
            self.assertNotIn("不安全事件", [r["指标"] for r in rows])
            self.check_report(WEEK, [], sid="S2")
            other = "/stations/S2/equipment"
            self.assertEqual(self.request("manager", other + "/event-imports")["items"], [])
            self.request("manager", other + "/event-imports/" + batch["id"], status=404)
            self.request("manager", other + "/events/" + closed["id"], status=404)
            self.request("operator", other + "/event-imports/confirm", pending, status=403)
            if not demo:
                self.request("manager", IMPORTS, status=403)

    def test_manual_registration_after_preview_blocks_whole_batch_until_corrected(self):
        for demo in (True, False):
            with self.subTest(demo=demo), self.service(demo=demo):
                header = self.csv_reader(IMPORTS + "/template").fieldnames
                confirm, preview = IMPORTS + "/confirm", IMPORTS + "/preview"
                first = sheet(header, [(PROJECT, "环境", "2024-12-30 08:45", "虚构首批记录")])
                earlier = self.request("operator", confirm, self.preflight(IMPORTS, first, 1))
                initial = self.request("reviewer", EVENTS + "/" + earlier["rows"][0]["eventId"])
                tools = self.tool_ledger()
                valid = (PROJECT, "环境", "2024-12-31 12:30", "虚构次批记录")
                conflict = (PROJECT, "环境", "2024-12-31 13:30", "虚构同时登记")
                text = sheet(header, [valid, conflict])
                pending = self.preflight(IMPORTS, text, 2)
                self.request("reviewer", confirm, pending, status=403)
                self.request("operator", preview, dict(csv=sheet(header, [])), status=400)
                self.check_report(WEEK, [initial])

                # 原手工入口使用带秒和时区的时间。仅第二行数据重复，第一行也不能入库。
                manual = self.request("operator", EVENTS, dict(
                    project=PROJECT, type="environment", occurredAt="2024-12-31T13:30:00+08:00",
                    description=conflict[-1]))
                self.request("operator", confirm, pending, status=409)
                again = self.request("operator", preview, dict(csv=text))
                self.assertEqual((again["valid"], again["invalid"], again["duplicates"], again["version"]),
                                 (1, 1, 1, None))
                self.assertEqual([r["line"] for r in again["rows"] if r["errors"]], [3])
                self.assertTrue(again["rows"][1]["errors"][0].strip())
                self.batches(IMPORTS, earlier)
                self.check_report(WEEK, [initial, manual])
                self.check_report("2024-12", [initial, manual])
                query = EVENTS + "?" + urlencode(dict(project=PROJECT, q=valid[-1]))
                self.assertEqual(self.request("operator", query)["items"], [])

                # 另一项目部确有同名同时记录。更正归属后须重新预检，旧版本不能复用。
                corrected = sheet(header, [valid, ("虚构资料组乙", *conflict[1:])])
                self.request("operator", confirm, dict(pending, csv=corrected), status=409)
                latest = self.request("operator", confirm, self.preflight(IMPORTS, corrected, 2))
                self.batches(IMPORTS, latest, earlier)
                added = [self.request("reviewer", EVENTS + "/" + row["eventId"]) for row in latest["rows"]]
                self.assertEqual([(e["project"], e["description"]) for e in added],
                                 [(PROJECT, valid[-1]), ("虚构资料组乙", conflict[-1])])
                self.assertEqual([e["id"] for e in self.request("operator", query)["items"]], [added[0]["id"]])
                self.assertEqual(self.request("operator", EVENTS + "/" + manual["id"]), manual)
                self.check_report(WEEK, [initial, manual, *added])
                self.check_report("2024-12", [initial, manual, *added])
                self.batches(TOOLS)
                self.assertEqual(self.tool_ledger(), tools)


if __name__ == "__main__":
    unittest.main()
