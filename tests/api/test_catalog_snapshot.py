"""在独立 HTTP 服务中核对虚构终端、生产方案和已提交月检的清单版本。"""
import csv
import io
import unittest
from typing import NamedTuple
from urllib.parse import urlencode

if __package__:
    from . import test_check_activity, test_production_link
else:
    import test_check_activity
    import test_production_link


class Catalog(NamedTuple):
    query: str
    export: str
    field: str = "snapshot"


def terminals(**filters):
    suffix = "?" + urlencode(filters) if filters else ""
    return Catalog("terminals?" + urlencode(dict(filters, includeSnapshot=1)), "terminals/export" + suffix)


def plans(**filters):
    suffix = "?" + urlencode(filters) if filters else ""
    return Catalog("production", "production/plans/export" + suffix, "plansSnapshot")


def checks(**filters):
    suffix = "?" + urlencode(filters) if filters else ""
    return Catalog("checklists/history" + suffix, "checklists/export" + suffix)


class CatalogSnapshotTest(unittest.TestCase):
    # 复用两种身份、独立临时库及真实写入。每笔保存同时核对只读角色、跨站、旧版本和操作记录。
    setUp = test_check_activity.CheckActivityTest.setUp
    save = test_check_activity.CheckActivityTest.save

    def get(self, path, site="S1", status=200):
        role = self.api.reader if site == "S1" else "manager"
        return self.api.request(role, f"/stations/{site}/{path}", status=status)

    def read(self, catalog, site="S1"):
        result = self.get(catalog.query, site)
        self.assertEqual(result["stationId"], site)
        self.assertRegex(result.get(catalog.field, ""), r"^[0-9a-f]{64}\Z")
        return result

    def download(self, catalog, snapshot, *, site="S1", status=200):
        separator = "&" if "?" in catalog.export else "?"
        result = self.get(catalog.export + separator + "snapshot=" + snapshot, site, status)
        if status == 409:
            self.assertIn("刷新", result["error"])
        if status != 200:
            return
        # 原客户端不传版本，在没有并发更新时应当得到完全相同的文件。
        self.assertEqual(result, self.get(catalog.export, site))
        table = csv.DictReader(io.StringIO(result, newline=""), strict=True)
        first = table.fieldnames[0]
        rows = list(table)
        for row in rows:
            self.assertEqual(row[first], site)
            self.assertNotIn(None, row)
            self.assertNotIn(None, row.values())
        return rows

    def current(self, catalog, previous=None):
        if previous is not None:
            self.download(catalog, previous[catalog.field], status=409)
        page = self.read(catalog)
        if previous is not None:
            self.assertNotEqual(page[catalog.field], previous[catalog.field])
        return page, self.download(catalog, page[catalog.field])

    def test_station_and_query_scope(self):
        for demo in (True, False):
            with self.subTest(demo=demo), self.api.station(demo):
                for catalog in (terminals(), plans(), checks()):
                    with self.subTest(query=catalog.query):
                        page, rows = self.current(catalog)
                        self.assertTrue(rows)
                        self.assertEqual(self.api.send(catalog.query, role="reviewer"), page)
                        token = page[catalog.field]
                        self.download(catalog, token, site="S2", status=409)
                        other = self.read(catalog, "S2")[catalog.field]
                        self.download(catalog, other, site="S2")
                        for bad in ("", "a" * 63, "A" * 64, token + "&snapshot=" + token):
                            self.download(catalog, bad, status=400)
                        for path in (catalog.query, catalog.export + "?snapshot=" + other):
                            self.api.request("operator", "/stations/S2/" + path, status=403)
                            if not demo:
                                self.api.request(self.api.reader, "/stations/S2/" + path, status=403)
                                self.api.request(None, "/stations/S2/" + path, status=401)

                # 两次查询都是空集，也不能把已有版本用于另一组条件。
                for original, changed in ((terminals(name="虚构空集甲"), terminals(name="虚构空集乙")),
                                          (checks(month="2032-01"), checks(month="2032-02"))):
                    token = self.read(original)["snapshot"]
                    self.download(changed, token, status=409)
                    self.download(original, token, site="S2", status=409)

    def test_terminal_edits_status_and_binding(self):
        fields = dict(code="DEMO-CATALOG-A", name="虚构点检甲", taskType="inspection")
        disabled = terminals(code=fields["code"], status="disabled")
        enabled = terminals(code=fields["code"], status="enabled")
        for demo in (True, False):
            with self.subTest(demo=demo), self.api.station(demo):
                other = self.read(terminals(), "S2")
                empty, rows = self.current(disabled)
                self.assertEqual(rows, [])
                created = self.save("terminals", fields, "terminal", "新增终端")
                path = "terminals/" + created["id"]
                page, rows = self.current(disabled, empty)
                raw = self.get("terminals?" + urlencode(dict(code=fields["code"], status="disabled")))
                self.assertEqual(page["items"], raw)
                self.assertEqual([row["终端名称"] for row in rows], [fields["name"]])
                self.download(terminals(code=fields["code"]), page["snapshot"], status=409)
                initial = page
                for version, name in enumerate(("虚构点检乙", fields["name"]), 1):
                    edit = dict(fields, version=version, name=name)
                    self.save(path, edit, "terminal", "修订终端档案", method="PUT")
                    page, rows = self.current(disabled, page)
                    self.assertEqual([(r["终端名称"], r["版本"]) for r in rows], [(name, str(version + 1))])
                self.download(disabled, initial["snapshot"], status=409)

                # 未确认的启用不能改变原列表。确认后分别重查移出和移入的集合。
                before = self.read(enabled)
                change = dict(version=3, status="enabled", confirmed=False)
                self.api.send(path + "/status", change, 400, method="PUT")
                self.assertEqual(self.read(disabled), page)
                self.save(path + "/status", dict(change, confirmed=True), "terminal", "启用终端", method="PUT")
                removed, rows = self.current(disabled, page)
                self.assertEqual((removed["items"], rows), ([], []))
                active, rows = self.current(enabled, before)
                self.assertEqual([row["终端编号"] for row in rows], [fields["code"]])
                people = self.get("terminals/people")[:2]
                self.assertEqual(len(people), 2)
                for person in people:
                    body = dict(version=active["items"][0]["version"], personId=person["id"], confirmed=True)
                    self.save(path + "/binding", body, "terminal", "调整终端绑定", method="PUT")
                    active, rows = self.current(enabled, active)
                    self.assertEqual(active["items"][0]["boundPerson"], person)
                    self.assertEqual(rows[0]["版本"], str(body["version"] + 1))
                off = dict(version=active["items"][0]["version"], status="disabled", confirmed=True)
                self.save(path + "/status", off, "terminal", "停用终端", method="PUT")
                returned, rows = self.current(disabled, removed)
                self.assertEqual(returned["items"][0]["id"], created["id"])
                self.assertEqual([row["版本"] for row in rows], [str(off["version"] + 1)])
                self.assertEqual(self.current(enabled, active)[1], [])

                # 原终端换号后另建同名、同号、同版本的档案，清单仍只有一行，档案主键已经变化。
                rename = dict(fields, code="DEMO-CATALOG-B", version=returned["items"][0]["version"])
                self.save(path, rename, "terminal", "修订终端档案", method="PUT")
                replacement = self.save("terminals", fields, "terminal", "新增终端")
                self.assertNotEqual(replacement["id"], created["id"])
                current, rows = self.current(disabled, initial)
                self.assertEqual([item["id"] for item in current["items"]], [replacement["id"]])
                self.assertEqual([r["版本"] for r in rows], ["1"])
                self.assertEqual(self.read(terminals(), "S2"), other)

    def test_whole_plan_catalog_excludes_task_progress(self):
        fields = dict(test_production_link.template("虚构青松"), category="虚构统计", description="虚构说明甲")
        selected = plans(q="青松", category=fields["category"])
        path = "production/plans"
        for demo in (True, False):
            with self.subTest(demo=demo), self.api.station(demo):
                other = self.read(selected, "S2")
                plan = self.save(path, fields, "production", "新增生产方案")
                page, rows = self.current(selected)
                self.assertIn(plan, page["plans"])
                self.assertEqual([row["生产方案编号"] for row in rows], [plan["id"]])
                self.assertEqual([p["id"] for p in self.get(path + "?" + urlencode({"q": "青松"}))], [plan["id"]])

                # 筛选在客户端完成。增加未命中的方案也改变整份目录，重查后原筛选仍只有同一行。
                self.save(path, dict(fields, name="虚构白桦"), "production", "新增生产方案")
                page, same = self.current(selected, page)
                self.assertEqual(same, rows)
                self.assertEqual(self.download(plans(q="白桦"), page["plansSnapshot"])[0]["方案名称"], "虚构白桦")
                original = page["plansSnapshot"]
                for change in (dict(description="虚构说明乙"), {}, dict(category="虚构归类"), {}):
                    body = dict(fields, version=plan["version"], reason="虚构目录修订", **change)
                    plan = self.save(path + "/" + plan["id"], body, "production", "修订生产方案", method="PUT")
                    page, rows = self.current(selected, page)
                    self.assertIn(plan, page["plans"])
                    expected = [] if plan["category"] != fields["category"] else [
                        (plan["id"], str(plan["version"]), plan["description"])]
                    self.assertEqual([(r["生产方案编号"], r["方案版本"], r["方案说明"]) for r in rows], expected)
                self.download(selected, original, status=409)

                # 同一方案下达并提交工单，tasks 已变化，原目录仍然有效。
                task = self.save("production/tasks", test_production_link.order(plan), "production", "下达生产任务")
                submit = dict(action="submit", version=task["version"], note="虚构结果",
                              itemResults=dict(memo="虚构资料", count=1, state="待核对"))
                done = self.save("production/tasks/" + task["id"] + "/actions", submit, "production", "提交生产结果")
                changed = self.read(selected)
                self.assertIn(done, changed["tasks"])
                self.assertNotEqual(changed["tasks"], page["tasks"])
                self.assertEqual(changed["plansSnapshot"], page["plansSnapshot"])
                self.assertEqual(self.download(selected, page["plansSnapshot"]), rows)
                self.assertEqual(self.read(selected, "S2"), other)

    def test_monthly_submission_keeps_drafts_and_options_out_of_export(self):
        for demo in (True, False):
            with self.subTest(demo=demo), self.api.station(demo):
                other = self.read(checks(), "S2")
                form = self.get("checklists/form?month=2026-11")
                first = form["items"][0]
                filters = dict(project=form["project"], categoryId=first["categoryId"], itemId=first["id"])
                selected = checks(**filters)
                october = checks(month="2026-10", **filters)
                november = checks(month=form["month"], **filters)
                original, rows = self.current(selected)
                self.assertEqual([r["年月"] for r in rows], ["2026-10"])
                fixed, before = self.current(october)
                self.assertEqual(before, rows)
                self.download(october, original["snapshot"], status=409)
                padded = checks(**dict(filters, project=" " + form["project"] + " "))
                self.assertEqual(self.download(padded, original["snapshot"]), rows)
                empty = self.read(november)
                self.assertEqual(empty["reports"], [])
                self.download(november, empty["snapshot"], status=404)
                single = "checklists/reports/" + original["reports"][0]["id"] + "/export"
                frozen = self.get(single)

                # 新月份、未提交的检查结果可以出现在查询页，不能改变已有下载。
                answer = dict(id=first["id"], result="issue", note='虚构说明,"甲"\n待复查')
                body = dict(month=form["month"], templateVersion=form["templateVersion"],
                            action="save", answers=[dict(answer, note="虚构初稿")])
                draft = self.save("checklists/reports", body, "monthlyCheck", "保存月检草稿")
                path = "checklists/reports/" + draft["id"]
                draft_page = self.read(selected)
                self.assertNotEqual(draft_page["options"]["months"], original["options"]["months"])
                self.assertEqual(draft_page["reports"][0]["status"], "draft")
                self.assertEqual(draft_page["snapshot"], original["snapshot"])
                edit = dict(action="save", version=draft["version"], answers=[answer])
                draft = self.save(path, edit, "monthlyCheck", "保存月检草稿", method="PUT")
                self.assertEqual(self.read(selected)["snapshot"], original["snapshot"])
                self.assertEqual(self.download(selected, original["snapshot"]), rows)
                self.get(path + "/export", status=409)
                self.get("checklists/export?status=draft", status=409)

                # 提交后，先前的空集和跨月查询都过期。十月和已冻结的单张文件不变。
                remaining = [dict(id=item["id"], result="ok", note="") for item in form["items"][1:]]
                submit = dict(action="submit", version=draft["version"], answers=remaining)
                done = self.save(path, submit, "monthlyCheck", "提交月检报告", method="PUT")
                # 旧下载调用仍取当前结果，携带旧版本则必须先重查。
                legacy = list(csv.DictReader(io.StringIO(self.get(selected.export), newline="")))
                page, updated = self.current(selected, original)
                latest, added = self.current(november, empty)
                self.assertEqual(updated, added + rows)
                self.assertEqual(legacy, updated)
                self.assertEqual(page["summary"]["reportCount"], 2)
                self.assertEqual(latest["reports"][0]["matchingItems"], done["items"][:1])
                self.assertEqual([(r["年月"], r["项目编号"], r["填报版本"], r["检查结果"], r["备注"]) for r in added],
                                 [(form["month"], first["id"], str(done["version"]), "异常", answer["note"])])
                self.assertEqual(self.download(october, fixed["snapshot"]), before)
                self.assertEqual(self.get(single), frozen)
                self.assertEqual(self.read(checks(), "S2"), other)


if __name__ == "__main__":
    unittest.main()
