"""在一对新分配的空库复验虚构账号沿革、原生事务和中文业务字段边界。"""
import os
import secrets
import sys
import unittest
from contextlib import closing, contextmanager
from pathlib import Path
from threading import Thread

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT / "services/api"), str(ROOT)]
import server
from database import Connection, connect, session, settings
from domain import Problem
from identity import AccountDirectory, create_account
from identity.test_business import QuietHandler
import test_accounts_http


@unittest.skipUnless(os.getenv("POWER_TEST_BOUNDARIES") == "1", "仅用于独立空库")
class DatabaseBoundaries(unittest.TestCase):
    request = test_accounts_http.AccountServerTest.request
    root = "trial-access"
    org = "stations/S1/organization"

    def setUp(self):
        self.business, self.accounts = settings(), settings(True)
        self.assertNotEqual(self.business.location, self.accounts.location)
        for config in (self.business, self.accounts):
            with closing(connect(config)) as raw:
                self.assertFalse(Connection(raw, config).tables(), "边界测试必须指定两套独立空库")
        self.actors = set()
        self.admin, self.admin_body = self.create("operator", ["S1"])
        self.target, self.body = self.create("manager", ["S1", "S2"])
        self.other, _ = self.create("operator", ["S1"])
        self.bind = self.root + "/bindings/" + self.target
        self.update = self.root + "/accounts/" + self.target

    def create(self, role, stations):
        values = dict(username=secrets.token_hex(12), password=secrets.token_hex(24))
        create_account(self.accounts, **values, role=role, stations=stations)
        actors = {a["actorId"] for a in AccountDirectory(self.accounts).list()}
        actor, = actors - self.actors
        self.actors = actors
        return actor, values

    def login(self, body, status=200):
        return self.request("login", method="POST", body=body, status=status)

    def put(self, url, body, status=200):
        return self.request(url, self.editor, method="PUT", body=body, status=status)

    def rule(self, version, *departments, profile="S1-U04"):
        return dict(version=version, accountVersion=1, organizationVersion=1,
                    profileId=profile, departmentIds=list(departments))

    def department(self, key, **changes):
        current = self.request(self.org, self.editor)
        item = next(dept for dept in current["departments"] if dept["id"] == key)
        fields = {k: v for k, v in item.items() if k != "id"}
        self.put(self.org + "/departments/" + key, {**fields, **changes, "version": current["version"]})

    @contextmanager
    def api(self):
        with server.create_server(self.business, accounts_path=self.accounts, trial_admin=self.admin) as api:
            api.RequestHandlerClass = QuietHandler
            self.port = api.server_port
            thread = Thread(target=api.serve_forever, args=(.02,))
            thread.start()
            try:
                self.editor = self.login(self.admin_body)["token"]
                yield api
            finally:
                api.shutdown()
                thread.join()

    def write(self, path, body, status=200):
        return self.request("stations/S1/" + path, self.editor, method="POST", body=body, status=status)

    def check_count(self):
        with session(self.business, "business", write=True) as db:
            sql = "UPDATE plans SET kwh=kwh WHERE station=? AND month=?"
            for month, count in (("2026-11", 1), ("9999-01", 0)):
                before = db.total_changes
                result = db.execute(sql, ("S1", month))
                self.assertEqual((result.rowcount, db.total_changes - before), (count, count))
            before = db.total_changes
            result = db.execute("INSERT INTO plans VALUES(?,?,?) ON CONFLICT DO NOTHING", ("S1", "2026-11", 0))
            self.assertEqual((result.rowcount, db.total_changes - before), (0, 0))

    def check_directory(self):
        self.assertEqual(self.request(self.root + "/history/" + self.target, self.editor), self.initial)
        self.assertEqual(len(self.request(self.root, self.editor)["accounts"]), 2)
        self.put(self.root + "/bindings/" + self.other, self.rule(0, "S1-RUN"), 409)
        idle = self.login(self.body)
        self.assertEqual(idle["hiddenPages"], ["daily"])
        self.department("S1-RUN", parentId="S1-HQ")
        narrow = self.login(self.body)
        self.assertEqual(narrow["stations"], ["S2"])
        self.request("stations/S1/devices", narrow["token"], status=403)
        self.department("S1-RUN", parentId="S1-PRD")
        for old in (idle, narrow):
            self.request("stations", old["token"], status=401)
        active = self.login(self.body)
        self.assertEqual(active["stations"], ["S1", "S2"])
        remove = dict(self.rule(1, profile=None), accountVersion=2)
        self.put(self.bind, remove, 409)
        self.put(self.bind, dict(remove, organizationVersion=3))
        self.request("stations", active["token"], status=401)
        change = dict(version=2, enabled=True, role="operator", stations=["S1"])
        self.put(self.update, change)
        self.put(self.update, change, 409)
        token = self.login(self.body)["token"]
        self.request("stations/S2/devices", token, status=403)
        self.put(self.update, dict(change, version=3, enabled=False))
        self.request("stations", token, status=401)
        self.login(self.body, 401)
        self.put(self.update, dict(change, version=4, hiddenPages=[]))
        self.request("stations", token, status=401)
        self.assertNotIn("hiddenPages", self.login(self.body))
        self.put(self.update, dict(change, version=5), 400)
        record = self.request(self.root + "/history/" + self.target, self.editor)
        self.assertEqual([r["version"] for r in record["accounts"]], [5, 4, 3, 2, 1])
        self.assertIsNone(record["bindings"][0]["profileId"])
        self.assertEqual([r["version"] for r in record["bindings"]], [2, 1])

    def check_legacy_code(self):
        terminal = dict(code="LEGACY-ABC", name="虚构终端", taskType="inspection")
        self.write("terminals", terminal, 400)
        self.put("stations/S1/terminals/S1-T3", dict(terminal, version=1), 400)

    def check_terminals(self):
        # 模拟旧服务曾误放行的跨站重号，详情与列表都需提醒，改号后解除。
        with session(self.business, "business", write=True) as db:
            db.execute("UPDATE terminals_records SET code=? WHERE id='S1-T3'", ("LEGACY-ABC",))
        legacy = "stations/S1/terminals/S1-T3"
        self.assertTrue(self.request(legacy, self.editor)["codeConflict"])
        rows = self.request("stations/S1/terminals?code=legacy-abc", self.editor)
        self.assertEqual([r["codeConflict"] for r in rows], [True])
        self.put(legacy + "/status", dict(version=1, status="enabled", confirmed=True), 409)
        fixed = self.put(legacy, dict(code="DEMO-CORRECTED", name="虚构更名", taskType="inspection", version=1))
        self.assertFalse(fixed["codeConflict"])

        terminal = dict(code="DEMO-" + "9"*35, name="虚构"*30, taskType="inspection")
        created = self.write("terminals", terminal)
        self.assertEqual(created["note"], "")
        self.write("terminals", dict(terminal, code=terminal["code"].lower()), 400)
        self.write("terminals", dict(terminal, code="s2-pad-01"), 400)
        path = "stations/S1/terminals/" + created["id"]
        self.put(path, dict(terminal, version=1, note="𠀀"*201), 400)
        updated = self.put(path, dict(terminal, version=1, note="𠀀"*200))
        self.assertEqual(updated["note"], "𠀀"*200)
        self.put(path + "/status", dict(status="enabled", version=2, confirmed=True))
        for version, target in enumerate(("S1-W1", "S1-W2", None, "S1-W1"), 3):
            record = self.put(path + "/binding", dict(personId=target, version=version, confirmed=True))
        self.assertEqual([b["endReason"] for b in record["bindingHistory"]], [None, "unbound", "replaced"])
        self.assertEqual(self.request(path, self.editor), record)

    def check_tools(self):
        tool = dict(project="虚构项目", name="虚构电表", code="DEMO-Tool", cycleMonths=12, status="stored")
        first = self.write("equipment/tools", tool)
        self.write("equipment/tools", dict(tool, code="demo-tool"), 400)
        other = self.write("equipment/tools", dict(tool, code="另一个编号"))
        key = "stations/S1/equipment/tools/" + other["id"]
        self.put(key, dict(version=1, code=first["code"].upper()), 400)
        self.assertEqual(self.request(key, self.editor), other)

    def set_asset(self, device, code, expected=200):
        key = "stations/S1/assets/register/" + device
        row = self.request(key, self.editor)
        body = {k: v for k, v in row.items() if k not in ("stationId", "id")}
        self.put(key, dict(body, assetCode=code), expected)
        current = self.request(key, self.editor)
        if expected == 200:
            self.assertEqual(current["assetCode"], code)
        else:
            self.assertEqual(current, row)

    def check_assets(self):
        self.assertEqual(self.request(self.asset_path, self.editor), self.old_asset)
        self.set_asset("S1-D4", self.old_asset["assetCode"].lower(), 409)
        code = "\ufdfa"*64  # 每个兼容字符经 NFKC 展开为 18 个字符。
        self.set_asset("S1-D3", code)
        self.set_asset("S1-D4", code, 409)
        self.set_asset("S1-D4", self.old_asset["assetCode"])
        self.assertEqual(self.request(self.asset_path, self.editor)["assetCode"], code)

    def check_text(self):
        fields = dict(date="2026-11-01", project="虚构"*30, title="演练"*50, owner="讲师"*30,
                      content="虚构𠀀电"*500, attendees=1, assessment="虚构"*250)
        self.write("training/records", dict(fields, content=fields["content"]+"电"), 400)
        saved = self.write("training/records", fields)
        self.assertEqual({k: saved[k] for k in fields}, fields)
        path = "stations/S1/training/records/" + saved["id"]
        updated = self.put(path, dict(fields, version=1, assessment=""))
        self.assertEqual(updated["assessment"], "")
        detail = self.request(path, self.editor)
        self.assertEqual({k: detail[k] for k in updated}, updated)
        plan = "stations/S1/generation/plans/2026-11"
        revision = dict(kwh=1, version=1, reason="虚构𠀀电"*250)
        self.put(plan, revision)
        self.put(plan, revision, 409)
        self.put(plan, dict(revision, version=2), 400)
        history = self.request(plan + "/history", self.editor)
        self.assertEqual([r["reason"] for r in history], [None, revision["reason"]])

    def test_native_boundaries(self):
        history = self.root + "/history/" + self.target
        with self.api() as api:
            with server.business_transaction(api, write=True) as db:
                db.execute("UPDATE terminals_records SET code=? WHERE id='S2-T3'", ("\tlegacy-abc\u3000",))
            self.check_legacy_code()
            self.put(self.bind, self.rule(0, "S1-PRD"))
            self.put(self.update, dict(version=1, enabled=True, role="manager", stations=["S1", "S2"],
                                       hiddenPages=["daily"]))
            self.initial = self.request(history, self.editor)
            self.asset_path = "stations/S1/assets/register/S1-D3"
            self.set_asset("S1-D3", "\ufdfa"*63 + "X")
            self.old_asset = self.request(self.asset_path, self.editor)
        with self.api():
            for check in (self.check_count, self.check_directory, self.check_legacy_code, self.check_terminals,
                          self.check_text, self.check_tools, self.check_assets):
                with self.subTest(step=check.__name__):
                    check()
            saved = self.request(history, self.editor)
            asset = self.request(self.asset_path, self.editor)
            info = dict(username="虚"*112 + secrets.token_hex(8), password=secrets.token_hex(24))
            create_account(self.accounts, **info, role="operator", stations=["S1"])
            with self.assertRaises(Problem) as duplicate:
                create_account(self.accounts, **info, role="operator", stations=["S1"])
            self.assertEqual(duplicate.exception.status, 409)
        with self.api():
            self.assertEqual(self.request(history, self.editor), saved)
            self.assertEqual(self.request(self.asset_path, self.editor), asset)
            self.assertEqual(self.login(self.body)["actorId"], self.target)
            self.assertEqual(self.login(info)["stations"], ["S1"])
            self.assertEqual(len(AccountDirectory(self.accounts).list()), 4)
