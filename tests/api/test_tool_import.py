"""用真实 HTTP 核对虚构工器具的 CSV、导入批次和台账，不直接操作业务库。"""
import csv
import io
import unittest
from urllib.parse import urlencode

if __package__:
    from . import test_http
else:
    import test_http


BASE = "/S1/equipment"
IMPORTS = BASE + "/imports"
TOOLS = BASE + "/tools"
PROJECT = "样表核对组（虚构）"


def worksheet(rows):
    """保留下载表头的列序，模拟表格软件将编辑结果另存为 CSV。"""
    output = io.StringIO(newline="")
    writer = csv.DictWriter(output, fieldnames=list(rows[0]))
    writer.writeheader()
    writer.writerows(rows)
    return output.getvalue()


class ToolImportTest(unittest.TestCase):
    setUp = test_http.ApiTest.setUp
    start_server = test_http.ApiTest.start_server
    stop_server = staticmethod(test_http.ApiTest.stop_server)
    request = test_http.ApiTest.request
    get = test_http.ApiTest.get
    evidence = test_http.ApiTest.evidence

    def edited_rows(self):
        sample = self.get(IMPORTS + "/template", mime="text/csv")
        rows = list(csv.DictReader(io.StringIO(sample, newline="")))
        self.assertEqual(len(rows), 2)
        for n, row in enumerate(rows, 1):
            row.update({"项目部": PROJECT, "编号": f"DEMO-CSV-{n}"})
        rows[0].update({"上次校验日期": "2024-01-31", "检验周期（月）": "1",
                        "备注": '虚构样例,含"引号"\n补充记录'})
        rows[1].update({"台账状态": "送检", "上次校验日期": ""})
        return rows

    def state(self, sid="S1"):
        # 复核两份持久化清单，排除每天重算的剩余天数和提醒状态。
        base = f"/{sid}/equipment"
        tools = self.get(base + "/tools", role="manager")
        batches = self.get(base + "/imports", role="manager")
        self.assertEqual((tools["stationId"], batches["stationId"]), (sid, sid))
        return ({entry["id"]: (entry["code"], entry["version"]) for entry in tools["items"]},
                batches["items"])

    def preview(self, text):
        return self.request("POST", IMPORTS + "/preview", dict(csv=text))

    def confirm(self, text, preview, status=200):
        return self.request("POST", IMPORTS + "/confirm",
                            dict(csv=text, version=preview["version"]), status=status)

    def test_edited_template_to_batch_and_current_register(self):
        before, other = self.state(), self.state("S2")
        self.assertEqual(before[1], [])
        rows = self.edited_rows()
        text = worksheet(rows)
        preview = self.preview(text)
        self.assertEqual((preview["stationId"], preview["total"], preview["valid"],
                          preview["invalid"], preview["duplicates"]), ("S1", 2, 2, 0, 0))
        self.assertTrue(preview["version"])
        self.assertEqual([row["line"] for row in preview["rows"]], [2, 4])
        self.assertEqual([row["nextCheckDate"] for row in preview["rows"]], ["2024-02-29", None])
        for action, body in (("preview", dict(csv=text)), ("confirm", dict(csv=text, version=preview["version"]))):
            for role in ("reviewer", "manager"):
                self.request("POST", IMPORTS + "/" + action, body, role=role, status=403)
            self.request("POST", "/S2/equipment/imports/" + action, body, status=403)
        self.assertEqual(self.state(), before)
        self.assertEqual(self.state("S2"), other)

        batch = self.confirm(text, preview)
        self.assertEqual((batch["stationId"], batch["total"], batch["imported"]), ("S1", 2, 2))
        path = IMPORTS + "/" + batch["id"]
        self.assertEqual(self.get(path, role="reviewer"), batch)
        ids = [row["toolId"] for row in batch["rows"]]
        self.assertEqual(len(ids), len(rows))
        self.assertEqual(len(set(ids)), len(rows))
        tools, summaries = self.state()
        self.assertEqual(summaries, [{k: v for k, v in batch.items() if k != "rows"}])
        self.assertEqual(set(tools) - set(before[0]), set(ids))
        self.assertEqual({key: tools[key] for key in before[0]}, before[0])
        self.assertEqual({tool["id"] for tool in self.get(BASE)["tools"]}, set(tools))
        for source, checked, snapshot in zip(rows, preview["rows"], batch["rows"]):
            self.assertEqual(checked["errors"], [])
            self.assertEqual(snapshot["code"], source["编号"])
            self.assertEqual(snapshot["remarks"], source["备注"])
            detail = self.get(TOOLS + "/" + snapshot["toolId"], role="reviewer")
            self.assertEqual((detail["stationId"], detail["id"]), ("S1", snapshot["toolId"]))
            for field, value in checked.items():
                if field != "errors":
                    self.assertEqual(snapshot[field], value, field)
                    if field != "line":
                        self.assertEqual(detail[field], value, field)
            self.assertEqual(detail["history"], [{k: v for k, v in snapshot.items()
                                                  if k not in ("line", "toolId")}])
            self.get("/S2/equipment/tools/" + snapshot["toolId"], role="manager", status=404)
        query = urlencode(dict(project=PROJECT, status="testing", dueStatus="missing"))
        filtered = self.get(TOOLS + "?" + query)
        self.assertIn(PROJECT, filtered["projects"])
        self.assertEqual([entry["id"] for entry in filtered["items"]], [ids[1]])
        self.get("/S2/equipment/imports/" + batch["id"], role="manager", status=404)

        tool = TOOLS + "/" + ids[0]
        change = dict(version=batch["rows"][0]["version"], code="DEMO-CSV-NEW", cycleMonths=13)
        updated = self.request("PUT", tool, change)
        self.assertEqual(updated["nextCheckDate"], "2025-02-28")
        self.request("PUT", tool, dict(change, code="DEMO-CSV-STALE"), status=409)
        self.stop_server(self.server)
        self.start_server()
        self.assertEqual(self.get(path, role="manager"), batch)
        self.assertEqual(self.get(IMPORTS)["items"], summaries)
        current = self.get(tool)
        self.assertEqual(current["history"], updated["history"])
        self.assertEqual((current["code"], current["version"]), (change["code"], 2))
        self.assertEqual(self.state("S2"), other)
        self.evidence(imported=len(ids), lines=[r["line"] for r in batch["rows"]],
                      currentVersion=current["version"], snapshotVersion=batch["rows"][0]["version"])

    def test_overlapping_batches_recheck_all_rows_and_allow_corrected_retry(self):
        before, other = self.state(), self.state("S2")
        rows = self.edited_rows()
        candidate = worksheet(rows)
        pending = self.preview(candidate)
        self.assertTrue(pending["version"])

        # 第一行合法，第二行有错。无有效预检版本及拿旧版本确认时都不可入库。
        invalid = worksheet([rows[0], {**rows[1], "检验周期（月）": "0"}])
        rejected = self.preview(invalid)
        self.assertEqual((rejected["valid"], rejected["invalid"], rejected["duplicates"]), (1, 1, 0))
        self.assertIsNone(rejected["version"])
        self.assertEqual(rejected["rows"][0]["errors"], [])
        self.assertTrue(rejected["rows"][1]["errors"])
        self.confirm(invalid, rejected, status=400)
        self.confirm(invalid, pending, status=409)
        self.assertEqual(self.state(), before)

        # 另一个合法批次先占用第二行的编号，模拟两份文件交错操作。
        competing = worksheet([{**rows[0], "编号": "DEMO-CSV-OTHER"},
                               {**rows[1], "编号": rows[1]["编号"].lower()}])
        first = self.confirm(competing, self.preview(competing))
        after_first = self.state()
        self.assertEqual(len(after_first[0]), len(before[0]) + 2)
        self.assertEqual([entry["id"] for entry in after_first[1]], [first["id"]])
        self.confirm(candidate, pending, status=409)
        self.assertEqual(self.state(), after_first)
        duplicate = self.preview(candidate)
        self.assertEqual((duplicate["valid"], duplicate["invalid"], duplicate["duplicates"]), (1, 1, 1))
        self.assertIsNone(duplicate["version"])
        self.assertEqual([row["line"] for row in duplicate["rows"] if row["errors"]], [4])
        self.assertEqual(self.get(TOOLS + "?" + urlencode(dict(q=rows[0]["编号"])))["items"], [])

        rows[1]["编号"] = "DEMO-CSV-REVISED"
        corrected = worksheet(rows)
        retry = self.preview(corrected)
        self.assertEqual(retry["valid"], 2)
        self.assertNotEqual(retry["version"], pending["version"])
        self.confirm(corrected, pending, status=409)
        self.assertEqual(self.state(), after_first)
        second = self.confirm(corrected, retry)
        self.confirm(corrected, retry, status=409)
        tools, batches = self.state()
        self.assertEqual([entry["id"] for entry in batches], [second["id"], first["id"]])
        all_rows = first["rows"] + second["rows"]
        self.assertEqual(len(tools), len(before[0]) + 4)
        self.assertEqual(set(tools) - set(before[0]), {row["toolId"] for row in all_rows})
        for batch in (first, second):
            saved = self.get(IMPORTS + "/" + batch["id"])
            self.assertEqual(saved, batch)
            self.assertEqual([tools[row["toolId"]][0] for row in saved["rows"]],
                             [row["code"] for row in saved["rows"]])
        self.assertEqual(self.state("S2"), other)
        self.evidence(batches=len(batches), added=len(tools) - len(before[0]),
                      duplicates=duplicate["duplicates"], invalid=rejected["invalid"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
