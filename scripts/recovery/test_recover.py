"""仅在临时目录生成虚构数据，服务退出后才启动离线核对。"""
import io
import os
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import time
import unittest
from contextlib import closing, redirect_stderr, redirect_stdout
from hashlib import sha256
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

if __package__:
    from . import recover
else:
    import recover
from identity import test_business
from modules.evidence.test_evidence import png, upload


def backup(source, target):
    with closing(sqlite3.connect(source.as_uri() + "?mode=ro", uri=True)) as db, \
            closing(sqlite3.connect(target)) as copy:
        db.backup(copy)


def fingerprint(path):
    info = path.stat()
    return info.st_ino, info.st_mtime_ns, info.st_ctime_ns, sha256(path.read_bytes()).digest()


class CommandTest(unittest.TestCase):
    def command(self, *args, error=None):
        stream = io.StringIO()
        with redirect_stdout(stream), redirect_stderr(stream):
            status = recover.main(list(map(str, args)))
        output = stream.getvalue()
        self.assertEqual(status, int(error is not None), output)
        if error is not None:
            self.assertIn(error, output)
        for hidden in (str(self.root), "虚构色块", "S1-D1", "S1-T1106", "Traceback"):
            self.assertNotIn(hidden, output)
        return output


class ServiceTest(CommandTest):
    service = test_business.BusinessTest.service
    request = test_business.BusinessTest.request

    def setUp(self):
        test_business.BusinessTest.setUp(self)
        self.root = self.demo.parent

    def cli(self, *args):
        start = time.perf_counter()
        result = subprocess.run([sys.executable, "-E", "-B", recover.__file__, *args],
                                cwd=self.root, capture_output=True, text=True, timeout=20)
        seconds = time.perf_counter() - start
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertFalse(result.stderr)
        self.assertNotIn(str(self.root), result.stdout)
        return seconds

    def test_two_offline_chains(self):
        for demo in (True, False):
            with self.subTest(demo=demo):
                self.exercise(demo)
        self.command("manifest", self.accounts, "-o", self.root / "ignored", error="账号库")
        self.command("delta", self.demo, self.business, "-o", self.root / "ignored", error="业务模式")
        self.assertFalse((self.root / "ignored").exists())

    def exercise(self, demo):
        folder = self.root / ("演示" if demo else "账号")
        folder.mkdir()
        first, added, latest = [folder / f"虚构快照 #{i} ?.sqlite" for i in range(3)]
        source = self.demo if demo else self.business
        url = "/stations/S1/assets/register/S1-D1/attachments"
        with self.service(demo=demo):
            self.assertEqual(self.request("reviewer", url)["items"], [])
        backup(source, first)

        image = png(128 * 1024)
        with self.service(demo=demo):
            entry = dict(upload(image), registerVersion=1, version=0, requestId=uuid4().hex)
            self.request("reviewer", url, entry, 403)
            self.request("operator", url.replace("S1", "S2"), entry, 403)
            receipt = self.request("operator", url, entry)
            self.assertEqual(self.request("operator", url, entry), receipt)
            self.request("operator", url, dict(entry, requestId=uuid4().hex), 409)
            self.request("operator", "/stations/S1/training/records/S1-T1106/photos",
                         dict(version=1, photos=[upload(png())]))
            self.request("operator", "/stations/S1/tasks", dict(planId="S1-P1"))
            self.request("operator", "/stations/S1/tasks", dict(planId="S1-P1", planVersion=1))
            path = "/production/dispatch"
            batch = dict(preview=True, projectId="PROJECT-S1", items=[
                dict(stationId="S1", planId="S1-PP1", planVersion=1,
                     startDate="2026-11-03", endDate="2026-11-08")])
            preview = self.request("operator", path, batch)
            order = self.request("operator", path, dict(
                batch, preview=False, requestId=uuid4().hex, snapshot=preview["snapshot"]))
            task = "/stations/S1/production/tasks/" + order["tasks"][0]["id"]
            submitted = self.request("operator", task + "/submissions", dict(
                version=1, action="submit", note="虚构提交", itemResults={"summary": "已整理"},
                photos=[upload(png())]))
        backup(source, added)
        # 删除场景选用临时插入的日期，服务重启会补回内置的示例日期。
        with closing(sqlite3.connect(added)) as db, db:
            db.execute("INSERT INTO daily VALUES ('S1','2024-02-29',27,1)")
        backup(added, latest)
        with closing(sqlite3.connect(latest)) as db, db:
            db.execute("UPDATE daily SET kwh=kwh+1 WHERE station='S2' AND day='2026-11-01'")
            updated = db.execute("SELECT kwh FROM daily WHERE station='S2' AND day='2026-11-01'").fetchone()[0]
            self.assertEqual(db.execute("DELETE FROM daily WHERE station='S1' AND day='2024-02-29'").rowcount, 1)

        originals = {p: fingerprint(p) for p in (source, first, added, latest, self.accounts)}
        manifests = [folder / f"{i}.json" for i in range(3)]
        for db, manifest in zip((first, added, latest), manifests):
            self.cli("manifest", db, "-o", manifest)
            content = manifest.read_text()
            self.assertNotIn(entry["requestId"], content)
            self.assertNotIn("S1-D1", content)
            self.assertNotIn(str(folder), content)
            self.assertEqual(recover.load_manifest(manifest)["mode"], "demo" if demo else "account")

        full, one, two, result = [folder / name for name in ("base", "one", "two", "result")]
        times = [self.cli("full", first, "-o", full),
                 self.cli("delta", first, added, "-o", one),
                 self.cli("delta", added, latest, "-o", two),
                 self.cli("restore", full, one, two, "-m", manifests[2], "-o", result)]
        self.cli("verify", result, latest, "--exact", "-m", manifests[2])
        tables, rows = recover.business.compare(latest, result)
        self.assertEqual(recover.training.compare(latest, result)[2], 1)
        self.assertEqual(result.read_bytes(), latest.read_bytes())
        with closing(sqlite3.connect(result.as_uri() + "?mode=ro", uri=True)) as db:
            self.assertTrue(db.execute("SELECT content FROM assets_register_attachments").fetchone()[0] == image)
            self.assertEqual(db.execute("SELECT content FROM training_photos").fetchone()[0], png())
            self.assertIsNone(db.execute("SELECT * FROM daily WHERE station='S1' AND day='2024-02-29'").fetchone())

        artifacts = {p: fingerprint(p) for p in (full, one, two, result, *manifests)}
        runtime_accounts = folder / "identity-copy"
        backup(self.accounts, runtime_accounts)
        for i, before in enumerate((first, added, latest)):
            recovered = result
            if i < 2:
                recovered = folder / f"rollback-{i}"
                self.cli("restore", *(full, one)[:i+1], "-m", manifests[i], "-o", recovered)
            self.assertTrue(before.read_bytes() == recovered.read_bytes())
            # 另取运行件，不让服务初始化改动离线核对过的副本。
            runtime = folder / f"runtime-{i}"
            shutil.copyfile(recovered, runtime)
            with patch.object(self, "demo" if demo else "business", runtime), \
                    patch.object(self, "accounts", runtime_accounts), self.service(demo=demo):
                self.assertEqual(self.request("reviewer", url)["items"], [receipt] if i else [])
                if i:
                    self.assertEqual(self.request("operator", path + "/" + order["requestId"]), order)
                    self.assertEqual(self.request("reviewer", task), submitted)
                else:
                    self.request("operator", path + "/" + order["requestId"], status=404)
                days = self.request("operator", "/stations/S1/energy?month=2024-02")["days"]
                self.assertEqual([day["kwh"] for day in days], [27] if i == 1 else [])
                other = self.request("manager", "/stations/S2/energy?month=2026-11")
                self.assertEqual(other["days"][0]["kwh"], updated if i == 2 else updated - 1)
        self.assertEqual(artifacts, {p: fingerprint(p) for p in artifacts})
        self.check_twins(added, manifests[1])
        for index, (statement, reason) in enumerate((
                ("UPDATE tasks SET station=NULL WHERE id IN (SELECT task FROM task_item_snapshots)", "巡检工单站点"),
                ("UPDATE tasks SET station=' '", "巡检工单站点"),
                ("UPDATE tasks SET station='other'", "巡检工单站点"),
                ("DELETE FROM tasks WHERE id IN (SELECT task FROM task_item_snapshots)", "巡检项目缺少"),
                ("UPDATE production_tasks SET items='[]'", "生产工单执行项"),
                ("UPDATE production_tasks SET itemResults='{}'", "生产工单执行项"),
                ("UPDATE production_tasks SET result='虚构异常说明'", "生产工单执行项"),
                ("UPDATE production_tasks SET version=3 WHERE version=2", "生产工单流转"),
                ("UPDATE production_tasks SET status='archived' WHERE version=2", "生产工单流转"),
                ("UPDATE production_tasks SET history='[]' WHERE version=2", "生产工单流转"),
                ("UPDATE production_photos SET content=zeroblob(size)", "生产附图"),
                ("DELETE FROM production_photo_refs", "生产附图"),
                ("DELETE FROM production_project_batches", "项目派发回执"),
                ("DELETE FROM checklists_project_months", "月检项目部"))):
            damaged = folder / f"damaged-{index}"
            backup(added, damaged)
            with closing(sqlite3.connect(damaged)) as db, db:
                self.assertGreater(db.execute(statement).rowcount, 0)
            output = folder / "invalid.json"
            self.command("manifest", damaged, "-o", output, error=reason)
            self.assertFalse(output.exists())
            if reason in ("生产工单流转", "生产工单执行项", "巡检工单站点", "巡检项目缺少"):
                # 不能先复制异常件，把它自身当成新基准。
                for operation, inputs in (("full", [damaged]), ("delta", [first, damaged]),
                                          ("verify", [damaged, "-m", manifests[1], "--exact"])):
                    args = [] if operation == "verify" else ["-o", output]
                    self.command(operation, *inputs, *args, error=reason)
                    self.assertFalse(output.exists())
                twin = folder / f"twin-{index}"
                backup(damaged, twin)
                with self.assertRaisesRegex(recover.Mismatch, reason):
                    recover.business.compare(damaged, twin)
        self.assertEqual(originals, {p: fingerprint(p) for p in originals})
        sizes = [p.stat().st_size for p in (full, one, two, result, manifests[2])]
        print(f"虚构{folder.name} {tables} 表 {rows} 行，全量、两段增量、恢复、末清单字节 {sizes}，"
              f"全量、两段增量、重建各用秒 {[round(t, 3) for t in times]}")

    def check_twins(self, healthy, manifest):
        a, b = [healthy.parent / f"副本{i}" for i in (1, 2)]
        swapped = png(128 * 1024, pixels=b"\0\x01\x02\x03")
        for missing, table in ((True, "activity_records"), (False, "assets_register_attachments")):
            for copy in (a, b):
                backup(healthy, copy)
                with closing(sqlite3.connect(copy)) as db, db:
                    if missing:
                        self.assertEqual(db.execute("DELETE FROM assets_register_attachments").rowcount, 1)
                        self.assertEqual(db.execute("DELETE FROM activity_records WHERE resource='asset' AND action=?",
                                                    (recover.business.REGISTER_ATTACHMENT_ACTION,)).rowcount, 1)
                    else:
                        self.assertEqual(db.execute("UPDATE assets_register_attachments SET content=?,sha256=?",
                                                    (swapped, sha256(swapped).hexdigest())).rowcount, 1)
            # 仅两两比对，两份同样缺失或替换的副本仍完全一致。
            recover.business.compare(a, b)
            old = [fingerprint(p) for p in (a, b, manifest)]
            output = self.command("verify", a, b, "-m", manifest, error=table)
            self.assertIn(f"副本 1 {table}", output)
            self.assertIn(f"副本 2 {table}", output)
            self.assertEqual(old, [fingerprint(p) for p in (a, b, manifest)])


class FileTest(CommandTest):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.source, self.manifest, self.destination = [self.root / s for s in ("source", "manifest", "out")]
        with closing(sqlite3.connect(self.source)) as db, db:
            db.row_factory = sqlite3.Row
            db.execute("PRAGMA page_size=1024")
            recover.business.initialize_business(db)
        self.command("manifest", self.source, "-o", self.manifest)

    def rejected(self, *args, reason="未完成"):
        before = {p: fingerprint(p) for p in self.root.iterdir() if p.is_file()}
        self.command(*args, "-o", self.destination, error=reason)
        self.assertEqual(before, {p: fingerprint(p) for p in self.root.iterdir() if p.is_file()})
        self.assertFalse(os.path.lexists(self.destination))

    def test_logical_equivalence_and_content_checks(self):
        copy = self.root / "copy"
        backup(self.source, copy)
        with closing(sqlite3.connect(copy)) as db, db:
            db.executescript("""
                CREATE TEMP TABLE tmp AS SELECT * FROM daily ORDER BY station DESC, day DESC;
                DELETE FROM daily;
                INSERT INTO daily SELECT * FROM tmp;
                ANALYZE;
            """)
        self.assertIn("文件字节不同", self.command("verify", copy, "-m", self.manifest))
        self.command("verify", copy, "-m", self.manifest, "--exact", error="文件与目标清单不一致")
        self.rejected("restore", copy, "-m", self.manifest, reason="目标清单")
        for sql, issue in (("UPDATE daily SET kwh=kwh+1 WHERE station='S2'", "daily"),
                           ("INSERT INTO sqlite_sequence VALUES('activity_records',10)", "sqlite_sequence"),
                           ("PRAGMA user_version=7", "版本标记"),
                           ("DROP TRIGGER organization_department_version", "结构")):
            with self.subTest(issue=issue):
                backup(self.source, copy)
                with closing(sqlite3.connect(copy)) as db, db:
                    db.execute(sql)
                self.command("verify", copy, "-m", self.manifest, error=issue)

    def test_growth_truncation_and_rejected_chains(self):
        a = self.source
        b, c, one, two, final = [self.root / s for s in ("large", "small", "one", "two", "final")]
        backup(a, b)
        with closing(sqlite3.connect(b)) as db, db:
            db.execute("UPDATE training_records SET content=? WHERE id='S1-T1106'", ("虚构内容" * 5000,))
        backup(b, c)
        with closing(sqlite3.connect(c)) as db:
            with db:
                db.execute("UPDATE training_records SET content='虚构修订' WHERE id='S1-T1106'")
            db.execute("VACUUM")
        self.assertGreater(b.stat().st_size, max(a.stat().st_size, c.stat().st_size))
        self.command("manifest", c, "-o", final)
        self.command("delta", a, b, "-o", one)
        self.command("delta", b, c, "-o", two)
        self.command("restore", a, one, two, "-m", final, "-o", self.destination)
        self.assertTrue(c.read_bytes() == self.destination.read_bytes())
        self.destination.unlink()
        for chain in ((c, one, two), (a, two, one), (a, one, one), (a, two), (a, one),
                      (a,), (a, self.root / "missing"), (one, two)):
            with self.subTest(inputs=[p.name for p in chain]):
                self.rejected("restore", *chain, "-m", final)
        self.rejected("restore", a, one, two, "-m", self.manifest)
        damaged = self.root / "broken"
        raw = one.read_bytes()
        split = len(raw) // 2
        changed = raw[:split] + bytes([raw[split] ^ 1]) + raw[split + 1:]
        for data in (raw[:8], b"x" + raw[1:], raw[:-1], raw + b"x", changed,
                     changed[:-32] + sha256(changed[:-32]).digest()):
            damaged.write_bytes(data)
            self.rejected("restore", a, damaged, two, "-m", final)
        damaged.write_bytes(final.read_bytes().replace(b'"rows":', b'"rows": ', 1))
        self.rejected("restore", a, one, two, "-m", damaged, reason="清单损坏")
        damaged.write_bytes(b"")
        self.rejected("full", damaged)
        self.rejected("manifest", damaged)

    def test_no_clobber_aliases_sidecars_and_changed_inputs(self):
        source, output = self.source, self.destination
        alias = self.root / "alias"
        os.link(source, alias)
        self.command("verify", source, alias, "-m", self.manifest, error="独立")
        self.rejected("delta", source, alias, reason="独立")
        twin = self.root / "twin"
        shutil.copyfile(source, twin)
        self.rejected("delta", source, twin, reason="无需生成")
        alias_before = fingerprint(source)
        for path in (source, alias, self.manifest):
            self.command("full", source, "-o", path, error="已存在")
        output.symlink_to(self.root / "absent")
        self.command("restore", source, "-m", self.manifest, "-o", output, error="已存在")
        self.assertTrue(output.is_symlink())
        output.unlink()
        for suffix in ("-wal", "-journal", "-shm"):
            for target in (source, output):
                sidecar = Path(str(target) + suffix)
                sidecar.write_bytes(b"pending")
                self.rejected("full", source, reason="伴随文件")
                sidecar.unlink()
        self.assertEqual(fingerprint(source), alias_before)
        with self.assertRaisesRegex(recover.Mismatch, "输入发生变化"):
            with recover.publish(output, [twin]):
                twin.write_bytes(b"changed")
        self.assertFalse(output.exists())
        with self.assertRaisesRegex(recover.Mismatch, "已存在"):
            with recover.publish(output, [source]):
                output.write_bytes(b"other")
        self.assertEqual(output.read_bytes(), b"other")
        self.assertFalse(any(p.is_dir() for p in self.root.iterdir()))

    def test_value_type_and_length_boundaries(self):
        with closing(sqlite3.connect(":memory:")) as db:
            db.execute("CREATE TABLE demo(id INTEGER PRIMARY KEY,a,b)")
            hashes = set()
            samples = [(None, ""), ("", None), (1, ""), (1.0, ""), ("1", ""),
                       (b"1", ""), ("a", "bc"), ("ab", "c")]
            for pair in samples:
                db.execute("INSERT OR REPLACE INTO demo VALUES(1,?,?)", pair)
                hashes.add(recover.table_hash(db, "demo", [0])["sha256"])
            self.assertEqual(len(samples), len(hashes))


if __name__ == "__main__":
    unittest.main()
