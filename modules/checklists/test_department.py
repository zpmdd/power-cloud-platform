"""虚构项目部同月防重，使用隔离临时库和真实回环 HTTP。"""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing, contextmanager
from http.client import HTTPConnection
import json
from secrets import token_hex
from threading import Barrier, Thread
import unittest

import database
import testkit
import server
import test_accounts_http
from domain import Problem
from modules.checklists.test_history_http import SilentHandler


class DepartmentTests(unittest.TestCase):
    setUp = test_accounts_http.AccountServerTest.setUp
    request = test_accounts_http.AccountServerTest.request
    login = test_accounts_http.AccountServerTest.login
    catalog = "stations/S1/sites/trials"
    month = "2027-01"

    @contextmanager
    def running(self, local=False):
        storage = self.business if local else self.demo
        with server.create_server(storage, accounts_path=self.accounts if local else None) as http:
            self.port = http.server_port
            http.RequestHandlerClass = SilentHandler
            thread = Thread(target=http.serve_forever, args=(0.02,), daemon=True)
            thread.start()
            try:
                yield
            finally:
                http.shutdown()
                thread.join()

    def trial(self, name, mode="shared"):
        body = dict(name=name, projectMode=mode, capacityMW=1.5, requestId=token_hex(16))
        return self.request(self.catalog, method="POST", body=body)["stationId"]

    def toggle(self, sid, version, status):
        body = dict(version=version, status=status, ownerAlias="虚构业主", description="虚构测试")
        return self.request(self.catalog + "/" + sid, method="PUT", body=body)

    def path(self, sid, resource):
        return f"stations/{sid}/checklists/{resource}"

    def info(self, sid, month=None, **options):
        return self.request(self.path(sid, "department?month=" + (month or self.month)), **options)

    def body(self, sid, action="save", month=None, **options):
        form = self.request(self.path(sid, "form?month=" + (month or self.month)), **options)
        answers = [] if action == "save" else [
            dict(id=item["id"], result="ok", note="虚构结果") for item in form["items"]]
        return dict(action=action, answers=answers, month=form["month"], templateVersion=form["templateVersion"])

    def post(self, sid, body, **options):
        return self.request(self.path(sid, "reports"), method="POST", body=body, **options)

    def test_shared_draft_blocks_both_actions_even_if_inactive(self):
        with self.running():
            shared = self.trial("月检甲")
            other = self.trial("月检乙")
            same = self.info(shared)
            self.assertEqual(same, dict(self.info("S1"), stationId=shared))
            self.assertFalse(same["occupied"])
            self.assertTrue(self.info(shared, "2026-10")["occupied"])
            self.post(shared, self.body(shared, month="2026-10"), status=409)
            s1 = self.body("S1")
            direct = self.body(other, "submit")
            draft = self.post(shared, self.body(shared))
            self.assertEqual(draft["status"], "draft")
            self.toggle(shared, 1, "inactive")
            self.info(shared, status=403)
            for sid, body in (("S1", s1), (other, direct)):
                self.assertEqual(self.info(sid), dict(same, stationId=sid, occupied=True))
                error = self.post(sid, body, status=409)
                self.assertEqual(error, {"error": "本项目部该月已有月检，不能重复填报。"})
                self.assertEqual(self.request(self.path(sid, "reports?month=" + self.month)), [])
            self.post("S1", self.body("S1", "submit", "2027-02"))
            self.toggle(shared, 2, "active")
            submit = dict(version=draft["version"], action="submit", answers=self.body(shared, "submit")["answers"])
            report = self.path(shared, "reports/" + draft["id"])
            result = self.request(report, method="PUT", body=submit)
            self.assertEqual((result["id"], result["version"], result["status"]), (draft["id"], 2, "submitted"))
            self.request(report, method="PUT", body=submit, status=409)
            self.post("S1", s1, status=409)
            self.post(shared, self.body(shared), status=409)
            self.request(self.path(other, "reports/" + draft["id"]), status=404)

    def test_equal_names_different_codes_and_different_names_shared_code(self):
        with self.running():
            own = self.trial("月检独立", mode="own")
            shared = self.trial("月检共享")
            a = self.info("S1")
            # 只在隔离样例里制造同名/异名，站点项目编号均保持建站时的原值。
            with database.session(self.demo, "demo", write=True) as db:
                db.executemany("UPDATE trial_stations SET project=? WHERE station=?",
                               [(a["project"], own), ("不同展示名（虚构）", shared)])
            self.assertEqual(self.info(own)["project"], a["project"])
            self.assertNotEqual(self.info(own)["projectId"], a["projectId"])
            self.assertNotEqual(self.info(shared)["project"], a["project"])
            self.assertEqual(self.info(shared)["projectId"], a["projectId"])
            self.post("S1", self.body("S1", "submit"))
            self.post(shared, self.body(shared), status=409)
            self.post(own, self.body(own, "submit"))
            self.assertTrue(self.info(own)["occupied"])
            self.assertEqual(self.request(self.path(shared, "history"))["reports"], [])

    def test_dual_mode_access_and_validation(self):
        for local in (False, True):
            with self.subTest(local=local), self.running(local):
                def auth(role):
                    return ({"token": self.login(role, "S1")} if local
                            else {"headers": {"X-Demo-Role": role}})

                operator = auth("operator")
                body = self.body("S1", **operator)
                for q in ("", "?month=2027-13", "?month=2027-01&month=2027-01", "?projectId=PROJECT-S1"):
                    self.request(self.path("S1", "department" + q), status=400, **operator)
                for role in ("reviewer", "manager"):
                    viewer = auth(role)
                    self.assertFalse(self.info("S1", **viewer)["occupied"])
                    self.post("S1", body, status=403, **viewer)
                self.info("S2", status=403, **operator)
                self.post("S1", dict(body, projectId="PROJECT-S2"), status=400, **operator)
                self.post("S1", dict(body, templateVersion=0), status=409, **operator)
                self.post("S1", dict(body, action="submit"), status=400, **operator)
                self.assertFalse(self.info("S1", **operator)["occupied"])
                self.post("S1", body, **operator)
                self.post("S1", body, status=409, **operator)
                self.assertTrue(self.info("S1", **operator)["occupied"])
                if local:
                    self.request(self.catalog, status=403, **operator)
                    self.info("S1", status=403, token=self.login("manager", "S2"))

    def test_competing_stations_commit_once(self):
        with self.running():
            shared = self.trial("并发")
            ready = Barrier(2)
            requests = [("S1", self.body("S1")), (shared, self.body(shared, "submit"))]

            def write(pair):
                sid, body = pair
                with closing(HTTPConnection("127.0.0.1", self.port, timeout=8)) as conn:
                    ready.wait(timeout=5)
                    conn.request("POST", "/api/" + self.path(sid, "reports"), json.dumps(body),
                                 {"Content-Type": "application/json", "X-Demo-Role": "operator"})
                    response = conn.getresponse()
                    return response.status, json.load(response)

            with ThreadPoolExecutor(max_workers=2) as pool:
                results = sorted(pool.map(write, requests), key=lambda pair: pair[0])
            self.assertEqual([v[0] for v in results], [200, 409])
            self.assertEqual(results[1][1], {"error": "本项目部该月已有月检，不能重复填报。"})
            winner = results[0][1]
            with database.session(self.demo, "demo", write=True) as db:
                self.assertEqual(db.execute("SELECT stationId,id FROM checklists_reports WHERE month=?",
                                            (self.month,)).fetchall(), [(winner["stationId"], winner["id"])])
                self.assertEqual(db.execute("SELECT projectId,reportId FROM checklists_project_months WHERE month=?",
                                            (self.month,)).fetchall(), [("PROJECT-S1", winner["id"])])
                self.assertEqual(db.execute("SELECT subjectId FROM activity_records WHERE resource='monthlyCheck'")
                                 .fetchall(), [(winner["id"],)])

    def test_rollback_releases_month_and_database_rejects_unregistered_insert(self):
        with self.running():
            shared = self.trial("回滚")
            with database.session(self.demo, "demo", write=True) as db:
                testkit.reject_write(db, "stop_activity", "activity_records")
            self.post("S1", self.body("S1", "submit"), status=503)
            self.assertFalse(self.info(shared)["occupied"])
            with database.session(self.demo, "demo", write=True) as db:
                testkit.allow_write(db, "stop_activity")
            self.post(shared, self.body(shared))
            with database.session(self.demo, "demo", write=True) as db:
                with self.assertRaises(database.IntegrityError):
                    db.execute("INSERT INTO checklists_project_months VALUES(?,?,?,?)",
                               ("PROJECT-S1", self.month, "S1", "another"))
            # 跨表对应关系由原生连接在提交时核对，失败后原件与登记均不变。
            before = self.originals()
            for action in ("insert", "update"):
                with self.subTest(action=action):
                    with self.assertRaisesRegex(Problem, "登记与原件不符") as caught:
                        with database.session(self.demo, "demo", write=True) as db:
                            if action == "insert":
                                self.copy_report(db, shared)
                            else:
                                db.execute("UPDATE checklists_reports SET month=? WHERE stationId='S1'", (self.month,))
                    self.assertEqual(caught.exception.status, 409)
                    self.assertEqual(self.originals(), before)
            with database.session(self.demo, "demo") as db:
                self.assertEqual(testkit.orphans(db), [])

    def copy_report(self, db, shared, *, legacy=False):
        sql = """INSERT INTO checklists_reports
            SELECT 'S1','another',project,month,status,version,templateVersion,snapshot,answers,
                   createdAt,updatedAt,submittedAt
            FROM checklists_reports WHERE stationId=? AND month=?"""
        if legacy:
            # 构造登记机制启用之前的原件，直接写入尚无登记表的测试库。
            db._query(sql.replace("?", "%s"), (shared, self.month))
        else:
            db.execute(sql, (shared, self.month))

    def legacy(self, conflict=False):
        # 还原增加项目部约束前的月检结构，保留每一份原件及复核。
        with database.session(self.demo, "demo", prepare=True) as db:
            testkit.drop_table(db, "checklists_project_months")
            if conflict:
                self.copy_report(db, self.shared, legacy=True)

    def originals(self):
        with database.session(self.demo, "demo", write=True) as db:
            return [sorted(db.execute(f"SELECT * FROM {table}"), key=repr)
                    for table in ("checklists_reports", "checklists_reviews", "activity_records")]

    def test_upgrade_keeps_original_review_history_and_export_after_restarts(self):
        def read():
            history = self.request(self.path("S1", "history?reviewStatus=confirmed"))
            return (self.request(self.path("S1", "form?month=2026-10")), self.request(review),
                    history, self.request(self.path("S1", "export?reviewStatus=confirmed&snapshot=" + history["snapshot"])))

        with self.running():
            self.shared = self.trial("旧站")
            self.post(self.shared, self.body(self.shared))
            self.toggle(self.shared, 1, "inactive")
            original = self.request(self.path("S1", "form?month=2026-10"))
            review = self.path("S1", "reports/" + original["id"] + "/review")
            self.request(review, method="POST", headers={"X-Demo-Role": "reviewer"},
                         body=dict(action="confirm", requestId=token_hex(16), version=0,
                                   sourceDigest=original["review"]["sourceDigest"],
                                   reportVersion=original["version"], note="虚构复核意见"))
            before = read()
        self.legacy()
        raw = self.originals()
        for _ in range(2):
            with self.running():
                self.assertEqual(read(), before)
                self.assertTrue(self.info("S1")["occupied"])
                self.post("S1", self.body("S1", "submit"), status=409)
                self.assertEqual(self.originals(), raw)

    def test_legacy_duplicate_fails_startup_without_overwriting_either_report(self):
        with self.running():
            self.shared = self.trial("历史重复")
            self.post(self.shared, self.body(self.shared))
        self.legacy(conflict=True)
        raw = self.originals()
        for _ in range(2):
            with self.assertRaisesRegex(Problem, "同项目部同月重复记录") as problem:
                with self.running():
                    self.fail("不得接受重复的历史月检")
            self.assertEqual(problem.exception.status, 409)
            self.assertEqual(self.originals(), raw)

    def test_conflicting_index_entry_is_not_silently_reassigned(self):
        with self.running():
            self.post("S1", self.body("S1"))
        raw = self.originals()
        with database.session(self.demo, "demo", write=True) as db:
            db.execute("UPDATE checklists_project_months SET projectId='PROJECT-S2' WHERE month=?", (self.month,))
        with self.assertRaisesRegex(Problem, "登记与原件不符"):
            with self.running():
                self.fail("错误登记不能自动改归属")
        self.assertEqual(self.originals(), raw)
        with database.session(self.demo, "demo", write=True) as db:
            self.assertEqual(db.execute("SELECT projectId FROM checklists_project_months WHERE month=?",
                                        (self.month,)).fetchone(), ("PROJECT-S2",))
