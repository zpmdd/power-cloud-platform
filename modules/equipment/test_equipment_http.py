"""隔离实例使用真实 HTTP 处理器、临时库和系统分配的回环端口。"""
import csv
import io
import json
import secrets
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from http.client import HTTPConnection
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
from unittest.mock import patch

import server
from identity import create_account
from modules import equipment


class QuietHandler(server.Handler):
    def log_message(self, *args):
        pass


class EquipmentHttpTests(unittest.TestCase):
    def setUp(self):
        clock = patch.object(equipment, "now", return_value="2026-12-12T12:00:00+08:00")
        clock.start()
        self.addCleanup(clock.stop)
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        path = Path(folder.name) / "test.sqlite"
        self.http = server.create_server(path)
        self.http.RequestHandlerClass = QuietHandler
        self.addCleanup(self.http.server_close)
        worker = Thread(target=self.http.serve_forever, args=(0.05,), daemon=True)
        worker.start()
        self.addCleanup(worker.join)
        self.addCleanup(self.http.shutdown)

    def request(self, path, method="GET", body=None, role="operator", sid="S1"):
        with closing(HTTPConnection(*self.http.server_address, timeout=5)) as conn:
            conn.request(method, f"/api/stations/{sid}/equipment/{path}",
                         json.dumps(body) if body is not None else None,
                         {"X-Demo-Role": role, "Content-Type": "application/json"})
            response = conn.getresponse()
            return response.status, json.load(response)

    def recorded(self, resource):
        with closing(HTTPConnection(*self.http.server_address, timeout=5)) as conn:
            conn.request("GET", f"/api/stations/S1/activity?resource={resource}",
                         headers={"X-Demo-Role": "manager"})
            response = conn.getresponse()
            self.assertEqual(response.status, 200)
            return [(r["subjectId"], r["version"]) for r in json.load(response)["items"]]

    def test_concurrent_tool_edits(self):
        path = "tools/S1-T1"

        def change(code):
            return self.request(path, "PUT", dict(version=1, code=code))

        with ThreadPoolExecutor(max_workers=2) as pool:
            results = dict(pool.map(change, ("DEMO-A", "DEMO-B")))
        self.assertEqual(set(results), {200, 409})
        self.assertIn("error", results[409])
        self.assertEqual(results[200]["version"], 2)
        self.assertEqual(self.request(path), (200, results[200]))
        self.assertEqual(self.request(path, sid="S2")[0], 403)
        self.assertEqual(self.request(path, role="manager", sid="S2")[0], 404)
        self.assertEqual(self.recorded("tool"), [("S1-T1", 2)])

    def test_concurrent_event_corrections_and_transition(self):
        path = "events/S1-E1"
        reason = "虚构复核登记说明"

        def change(description):
            return self.request(path, "PUT", dict(version=1, reason=reason, description=description))

        with ThreadPoolExecutor(max_workers=2) as pool:
            results = dict(pool.map(change, ("虚构甲", "虚构乙")))
            self.assertEqual(set(results), {200, 409})
            winner = results[200]
            self.assertEqual(self.request(path), (200, winner))
            self.assertEqual(winner["history"][-1]["after"]["description"], winner["description"])
            edit = pool.submit(self.request, path, "PUT", dict(version=2, reason=reason, type="other"))
            step = pool.submit(self.request, path + "/actions", "POST",
                               dict(version=2, action="analyze", note="虚构分析说明"))
            results = dict([edit.result(), step.result()])
        self.assertEqual(set(results), {200, 409})
        self.assertEqual(self.request(path), (200, results[200]))
        self.assertEqual(results[200]["history"][:-1], winner["history"])
        self.assertEqual(self.recorded("event"), [("S1-E1", 3), ("S1-E1", 2)])

    def test_event_creation_filter_and_role(self):
        code, event = self.request("events", "POST", dict(
            project="示例组（虚构）", type="other", occurredAt="2026-10-01T00:00",
            description="台账记录遗漏（虚构）"))
        self.assertEqual(code, 200)
        path = "events/" + event["id"] + "/actions"
        change = dict(action="analyze", note="初步记录（虚构）", version=1)
        self.assertEqual(self.request(path, "POST", change, "reviewer")[0], 403)
        self.assertEqual(self.request(path, "POST", change)[0], 200)
        code, result = self.request("events?month=2026-10&status=analyzed")
        self.assertEqual(code, 200)
        self.assertEqual([item["id"] for item in result["items"]], [event["id"]])
        self.assertEqual(self.recorded("event"), [(event["id"], 2), (event["id"], 1)])


class ImportHttpTests(unittest.TestCase):
    def setUp(self):
        clock = patch.object(equipment, "now", return_value="2026-12-12T12:00:00+08:00")
        clock.start()
        self.addCleanup(clock.stop)
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)

    def start_service(self, accounts=None):
        self.http = server.create_server(self.root / "data.sqlite", accounts_path=accounts)
        self.http.RequestHandlerClass = QuietHandler
        self.addCleanup(self.http.server_close)
        worker = Thread(target=self.http.serve_forever, args=(0.05,), daemon=True)
        worker.start()
        self.addCleanup(worker.join)
        self.addCleanup(self.http.shutdown)

    def request(self, path, headers, body=None, method=None):
        with closing(HTTPConnection(*self.http.server_address, timeout=5)) as conn:
            conn.request(method or ("GET" if body is None else "POST"), "/api/" + path,
                         json.dumps(body, ensure_ascii=False).encode() if body is not None else None,
                         {**headers, "Content-Type": "application/json"})
            response = conn.getresponse()
            if response.getheader("Content-Type").startswith("text/csv"):
                self.assertIn("attachment", response.getheader("Content-Disposition"))
                return response.status, response.read().decode("utf-8")
            return response.status, json.load(response)

    def test_import_concurrent_confirm(self):
        self.start_service()
        self.concurrent_confirm("imports", "tools")

    def test_event_import_concurrent_confirm(self):
        self.start_service()
        self.concurrent_confirm("event-imports", "events")

    def test_competing_correction_and_import_never_duplicate_or_split_batch(self):
        self.start_service()
        headers = {"X-Demo-Role": "operator"}
        imports = "stations/S1/equipment/event-imports"
        events = "stations/S1/equipment/events"
        path = events + "/S1-E1"
        original = self.request(path, headers)[1]
        text = self.request(imports + "/template", headers)[1]
        preview = self.request(imports + "/preview", headers, dict(csv=text))[1]
        confirm = dict(csv=text, version=preview["version"])
        row = preview["rows"][0]
        change = dict(version=1, reason="虚构并发核对",
                      **{k: row[k] for k in ("project", "type", "occurredAt", "description")})
        with ThreadPoolExecutor(max_workers=2) as pool:
            edit = pool.submit(self.request, path, headers, change, "PUT")
            batch = pool.submit(self.request, imports + "/confirm", headers, confirm)
            edit_status, updated = edit.result()
            batch_status, receipt = batch.result()
        self.assertEqual({edit_status, batch_status}, {200, 409})
        self.assertEqual(self.request(path, headers), (200, updated if edit_status == 200 else original))
        imported = batch_status == 200
        self.assertEqual(len(self.request(imports, headers)[1]["items"]), int(imported))
        if imported:
            self.assertEqual(receipt["imported"], 2)
        rows = self.request(events, headers)[1]["items"]
        self.assertEqual(len(rows), 5 if imported else 3)
        for index, candidate in enumerate(preview["rows"]):
            count = sum(event["description"] == candidate["description"] for event in rows)
            self.assertEqual(count, 1 if index == 0 or imported else 0)
        self.assertEqual(self.request(imports + "/confirm", headers, confirm)[0], 409)

    def concurrent_confirm(self, slug, kind):
        headers = {"X-Demo-Role": "operator"}
        base = "stations/S1/equipment/" + slug
        records = "stations/S1/equipment/" + kind
        before = self.request(records, headers)[1]["items"]
        code, text = self.request(base + "/template", headers)
        self.assertEqual(code, 200)
        code, preview = self.request(base + "/preview", headers, dict(csv=text))
        self.assertEqual(code, 200)
        body = dict(csv=text, version=preview["version"])

        def confirm(_):
            return self.request(base + "/confirm", headers, body)

        with ThreadPoolExecutor(max_workers=2) as pool:
            results = dict(pool.map(confirm, range(2)))
        self.assertEqual(set(results), {200, 409})
        self.assertIn("重新预检", results[409]["error"])
        self.assertEqual(len(self.request(base, headers)[1]["items"]), 1)
        self.assertEqual(len(self.request(records, headers)[1]["items"]), len(before) + 2)
        self.assertEqual(self.request(base + "/" + results[200]["id"], headers), (200, results[200]))

    def report_events(self, period, headers):
        def get(path):
            status, data = self.request("stations/S1/safety/" + path, headers)
            self.assertEqual(status, 200)
            return data

        stats = get("stats?" + period)
        dates = "from=" + stats["startDate"] + "&to=" + stats["endDate"]
        events = get("overview?" + dates)["events"]
        text = get("export?" + period)
        rows = [r for r in csv.DictReader(io.StringIO(text.removeprefix("\ufeff")))
                if r["指标"] == "不安全事件"]
        self.assertEqual([int(r["数量"]) for r in rows if r["行类型"] == "汇总"], [len(events)])
        details = [r for r in rows if r["行类型"] == "明细"]
        self.assertCountEqual([(r["编号"], r["业务日期"], r["标题"]) for r in details],
                              [(e["id"], e["date"], e["title"]) for e in events])
        return {r["编号"]: (r["业务日期"], r["当前状态"]) for r in details}

    def test_event_batch_in_cross_month_week_and_monthly_reports(self):
        self.start_service()
        headers = {"X-Demo-Role": "operator"}
        base = "stations/S1/equipment/event-imports"

        def request(path, body=None):
            status, result = self.request(path, headers, body)
            self.assertEqual(status, 200)
            return result

        periods = ["week=2026-W49", "month=2026-11", "month=2026-12"]
        before = {period: self.report_events(period, headers) for period in periods}
        text = request(base + "/template").replace("11-23 08:15", "11-30 23:59:59").replace(
            "11-24 09:30", "12-01 00:00")
        report = request(base + "/preview", dict(csv=text))
        self.assertEqual(self.report_events(periods[0], headers), before[periods[0]])
        batch = request(base + "/confirm", dict(csv=text, version=report["version"]))
        first, second = [r["eventId"] for r in batch["rows"]]
        self.assertNotIn("foundAt", request("stations/S1/equipment/events/" + first))
        self.assertEqual(request("stations/S1/equipment/events?foundFrom=2026-11-01")["items"], [])
        path = "stations/S1/equipment/events/" + first + "/actions"
        action = dict(version=1, action="analyze", note="分析记录（虚构）")
        self.assertEqual(request(path, action)["status"], "analyzed")
        self.assertEqual(self.request(path, headers, action)[0], 409)
        november = {first: ("2026-11-30", "已初步分析")}
        december = {second: ("2026-12-01", "已登记")}
        for period, added in zip(periods, [{**november, **december}, november, december]):
            with self.subTest(period=period):
                self.assertEqual(self.report_events(period, headers), {**before[period], **added})
        self.assertEqual(request(base + "/" + batch["id"]), batch)
        manager = {"X-Demo-Role": "manager"}
        other = "stations/S2/safety/overview?from=2026-11-30&to=2026-12-06"
        self.assertEqual(self.request(other, manager)[1]["events"], [])

    def account_headers(self, manager_sites=("S2",)):
        accounts = self.root / "identity.sqlite"
        self.start_service(accounts)

        def sign_in(role, *sites):
            body = dict(username=secrets.token_hex(12), password=secrets.token_urlsafe(24))
            create_account(accounts, body["username"], body["password"], role, list(sites))
            status, result = self.request("login", {}, body)
            self.assertEqual(status, 200)
            return {"Authorization": "Bearer " + result["token"]}

        operator = sign_in("operator", "S1")
        manager = sign_in("manager", *manager_sites)
        reviewer = sign_in("reviewer", "S1")
        return operator, reviewer, manager

    def test_loans_demo(self):
        self.start_service()
        self.check_loans(*({"X-Demo-Role": role} for role in ("operator", "reviewer", "manager")))

    def test_loans_accounts(self):
        self.check_loans(*self.account_headers(("S1", "S2")))

    def check_loans(self, operator, reviewer, manager):
        base = "stations/S1/equipment/"
        path = base + "tools/S1-T2"
        records = base + "tool-loans"
        borrow = dict(action="borrow", version=1, borrower="虚构甲")
        self.assertEqual(self.request(records, reviewer), (200, {"stationId": "S1", "items": []}))
        self.assertEqual(self.request("stations/S2/equipment/tool-loans", operator)[0], 403)
        self.assertEqual(self.request("stations/S2/equipment/tools/S2-T2/loans", operator, borrow)[0], 403)
        self.assertEqual(self.request(base + "tools/S2-T2/loans", operator, borrow)[0], 404)

        def race(body):
            for headers in (reviewer, manager):
                self.assertEqual(self.request(path + "/loans", headers, body)[0], 403)
            with ThreadPoolExecutor(max_workers=2) as pool:
                results = dict(pool.map(lambda _: self.request(path + "/loans", operator, body), range(2)))
            self.assertEqual(set(results), {200, 409})
            self.assertIn("刷新", results[409]["error"])
            self.assertEqual(self.request(path, reviewer), (200, results[200]))
            return results[200]

        borrowed = race(borrow)
        self.assertEqual(borrowed["loan"]["state"], "borrowed")
        self.assertEqual(self.request(path, operator, dict(version=1, status="testing"), "PUT")[0], 409)
        self.assertEqual(self.request(base + "tools?loanStatus=borrowed", reviewer)[1]["items"][0]["id"], "S1-T2")
        returned = race(dict(action="return", version=2, loanId=borrowed["loan"]["loanId"]))
        self.assertEqual(returned["history"][:-1], borrowed["history"])
        self.assertEqual(returned["loan"]["state"], "ready")
        log = self.request(records, manager)
        self.assertEqual(log[0], 200)
        self.assertEqual([(r["action"], r["version"]) for r in log[1]["items"]], [("return", 3), ("borrow", 2)])
        self.assertEqual(self.request(records, reviewer), log)
        self.assertEqual(self.request("stations/S2/equipment/tool-loans?q=DEMO-02", manager),
                         (200, {"stationId": "S2", "items": []}))
        self.assertEqual(self.request("stations/S2/equipment/tools/S2-T2", manager)[1]["version"], 1)
        activity = self.request("stations/S1/activity?resource=tool", manager)[1]["items"]
        self.assertEqual([(r["subjectId"], r["version"]) for r in activity], [("S1-T2", 3), ("S1-T2", 2)])
        self.assertEqual([r["action"] for r in activity], ["归还安全工器具", "领用安全工器具"])
        self.assertNotIn(borrow["borrower"], str(activity))

    def test_event_correction_demo(self):
        self.start_service()
        self.check_correction({"X-Demo-Role": "operator"}, {"X-Demo-Role": "reviewer"},
                              {"X-Demo-Role": "manager"})

    def test_event_correction_accounts(self):
        operator, reviewer, manager = self.account_headers(("S1", "S2"))
        path = "stations/S1/equipment/events/S1-E1"
        body = dict(version=1, reason="虚构登记修订", type="other")
        self.assertEqual(self.request(path, {}, body, "PUT")[0], 401)
        self.assertEqual(self.request(path, {"X-Demo-Role": "operator"}, body, "PUT")[0], 403)
        self.check_correction(operator, reviewer, manager)

    def check_correction(self, operator, reviewer, manager):
        base = "stations/S1/equipment/"
        imports = base + "event-imports"
        events = base + "events"
        csv_text = self.request(imports + "/template", operator)[1].replace("11-23 08:15", "11-29 23:59:59")
        preview = self.request(imports + "/preview", operator, dict(csv=csv_text))[1]
        confirmation = dict(csv=csv_text, version=preview["version"])
        status, batch = self.request(imports + "/confirm", operator, confirmation)
        self.assertEqual(status, 200)
        ident = batch["rows"][0]["eventId"]
        path = events + "/" + ident
        original = self.request(path, operator)[1]
        body = dict(version=1, reason="核对虚构发生时间", occurredAt="2026-12-01T00:00:01",
                    description="虚构修订后说明", foundAt="2026-12-08T09:00:00")
        for reader in (manager, reviewer):
            self.assertEqual(self.request(path, reader, body, "PUT")[0], 403)
        foreign = path.replace("/S1/", "/S2/")
        self.assertEqual(self.request(foreign, operator, body, "PUT")[0], 403)
        self.assertEqual(self.request(foreign, manager)[0], 404)
        self.assertEqual(self.request(events + "/S2-E1", operator, body, "PUT")[0], 404)
        self.assertEqual(self.request(path, operator, dict(body, reason="  "), "PUT")[0], 400)
        self.assertEqual(self.request(path, operator), (200, original))
        periods = ("week=2026-W48", "month=2026-11", "week=2026-W49", "month=2026-12", "week=2026-W50")
        before = {period: self.report_events(period, reviewer) for period in periods}
        status, current = self.request(path, operator, body, "PUT")
        self.assertEqual(status, 200)
        self.assertEqual(current["history"][:-1], original["history"])
        self.assertEqual(current["history"][-1]["note"], body["reason"])
        self.assertEqual(current["history"][-1]["before"]["registeredAt"], batch["at"])
        self.assertEqual(self.request(path, operator, body, "PUT")[0], 409)
        stale = dict(version=1, action="analyze", note="分析说明（虚构）")
        self.assertEqual(self.request(path + "/actions", operator, stale)[0], 409)
        self.assertEqual(self.request(path, reviewer), (200, dict(current, actions=[])))
        self.assertEqual(self.request(imports + "/" + batch["id"], manager), (200, batch))
        self.assertEqual(self.request(imports + "/preview", operator, dict(csv=csv_text))[1]["duplicates"], 2)
        self.assertEqual(self.request(imports + "/confirm", operator, confirmation)[0], 409)
        for period, previous in before.items():
            if period in periods[:2]:
                self.assertEqual(previous.pop(ident), ("2026-11-29", "已登记"))
            elif period in periods[2:4]:
                self.assertNotIn(ident, previous)
                previous[ident] = ("2026-12-01", "已登记")
            else:
                self.assertNotIn(ident, previous)
            self.assertEqual(self.report_events(period, manager), previous)
        for month in ("2026-11", "2026-12"):
            query = "?month=" + month + "&foundFrom=2026-12-08&foundTo=2026-12-08"
            items = self.request(events + query, reviewer)[1]["items"]
            self.assertEqual([i["id"] for i in items], [ident] if month == "2026-12" else [])
        log = self.request("stations/S1/activity?resource=event", manager)[1]["items"]
        self.assertEqual(len(log), 3)
        self.assertEqual((log[0]["subjectId"], log[0]["action"], log[0]["version"], log[0]["role"]),
                         (ident, "更正不安全事件", 2, "operator"))
        self.assertEqual(bool(log[0]["actorId"]), "Authorization" in operator)
        self.assertNotIn(body["reason"], json.dumps(log, ensure_ascii=False))
        self.assertEqual(self.request("stations/S2/activity?resource=event", manager)[1]["items"], [])

    def test_discovery_in_demo_mode(self):
        self.start_service()
        self.check_discovery({"X-Demo-Role": "operator"}, {"X-Demo-Role": "reviewer"},
                             {"X-Demo-Role": "manager"})

    def test_discovery_in_account_mode(self):
        operator, reviewer, manager = self.account_headers()
        path = "stations/S1/equipment/events?foundFrom=2026-12-01"
        self.assertEqual(self.request(path, {})[0], 401)
        self.assertEqual(self.request(path, manager)[0], 403)
        self.assertEqual(self.request(path, {"X-Demo-Role": "operator"})[0], 403)
        self.check_discovery(operator, reviewer, manager)

    def check_discovery(self, operator, reviewer, manager):
        path = "stations/S1/equipment/events"
        other = "stations/S2/equipment/events"
        body = dict(project="演示组（虚构）", type="other", description="跨月发现记录（虚构）",
                    occurredAt="2026-11-29T23:59:59", foundAt="2026-12-01T00:00")
        day = "&foundFrom=2026-12-01&foundTo=2026-12-01"
        query = "?month=2026-11" + day
        self.assertEqual(self.request(path + query, operator)[1]["items"], [])
        self.assertEqual(self.request(other, operator, body)[0], 403)
        self.assertEqual(self.request(path, reviewer, body)[0], 403)
        self.assertEqual(self.request(other, manager, body)[0], 403)
        status, error = self.request(path, operator, dict(body, foundAt="2026-11-29T23:59:58"))
        self.assertEqual(status, 400)
        self.assertIn("发现时间不能早于发生时间", error["error"])
        status, event = self.request(path, operator, body)
        self.assertEqual(status, 200)
        ident = event["id"]
        detail = path + "/" + ident
        self.assertEqual(event["foundAt"], "2026-12-01T00:00:00+08:00")
        self.assertEqual(self.request(path + "?month=2026-12" + day, reviewer)[1]["items"], [])
        self.assertEqual(self.request(other + query, manager)[1]["items"], [])
        self.assertEqual(self.request(other + "/" + ident, manager)[0], 404)
        change = dict(version=1, action="analyze", note="虚构分析记录")
        self.assertEqual(self.request(detail + "/actions", operator, change)[0], 200)
        self.assertEqual(self.request(detail + "/actions", operator, change)[0], 409)
        rows = self.request(path + query, reviewer)[1]["items"]
        self.assertEqual([(r["id"], r["foundAt"]) for r in rows], [(ident, event["foundAt"])])
        self.assertEqual(self.request(detail, reviewer)[1]["foundAt"], event["foundAt"])
        for period in ("week=2026-W48", "month=2026-11"):
            self.assertEqual(self.report_events(period, reviewer)[ident], ("2026-11-29", "已初步分析"))
        for period in ("week=2026-W49", "month=2026-12"):
            self.assertNotIn(ident, self.report_events(period, reviewer))

    def test_import_account_mode(self):
        operator, reviewer, manager = self.account_headers()
        for slug in ("imports", "event-imports"):
            with self.subTest(slug=slug):
                self.account_import(slug, operator, reviewer, manager)

    def account_import(self, slug, operator, reviewer, manager):
        base = "stations/S1/equipment/" + slug
        self.assertEqual(self.request(base, {})[0], 401)
        self.assertEqual(self.request(base, {"X-Demo-Role": "operator"})[0], 403)
        status, text = self.request(base + "/template", operator)
        self.assertEqual(status, 200)
        status, preview = self.request(base + "/preview", operator, dict(csv=text))
        self.assertEqual(status, 200)
        self.assertEqual(self.request(base + "/preview", reviewer, dict(csv=text))[0], 403)
        body = dict(csv=text, version=preview["version"])
        self.assertEqual(self.request(base + "/confirm", reviewer, body)[0], 403)
        status, batch = self.request(base + "/confirm", operator, body)
        self.assertEqual(status, 200)
        self.assertEqual(self.request(base + "/confirm", operator, body)[0], 409)
        self.assertEqual(self.request(base + "/" + batch["id"], reviewer), (200, batch))
        self.assertEqual(self.request(base, manager)[0], 403)
        other = "stations/S2/equipment/" + slug
        self.assertEqual(self.request(other, manager)[1]["items"], [])
        self.assertEqual(self.request(other + "/" + batch["id"], manager)[0], 404)
        self.assertEqual(self.request(other + "/preview", manager, dict(csv=text))[0], 403)
        self.assertEqual(self.request(other + "/template", operator)[0], 403)
