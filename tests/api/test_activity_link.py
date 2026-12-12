"""在独立临时 HTTP 服务中逐笔核对虚构业务变更与本站操作记录。"""
import json
import secrets
import sys
import unittest
from contextlib import contextmanager
from datetime import datetime, timedelta
from pathlib import Path
from urllib.parse import urlencode

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "services" / "api"))
import test_accounts_http
from identity import create_account, test_business

if __package__:
    from .test_asset_register import edit, worksheet
    from .test_inspection_photos import photo
else:
    from test_asset_register import edit, worksheet
    from test_inspection_photos import photo


BASE = "/stations/S1/"
EMPTY = {"items": [], "nextBefore": None}
FIELDS = {"id", "stationId", "at", "role", "actorId", "resource", "action", "subjectId", "version"}


class ActivityLinkTest(unittest.TestCase):
    setUp = test_business.BusinessTest.setUp
    service = test_business.BusinessTest.service

    def request(self, role, path, body=None, status=200, *, method=None):
        result = test_accounts_http.AccountServerTest.request(
            self, path.lstrip("/"), headers=self.headers[role] if role else {},
            method=method or ("POST" if body is not None else "GET"), body=body, status=status)
        if status >= 400:
            self.assertTrue(isinstance(result["error"], str) and result["error"].strip())
        elif path == "/login":
            self.assertRegex(result["actorId"], "^[0-9a-f]{32}$")
            self.actors[result["role"]] = result["actorId"]
        return result

    def send(self, path, body=None, status=200, *, role="operator", method=None):
        return self.request(role, BASE + path, body, status, method=method)

    def page(self, **filters):
        query = "?" + urlencode(filters) if filters else ""
        return self.send("activity" + query, role=self.reader)

    @contextmanager
    def station(self, demo):
        self.actors = {"operator": None, "reviewer": None}
        self.records = []
        with self.service(demo=demo):
            self.reader = "manager"
            if not demo:
                # 夹具已有仅限二站的管理者。另建仅限一站的读取者。
                credentials = dict(username=secrets.token_hex(12), password=secrets.token_urlsafe(32))
                create_account(self.accounts, **credentials, role="manager", stations=["S1"])
                session = self.request(None, "/login", credentials)
                self.reader = "reader"
                self.headers[self.reader] = {"Authorization": "Bearer " + session["token"]}
            self.assertEqual(self.page(), EMPTY)
            yield
            self.unchanged()
            self.assertEqual(self.request("manager", "/stations/S2/activity"), EMPTY)
            if not demo:
                self.send("activity?limit=1", role="manager", status=403)
                self.request(self.reader, "/stations/S2/activity", status=403)

    def unchanged(self):
        self.assertEqual(self.page(), dict(items=self.records, nextBefore=None))

    def changed(self, resource, *changes):
        """按业务写入顺序传入动作、对象、版本和角色，之前的所有行必须保持原样。"""
        page = self.page()
        rows = page["items"]
        self.assertIsNone(page["nextBefore"])
        self.assertEqual(len(rows), len(self.records) + len(changes))
        self.assertEqual(rows[len(changes):], self.records)
        last_id = self.records[0]["id"] if self.records else 0
        for row, (action, subject, version, role) in zip(reversed(rows[:len(changes)]), changes):
            self.assertEqual(set(row), FIELDS)
            self.assertIs(type(row["id"]), int)
            self.assertGreater(row["id"], last_id)
            last_id = row["id"]
            self.assertEqual(datetime.fromisoformat(row["at"]).utcoffset(), timedelta(hours=8))
            self.assertEqual(row, dict(id=last_id, stationId="S1", at=row["at"], role=role,
                                       actorId=self.actors[role], resource=resource, action=action,
                                       subjectId=subject, version=version))
        self.records = rows

    def check_pages(self, limit, resource=None):
        filters = {"resource": resource} if resource else {}
        remaining = [row for row in self.records if not resource or row["resource"] == resource]
        while remaining:
            batch, remaining = remaining[:limit], remaining[limit:]
            cursor = batch[-1]["id"] if remaining else None
            self.assertEqual(self.page(limit=limit, **filters), dict(items=batch, nextBefore=cursor))
            filters["before"] = batch[-1]["id"]
        self.assertEqual(self.page(limit=limit, **filters), EMPTY)

    def test_energy_and_plan_interleaved_pages(self):
        for demo in (True, False):
            with self.subTest(demo=demo), self.station(demo):
                month, day = "2032-02", "2032-02-29"
                plan = "generation/plans/" + month
                supplement = "generation/days/" + day
                revision = "energy/" + day
                baseline = dict(version=0, kwh=90, reason="虚构计划初值")
                reading = dict(kwh=0, reason="虚构零读数")
                update = dict(version=1, kwh=25, reason="虚构日报复核")
                self.send(revision, update, 404, method="PUT")
                self.send(plan, baseline, 403, method="PUT", role="reviewer")
                self.unchanged()
                self.assertNotIn(day, self.send(supplement, reading)["missingDates"])
                self.changed("energy", ("补录发电日报", day, 1, "operator"))
                self.assertEqual(self.send(plan, baseline, method="PUT")["planVersion"], 1)
                self.changed("plan", ("新建发电计划", month, 1, "operator"))
                self.send(supplement, reading, 409)
                self.send(plan, baseline, 409, method="PUT")
                self.send(plan, dict(baseline, version=1), 400, method="PUT")
                self.unchanged()
                self.send(revision, update, method="PUT")
                self.changed("energy", ("修订发电日报", day, 2, "operator"))
                first = self.page(limit=1, resource="energy")
                self.assertEqual(first["nextBefore"], self.records[0]["id"])
                self.send(revision, update, 409, method="PUT")
                self.send(plan, dict(baseline, version=1, kwh=100), method="PUT")
                self.changed("plan", ("修订发电计划", month, 2, "operator"))
                self.send(revision, dict(update, version=2, kwh=30), method="PUT")
                self.changed("energy", ("修订发电日报", day, 3, "operator"))
                # 新修订不应挤入旧游标所指向的下一页。
                self.assertEqual(self.page(limit=1, resource="energy", before=first["nextBefore"]),
                                 dict(items=self.records[-1:], nextBefore=None))
                history = self.send(supplement + "/history")
                self.assertEqual(self.send(revision + "/history"), history[1:])
                self.assertEqual([(r["version"], r["kwh"]) for r in history], [(1, 0), (2, 25), (3, 30)])
                self.assertEqual([r["kwh"] for r in self.send(plan + "/history")], [90, 100])
                self.check_pages(2)
                self.check_pages(2, resource="energy")
                self.check_pages(1, resource="plan")
                self.check_pages(1, resource="site")

    def test_register_preview_and_changed_rows(self):
        register = "assets/register"
        endpoint = register + "/import"
        for demo in (True, False):
            with self.subTest(demo=demo), self.station(demo):
                original = self.send(register)
                a, b, c = original[:3]
                # 两条调整中间夹一条未修改记录。备注内换行不增加业务记录数。
                first = dict(c, note="虚构登记说明，首行\n次行")
                last = dict(a, organization="虚构登记组")
                sheet = worksheet(first, b, last)
                preview = self.send(endpoint, dict(preview=True, csv=sheet))
                self.assertEqual((preview["changed"], preview["unchanged"], preview["invalid"]), (2, 1, 0))
                self.assertEqual(self.send(register), original)
                self.unchanged()
                confirm = dict(preview=False, csv=sheet, previewId=preview["previewId"])
                self.send(endpoint, dict(confirm, csv=worksheet(first, last)), 409)
                self.assertEqual(self.send(register + "/imports"), [])
                self.unchanged()
                batch = self.send(endpoint, confirm)
                self.assertEqual((batch["total"], batch["imported"], batch["unchanged"]), (3, 2, 1))
                expected = [dict(row, version=row["version"] + 1) for row in (first, last)]
                for row in expected:
                    self.assertEqual(self.send(register + "/" + row["id"]), row)
                self.assertEqual(self.send(register + "/" + b["id"] + "/history"), [])
                self.changed("asset", *(("导入设备台账资料", row["id"], row["version"], "operator")
                                        for row in expected))
                clean = self.send(endpoint, dict(preview=True, csv=worksheet(*self.send(register))))
                self.assertEqual((clean["changed"], clean["previewId"]), (0, None))
                path = register + "/" + c["id"]
                self.send(path, edit(c, note="虚构过期调整"), 409, method="PUT")
                self.unchanged()
                current = self.send(path, edit(expected[0], note="虚构单条补充"), method="PUT")
                self.assertEqual(current["version"], c["version"] + 2)
                self.changed("asset", ("修订设备台账资料", c["id"], current["version"], "operator"))
                self.check_pages(2, resource="asset")

    def test_draft_preview_and_site_profile(self):
        for demo in (True, False):
            with self.subTest(demo=demo), self.station(demo):
                state = self.send("organization")
                roles = {row["code"]: row["id"] for row in state["roles"]}
                user = next(row for row in state["users"] if row["enabled"] and row["roleIds"] == [roles["OPS"]])
                draft = dict(version=state["version"], departmentIds=[state["ownerDepartmentId"]],
                             roleIds=[roles["ASSET"]], userIds=[user["id"]])
                preview = self.send("organization/preview", draft)
                self.assertFalse(preview["applied"])
                self.assertEqual(self.send("organization"), state)
                self.unchanged()
                saved = self.send("organization/draft", draft, method="PUT")
                self.assertEqual(saved["version"], state["version"] + 1)
                self.assertFalse(saved["applied"])
                self.assertEqual(self.send("organization/preview"), dict(preview, version=saved["version"]))
                self.changed("organization", ("保存授权草案", "S1", saved["version"], "operator"))
                self.send("organization/draft", draft, 409, method="PUT")
                self.send("organization/draft", dict(draft, version=saved["version"]), 400, method="PUT")
                self.unchanged()

                site = self.send("sites")
                # 这些业务不提供照片上传。用可回读的正文携带纯色 PNG 样例，检查文件名与内容都未进入记录。
                image = photo()
                text = "虚构资料说明 " + image["name"] + " " + image["dataUrl"]
                body = dict(ownerAlias="虚构别名", description=text, status="inactive", version=site["version"])
                self.send("sites", body, 403, role=self.reader, method="PUT")
                updated = self.send("sites", body, method="PUT")
                self.assertEqual(updated["version"], site["version"] + 1)
                self.assertEqual(self.send("sites/history")[0]["description"], text)
                self.changed("site", ("修订站点档案", "S1", updated["version"], "operator"))
                public = json.dumps(self.page(), ensure_ascii=False)
                for value in ("虚构资料说明", image["name"], image["dataUrl"].split(",")[1], body["ownerAlias"]):
                    self.assertNotIn(value, public)
                self.send("sites", body, 409, method="PUT")
                self.send("sites", dict(body, version=updated["version"]), 400, method="PUT")
                self.assertEqual(self.send("sites"), updated)
                self.check_pages(1, resource="organization")
                self.check_pages(1, resource="site")

    def test_category_and_defect_workflow(self):
        categories = "defects/categories"
        steps = (
            ("start", "开始处理缺陷", "operator"),
            ("progress", "记录处理进展", "operator"),
            ("submit", "提交消缺结果", "operator"),
            ("return", "退回消缺结果", "reviewer"),
            ("submit", "提交消缺结果", "operator"),
            ("archive", "消缺归档", "reviewer"),
        )
        for demo in (True, False):
            with self.subTest(demo=demo), self.station(demo):
                device = self.send("devices")[0]
                fields = dict(name="虚构提示缺失", deviceType=device["type"], limitHours=6)
                category = self.send(categories, fields)
                cid = category["id"]
                self.changed("defect", ("新增缺陷类别", cid, 1, "operator"))
                self.send(categories, fields, 409)
                report = dict(deviceId=device["id"], categoryId=cid, description="虚构异常描述")
                defect = self.send("defects", report)
                did = defect["id"]
                self.assertNotEqual(cid, did)
                self.changed("defect", ("登记缺陷", did, 1, "operator"))

                path = categories + "/" + cid
                edit_category = dict(version=category["version"], name="虚构分类调整", enabled=False,
                                     reason="虚构类别合并", limitHours=8)
                self.send(path, edit_category, method="PUT")
                self.assertEqual([row["version"] for row in self.send(path + "/history")], [1, 2])
                self.changed("defect", ("修订缺陷类别", cid, 2, "operator"))
                self.send(path, edit_category, 409, method="PUT")
                self.send("defects", report, 409)
                self.unchanged()

                path = "defects/" + did
                for version, (action, label, role) in enumerate(steps, 2):
                    body = dict(version=defect["version"], action=action, note=f"虚构处理说明 {version}")
                    defect = self.send(path + "/actions", body, role=role)
                    self.assertEqual(defect["version"], version)
                    self.changed("defect", (label, did, version, role))
                self.assertEqual(defect["status"], "archived")
                self.send(path + "/actions", dict(body, version=defect["version"]), 409, role="reviewer")
                history = self.send(path + "/history")
                self.assertEqual([row["action"] for row in history], ["report"] + [step[0] for step in steps])
                actual = [row for row in reversed(self.records) if row["subjectId"] == did]
                self.assertEqual([(row["role"], row["version"]) for row in actual],
                                 [(row["role"], row["version"]) for row in history])
                self.check_pages(3, resource="defect")
                for query in ("resource=defect&resource=asset", "resource=unknown", "limit=0", "before="):
                    self.send("activity?" + query, status=400, role=self.reader)


if __name__ == "__main__":
    unittest.main(verbosity=2)
