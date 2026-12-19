"""仅在临时目录生成虚构数据，服务退出后才启动离线核对。"""
import io
import json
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
import identity
from identity import test_business
from modules.evidence.test_evidence import png, upload
from server import ACCOUNT_DATA_ID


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

    def test_drill_history_required_before_sealing_a_manifest(self):
        for demo in (True, False):
            with self.subTest(demo=demo), self.service(demo=demo):
                self.request("operator", "/stations/S1/permit-drills", dict(
                    requestId="sample", type="work", deviceId="S1-D1", title="虚构核对"))
                self.request("operator", "/stations/S1/aerial/nests", dict(code="N1", name="虚构甲巢"))
                self.request("operator", "/stations/S1/exchange/subscriptions", dict(
                    source="meter-a", subscriber="local-ops"))
            source = self.demo if demo else self.business
            manifest = source.with_suffix(".manifest")
            self.command("manifest", source, "-o", manifest)
            self.command("verify", source, "-m", manifest, "--exact")
            for table, warning in (("permit_drill_steps", "permit-drills"), ("aerial_history", "aerial"),
                                   ("exchange_subscriptions", "站内操作记录"), ("activity_records", "站内操作记录")):
                faulty = source.with_suffix(".faulty")
                backup(source, faulty)
                with closing(sqlite3.connect(faulty)) as db, db:
                    self.assertGreater(db.execute("DELETE FROM " + table).rowcount, 0)
                output = source.with_suffix(".invalid")
                self.command("manifest", faulty, "-o", output, error=warning)
                self.assertFalse(output.exists())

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
        if not demo:
            pair = folder / "pair"
            options = ["--commit", PairTest.commit, "--backup-time", PairTest.stamp]
            self.cli("pair-manifest", latest, runtime_accounts, *options, "-o", pair)
            self.cli("preflight", result, runtime_accounts, *options,
                     "--business-manifest", manifests[2], "--pair-manifest", pair)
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
            if not demo and reason in ("生产工单流转", "生产附图"):
                # 模拟两份摘要都匹配、封存前却漏查业务约束的旧件。
                reference = folder / f"reference-{index}"
                prior = folder / f"prior-{index}"
                with patch.object(recover.business, "check_project_records"):
                    self.command("manifest", damaged, "-o", reference)
                self.command("pair-manifest", damaged, runtime_accounts, *options, "-o", prior)
                self.command("pair-verify", damaged, runtime_accounts, *options, "-m", prior)
                self.command("preflight", damaged, runtime_accounts, *options,
                             "--business-manifest", reference, "--pair-manifest", prior, error=reason)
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


class PairTest(CommandTest):
    # 使用所在版本的真实建库函数，历史归档和新版可运行同一组离线测试。
    commit = "a" * 40
    stamp = "2026-11-01T08:00:00+08:00"

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.db, self.accounts, self.catalog = [self.root / n for n in ("业务 #1", "身份 ?1", "配对")]
        source, account_db = self.root / "source", self.root / "identity"
        with closing(sqlite3.connect(source)) as db, db:
            db.row_factory = sqlite3.Row
            db.execute(f"PRAGMA application_id={ACCOUNT_DATA_ID}")
            recover.business.initialize_business(db)
        self.username = uuid4().hex
        identity.create_account(account_db, self.username, uuid4().hex, "operator", ["S1"])
        backup(source, self.db)
        backup(account_db, self.accounts)
        self.options = ["--commit", self.commit, "--backup-time", self.stamp]

    def reject_account(self, damaged, reason):
        # 复现旧工具可能留下的清单：摘要、校验和均匹配，输入本身已有问题。
        prior = self.root / "旧清单"
        recover.write_manifest(prior, dict(format=recover.PAIR_FORMAT, commit=self.commit,
                                           backupTime=self.stamp, business=recover.file_hash(self.db).hex(),
                                           accounts=recover.file_hash(damaged).hex()))
        output = self.root / uuid4().hex
        before = {p: fingerprint(p) for p in self.root.iterdir()}
        for action, flag, target in (("pair-manifest", "-o", output), ("pair-verify", "-m", prior)):
            log = self.command(action, self.db, damaged, *self.options, flag, target, error=reason)
            self.assertNotRegex(log, r"[0-9a-f]{32}")
            for private in (self.username, "identity_", "sqlite_", "rowid", "page ", damaged.name):
                self.assertNotIn(private, log)
            self.assertEqual(before, {p: fingerprint(p) for p in self.root.iterdir()})

    def three_versions(self):
        source = self.root / "identity"
        directory = identity.AccountDirectory(source)
        actor = directory.list()[0]["actorId"]
        directory.update(actor, 1, enabled=False)
        directory.update(actor, 2, enabled=True)
        # 另一个操作人仅有第 1 版。缺中间版时全库行数仍可能等于最高版号。
        identity.create_account(source, uuid4().hex, uuid4().hex, "reviewer", ["S1"])
        complete = self.root / "三版快照"
        backup(source, complete)
        return complete, actor

    def test_missing_mapping_and_version_gaps(self):
        complete, actor = self.three_versions()
        for keep_mapping, version in ((False, None), (True, None), (True, 1), (True, 2)):
            with self.subTest(keep_mapping=keep_mapping, deleted_version=version):
                damaged = self.root / uuid4().hex
                shutil.copyfile(complete, damaged)
                with closing(sqlite3.connect(damaged)) as db, db:
                    db.execute("PRAGMA foreign_keys=ON")
                    deleted = db.execute("DELETE FROM identity_versions WHERE actor_id=? AND (? IS NULL OR version=?)",
                                         (actor, version, version))
                    self.assertEqual(deleted.rowcount, 3 if version is None else 1)
                    if not keep_mapping:
                        self.assertEqual(db.execute("DELETE FROM identity_actors WHERE actor_id=?", (actor,)).rowcount, 1)
                    self.assertEqual(db.execute("PRAGMA integrity_check").fetchall(), [("ok",)])
                    self.assertIsNone(db.execute("PRAGMA foreign_key_check").fetchone())
                damaged.chmod(0o400)
                self.reject_account(damaged, "版本历史" if keep_mapping else "操作人映射")

    def test_empty_accounts_and_unknown_initial_time(self):
        empty, imported = self.root / "空快照", self.root / "首版时间未知"
        identity.Identity(empty)
        shutil.copyfile(self.accounts, imported)
        with closing(sqlite3.connect(imported)) as db, db:
            self.assertEqual(db.execute("UPDATE identity_versions SET changed_at=NULL WHERE version=1").rowcount, 1)
        for index, path in enumerate((empty, imported)):
            path.chmod(0o400)
            before = fingerprint(path)
            pair = self.root / f"健康清单{index}"
            self.command("pair-manifest", self.db, path, *self.options, "-o", pair)
            self.command("pair-verify", self.db, path, *self.options, "-m", pair)
            self.assertEqual(fingerprint(path), before)

    def test_contiguous_prefix_requires_reserved_manifest(self):
        complete, actor = self.three_versions()
        self.command("pair-manifest", self.db, complete, *self.options, "-o", self.catalog)
        short, later = self.root / "较短历史", self.root / "事后清单"
        shutil.copyfile(complete, short)
        with closing(sqlite3.connect(short)) as db, db:
            deleted = db.execute("DELETE FROM identity_versions WHERE actor_id=? AND version=3", (actor,))
            self.assertEqual(deleted.rowcount, 1)
        short.chmod(0o400)
        before = [fingerprint(p) for p in (complete, short, self.catalog)]
        self.command("pair-verify", self.db, short, *self.options, "-m", self.catalog, error="账号库字节摘要")
        # 只看连续的 1、2 版，无法断言曾存在第 3 版。
        self.command("pair-manifest", self.db, short, *self.options, "-o", later)
        self.command("pair-verify", self.db, short, *self.options, "-m", later)
        self.assertEqual(before, [fingerprint(p) for p in (complete, short, self.catalog)])

    def test_preflight_keeps_six_column_account_snapshots_read_only(self):
        old, current, reference, baseline = (self.root / n for n in ("六列", "当前业务", "当前清单", "业务清单"))
        backup(self.accounts, old)
        backup(self.db, current)
        # 在临时副本重建六列旧表，兼容没有 DROP COLUMN 的 SQLite。
        with closing(sqlite3.connect(old)) as db, db:
            db.execute("ALTER TABLE identity_versions RENAME TO temporary_versions")
            db.execute("""
                CREATE TABLE identity_versions(
                    actor_id TEXT NOT NULL REFERENCES identity_actors(actor_id),
                    version INTEGER NOT NULL CHECK(version > 0),
                    enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
                    role TEXT NOT NULL, stations TEXT NOT NULL, changed_at TEXT,
                    PRIMARY KEY(actor_id,version)) WITHOUT ROWID
            """)
            db.execute("""INSERT INTO identity_versions
                          SELECT actor_id,version,enabled,role,stations,changed_at FROM temporary_versions""")
            db.execute("DROP TABLE temporary_versions")
        original = fingerprint(old)
        self.command("manifest", self.db, "-o", baseline)
        self.command("pair-manifest", self.db, old, *self.options, "-o", self.catalog)
        self.command("pair-manifest", current, self.accounts, *self.options, "-o", reference)
        result = self.command("preflight", self.db, old, *self.options, "--business-manifest", baseline,
                              "--pair-manifest", self.catalog, "--compare-current", self.accounts, reference,
                              "--current-business", current)
        self.assertIn("菜单变化 0 个", result)
        self.assertIn("有效站点授权新增 0 对，移除 0 对", result)
        self.assertEqual(fingerprint(old), original)

    def test_two_table_boundary(self):
        old = self.root / "旧格式副本"
        shutil.copyfile(self.accounts, old)
        with closing(sqlite3.connect(old)) as db, db:
            db.execute("DROP TABLE IF EXISTS identity_versions")
        self.reject_account(old, "两表")

    def test_preflight(self):
        complete, actor = self.three_versions()
        baseline = self.root / "基准 #1"
        catalog = self.root / "独立原单 #2"
        self.command("manifest", self.db, "-o", baseline)
        self.command("pair-manifest", self.db, complete, *self.options, "-o", catalog)
        shorter, other = self.root / "少末版", self.root / "不同业务"
        shutil.copyfile(complete, shorter)
        with closing(sqlite3.connect(shorter)) as db, db:
            deleted = db.execute("DELETE FROM identity_versions WHERE actor_id=? AND version=3", (actor,))
            self.assertEqual(deleted.rowcount, 1)
        gap, prior = self.root / "缺中间版", self.root / "旧单"
        shutil.copyfile(complete, gap)
        with closing(sqlite3.connect(gap)) as db, db:
            db.execute("DELETE FROM identity_versions WHERE actor_id=? AND version=2", (actor,))
        payload = recover.load_manifest(catalog, recover.PAIR_FORMAT)
        recover.write_manifest(prior, dict(payload, accounts=recover.file_hash(gap).hex()))
        shutil.copyfile(self.db, other)
        with closing(sqlite3.connect(other)) as db, db:
            db.execute("ANALYZE")
        self.assertIn("文件字节不同", self.command("verify", other, "-m", baseline))
        alternate = self.root / "另一业务清单"
        self.command("manifest", other, "-o", alternate)
        wrong_size = self.root / "标记异常"
        payload = recover.load_manifest(baseline)
        payload["file"]["bytes"] = float(payload["file"]["bytes"])
        recover.write_manifest(wrong_size, payload)
        broken = self.root / "虚构受损文件"
        broken.write_text("虚构敏感值")
        for path in self.root.iterdir():
            path.chmod(0o400)
        before = {p: fingerprint(p) for p in self.root.iterdir()}

        def check(reason=None, business=self.db, accounts=complete, reference=baseline, pair=catalog,
                  commit=self.commit, stamp=self.stamp):
            log = self.command("preflight", business, accounts, "--business-manifest", reference,
                               "--pair-manifest", pair, "--commit", commit, "--backup-time", stamp, error=reason)
            for private in (self.username, actor, commit, stamp, "虚构敏感值", business.name, accounts.name,
                            reference.name, pair.name):
                self.assertNotIn(private, log)
            if reason:
                self.assertNotIn("预检通过", log)
            else:
                self.assertIn("预检通过", log)
            self.assertEqual(before, {p: fingerprint(p) for p in self.root.iterdir()})

        check()
        check("账号库字节摘要", accounts=self.accounts)
        check("账号库字节摘要", accounts=shorter)
        check("版本历史", accounts=gap, pair=prior)
        check("业务库", business=other)
        check("两份清单", reference=alternate)
        check("文件长度", reference=wrong_size)
        check("程序提交", commit="b" * 40)
        check("提交号", commit="abc")
        check("备份时点", stamp="2026-11-02T08:00:00+08:00")
        check("时区", stamp="2026-11-01T08:00:00")
        check("业务库", business=broken)
        check("账号库", accounts=broken)
        check("配对清单", pair=broken)
        check("业务基准清单", reference=broken)
        check("业务基准清单", reference=self.root / "虚构未提供文件")
        check("独立", reference=catalog)
        check("独立", pair=complete)

    def test_preflight_compares_restored_access_without_disclosing_accounts(self):
        source = self.root / "identity"
        directory = identity.AccountDirectory(source)
        actor = directory.list()[0]["actorId"]
        identity.create_account(source, uuid4().hex, uuid4().hex, "manager", ["S1", "S2"])
        manager, = (r["actorId"] for r in directory.list() if r["role"] == "manager")
        target = self.root / "拟恢复"
        backup(source, target)
        directory.update(actor, 1, enabled=False)
        directory.update(manager, 1, role="manager", stations=["S2"])
        identity.create_account(source, uuid4().hex, uuid4().hex, "reviewer", ["S1"])
        current = self.root / "当前"
        backup(source, current)
        reference = self.root / "当前清单"
        baseline = self.root / "业务清单"
        self.command("manifest", self.db, "-o", baseline)
        self.command("pair-manifest", self.db, target, *self.options, "-o", self.catalog)
        self.command("pair-manifest", self.db, current, *self.options, "-o", reference)
        args = ["preflight", self.db, target, *self.options, "--business-manifest", baseline,
                "--pair-manifest", self.catalog]
        before = {p: fingerprint(p) for p in self.root.iterdir()}
        self.assertNotIn("重新启用", self.command(*args))
        result = self.command(*args, "--compare-current", current, reference)
        for expected in ("重新启用 1 个", "不再可用 1 个", "新增 2 对", "移除 1 对"):
            self.assertIn(expected, result)
        for hidden in (actor, manager, self.username, "S1", "S2", "reviewer", "operator"):
            self.assertNotIn(hidden, result)
        self.command(*args, "--compare-current", current, self.catalog, error="各自独立")
        self.command(*args, "--compare-current", self.accounts, reference, error="当前账号库与预留")
        self.assertEqual(before, {p: fingerprint(p) for p in self.root.iterdir()})

    def test_preflight_can_compare_department_scope_with_identical_account_grants(self):
        actor, = recover.account_access(self.accounts)
        current, accounts, reference, baseline = (self.root / n for n in ("当前业务", "当前账号", "当前配对", "业务清单"))
        backup(self.db, current)
        backup(self.accounts, accounts)
        with closing(sqlite3.connect(current)) as db, db:
            # 虚构一站运行员关联到未命中获准部门的档案。账号库本身没有变化。
            db.execute("INSERT INTO trial_account_bindings VALUES(?,?,?,?,?,?,?)",
                       (actor, 1, "S1-U03", '["S1-RUN"]', 1, uuid4().hex, self.stamp))
        self.command("manifest", self.db, "-o", baseline)
        self.command("pair-manifest", self.db, self.accounts, *self.options, "-o", self.catalog)
        self.command("pair-manifest", current, accounts, *self.options, "-o", reference)
        args = ["preflight", self.db, self.accounts, *self.options, "--business-manifest", baseline,
                "--pair-manifest", self.catalog, "--compare-current", accounts, reference]
        before = {p: fingerprint(p) for p in self.root.iterdir()}
        old = self.command(*args)
        self.assertIn("账号与站点授权新增 0 对，移除 0 对", old)
        self.assertNotIn("有效站点授权", old)
        result = self.command(*args, "--current-business", current, "--current-point", self.commit, self.stamp,
                              "--expect-current-pair-sha256", sha256(reference.read_bytes()).hexdigest())
        self.assertIn("账号与站点授权新增 0 对，移除 0 对", result)
        self.assertIn("有效站点授权新增 1 对，移除 0 对", result)
        self.assertIn("关联或命中来源变化 1 个", result)
        for hidden in (actor, "S1", self.username, current.name, self.commit):
            self.assertNotIn(hidden, result)
        self.command(*args, "--current-business", self.db, error="各自独立")
        self.assertEqual(before, {p: fingerprint(p) for p in self.root.iterdir()})
        reverse = self.root / "另一基准"
        self.command("manifest", current, "-o", reverse)
        result = self.command("preflight", current, accounts, *self.options, "--business-manifest", reverse,
                              "--pair-manifest", reference, "--compare-current", self.accounts, self.catalog,
                              "--current-business", self.db)
        self.assertIn("有效站点授权新增 0 对，移除 1 对", result)

    def test_linked_scope_counts_a_station_once_and_honors_both_disable_flags(self):
        actor, = recover.account_access(self.accounts)
        active = {actor: dict(actorId=actor, enabled=True, stations=["S1", "S2"])}
        with closing(sqlite3.connect(self.db)) as db, db:
            db.row_factory = sqlite3.Row
            for version, (uid, departments, expected) in enumerate((
                ("S1-U04", ["S1-PRD", "S1-RUN"], ["S1", "S2"]),  # 兼职组及其上级同时命中
                ("S1-U04", ["S1-FIELD"], ["S2"]),
                ("S1-U07", ["S1-RUN"], []),  # 停用档案同时失去两站
                (None, [], ["S1", "S2"]),
            ), 1):
                db.execute("INSERT INTO trial_account_bindings VALUES(?,?,?,?,?,?,?)",
                           (actor, version, uid, json.dumps(departments), 1, uuid4().hex, self.stamp))
                grants, _ = recover.linked_scope(db, active)
                self.assertEqual(grants, {(actor, sid) for sid in expected})
                disabled = {actor: dict(active[actor], enabled=False)}
                self.assertEqual(recover.linked_scope(db, disabled)[0], set())

    def test_current_business_must_match_pair_and_have_resolvable_bindings(self):
        current, accounts, reference, baseline = (self.root / n for n in ("当前业务", "当前账号", "当前配对", "业务清单"))
        backup(self.db, current)
        backup(self.accounts, accounts)
        self.command("manifest", self.db, "-o", baseline)
        self.command("pair-manifest", self.db, self.accounts, *self.options, "-o", self.catalog)
        self.command("pair-manifest", current, accounts, *self.options, "-o", reference)
        args = ["preflight", self.db, self.accounts, *self.options, "--business-manifest", baseline,
                "--pair-manifest", self.catalog, "--current-business", current, "--compare-current", accounts]
        self.assertIn("有效站点授权新增 0 对，移除 0 对", self.command(*args, reference))
        sidecar = self.root / (current.name + "-wal")
        sidecar.touch()
        self.command(*args, reference, error="伴随文件")
        sidecar.unlink()
        original = recover.linked_difference

        def changed(*files):
            notice = original(*files)
            os.utime(current, ns=(current.stat().st_atime_ns, current.stat().st_mtime_ns - 1000000000))
            return notice

        with patch.object(recover, "linked_difference", changed):
            self.assertNotIn("预检通过", self.command(*args, reference, error="输入发生变化"))

        actor, = recover.account_access(accounts)
        with closing(sqlite3.connect(current)) as db, db:
            db.execute("INSERT INTO trial_account_bindings VALUES(?,?,?,?,?,?,?)",
                       (actor, 1, "未知档案", '["S1-RUN"]', 1, uuid4().hex, self.stamp))
        self.assertNotIn("预检通过", self.command(*args, reference, error="当前业务库与预留"))
        other = self.root / "错档配对"
        self.command("pair-manifest", current, accounts, *self.options, "-o", other)
        message = self.command(*args, other, error="关联")
        for hidden in ("预检通过", "新增", "未知档案", "S1", actor):
            self.assertNotIn(hidden, message)

    def test_preflight_can_check_the_current_point_against_separate_records(self):
        current, reference, baseline = (self.root / n for n in ("当前", "当前配对", "基准"))
        backup(self.accounts, current)
        self.command("manifest", self.db, "-o", baseline)
        self.command("pair-manifest", self.db, self.accounts, *self.options, "-o", self.catalog)
        commit, stamp = "b" * 64, "2026-11-02T08:30:00+08:00"
        self.command("pair-manifest", self.db, current, "--commit", commit, "--backup-time", stamp, "-o", reference)
        args = ["preflight", self.db, self.accounts, *self.options, "--business-manifest", baseline,
                "--pair-manifest", self.catalog, "--compare-current", current, reference]
        before = {p: fingerprint(p) for p in self.root.iterdir()}
        self.assertNotIn("已核对当前", self.command(*args))
        result = self.command(*args, "--current-point", commit, stamp)
        self.assertIn("已核对当前", result)
        self.assertIn("重新启用 0 个", result)
        for key, time, reason in (
            (self.commit, stamp, "当前程序提交"),
            (commit, self.stamp, "当前备份时点"),
            (commit, "2026-11-02T00:30:00Z", "当前备份时点"),
            (commit, "2026-11-31T08:30:00+08:00", "带时区"),
            ("0" * 40, stamp, "完整的小写"),
        ):
            with self.subTest(reason=reason):
                error = self.command(*args, "--current-point", key, time, error=reason)
                for hidden in ("预检通过", "重新启用", key, time, self.username):
                    self.assertNotIn(hidden, error)
        self.assertEqual(before, {p: fingerprint(p) for p in self.root.iterdir()})

    def test_preflight_can_pin_one_of_two_valid_current_pairs_at_the_same_point(self):
        baseline, another, current, pinned, alternate = (
            self.root / name for name in ("业务清单", "另份账号", "现行账号", "现行配对", "另份配对"))
        self.command("manifest", self.db, "-o", baseline)
        self.command("pair-manifest", self.db, self.accounts, *self.options, "-o", self.catalog)
        backup(self.accounts, another)
        source = self.root / "identity"
        directory = identity.AccountDirectory(source)
        directory.update(directory.list()[0]["actorId"], 1, enabled=False)
        backup(source, current)
        for account, manifest in ((another, alternate), (current, pinned)):
            self.command("pair-manifest", self.db, account, *self.options, "-o", manifest)
        record = sha256(pinned.read_bytes()).hexdigest()
        before = {p: fingerprint(p) for p in self.root.iterdir()}
        args = ["preflight", self.db, self.accounts, *self.options,
                "--business-manifest", baseline, "--pair-manifest", self.catalog, "--compare-current"]
        point = ["--current-point", self.commit, self.stamp]
        binding = ["--expect-current-pair-sha256", record]
        self.assertIn("重新启用 0 个", self.command(*args, another, alternate, *point))
        for extra in ([], point):
            result = self.command(*args, current, pinned, *extra, *binding)
            self.assertIn("重新启用 1 个", result)
            self.assertIn("已核对当前配对清单文件摘要", result)
            error = self.command(*args, another, alternate, *extra, *binding, error="当前配对清单文件摘要不一致")
            for hidden in ("重新启用", "预检通过", record, self.username):
                self.assertNotIn(hidden, error)
            self.assertNotIn(record, result)
        for invalid in ("", "A" * 64, "x" * 64, "1" * 63, "1" * 65):
            error = self.command(*args, current, pinned, binding[0], invalid, error="64 位")
            if invalid:
                self.assertNotIn(invalid, error)
        self.assertEqual(before, {p: fingerprint(p) for p in self.root.iterdir()})

    def test_preflight_access_requires_a_stable_and_valid_current_account_copy(self):
        original = self.root / "业务原单"
        current = self.root / "虚构现账号"
        reference = self.root / "虚构现清单"
        backup(self.accounts, current)
        self.command("manifest", self.db, "-o", original)
        self.command("pair-manifest", self.db, self.accounts, *self.options, "-o", self.catalog)
        self.command("pair-manifest", self.db, current, *self.options, "-o", reference)
        args = ["preflight", self.db, self.accounts, *self.options, "--business-manifest", original,
                "--pair-manifest", self.catalog, "--compare-current", current, reference]
        self.assertIn("新增 0 对，移除 0 对", self.command(*args))
        report = recover.access_difference
        for victim in (current, reference):
            def change(*values):
                stat = victim.stat()
                os.utime(victim, ns=(stat.st_atime_ns, stat.st_mtime_ns - 1000000000))
                return report(*values)

            with patch.object(recover, "access_difference", change):
                log = self.command(*args, error="输入发生变化")
                self.assertNotIn("预检通过", log)
                self.assertNotIn("重新启用", log)
        with closing(sqlite3.connect(current)) as db, db:
            db.execute("UPDATE identity_versions SET stations='invalid'")
        # 即使账号快照与重新制出的清单一致，非法范围也不能进入比较结果。
        bad_manifest = self.root / "重制"
        self.command("pair-manifest", self.db, current, *self.options, "-o", bad_manifest)
        log = self.command(*args[:-1], bad_manifest, error="授权变化")
        self.assertNotIn("invalid", log)
        self.assertNotIn("预检通过", log)

    def test_access_changes_count_active_accounts_and_stations_separately(self):
        old = dict(enabled=True, role="operator", stations=["S1"])
        current = dict(old, role="manager", stations=["S1", "S2"], hiddenPages=["daily"])
        message = recover.access_difference({"a": current}, {"a": old, "b": old})
        for text in ("换岗 1 个", "新增可用账号 1 个", "新增 1 对", "移除 1 对", "菜单变化 1 个"):
            self.assertIn(text, message)

    def test_preflight_cli_requires_both_manifests(self):
        args = [sys.executable, "-E", "-B", recover.__file__, "preflight", self.db, self.accounts, *self.options]
        reference = ["--business-manifest", self.root / "虚构基准"]
        pair = ["--pair-manifest", self.catalog]
        extra = self.root / "虚构多余参数"
        for options in (reference, pair, [*reference, *pair, "-o", extra],
                        [*reference, *pair, "--compare-current", extra],
                        [*reference, *pair, "--current-point", self.commit, self.stamp],
                        [*reference, *pair, "--current-business", extra],
                        [*reference, *pair, "--compare-current", extra, self.catalog,
                         "--current-business", extra, "--current-business", self.db],
                        [*reference, *pair, "--expect-current-pair-sha256", "c"*64],
                        [*reference, *pair, "--compare-current", extra, self.catalog,
                         "--expect-current-pair-sha256", "c"*64, "--expect-current-pair-sha256", "d"*64],
                        [*reference, *pair, "--compare-current", extra, self.catalog, "--current-point", self.commit],
                        [*reference, *pair, "--compare-current", extra, self.catalog,
                         "--current-point", self.commit, self.stamp, "--current-point", self.commit, self.stamp]):
            result = subprocess.run([*args, *options], cwd=self.root, capture_output=True, text=True, timeout=20)
            self.assertEqual(result.returncode, 2)
            self.assertFalse(result.stdout)
            self.assertIn("预检参数", result.stderr)
            self.assertNotIn(str(self.root), result.stderr)
            self.assertNotIn(extra.name, result.stderr)
            self.assertFalse(extra.exists())

    def test_duplicate_options_never_replace_a_previous_snapshot(self):
        original, current, reference = (self.root / n for n in ("基准", "当前", "当前配对"))
        backup(self.accounts, current)
        self.command("manifest", self.db, "-o", original)
        self.command("pair-manifest", self.db, self.accounts, *self.options, "-o", self.catalog)
        self.command("pair-manifest", self.db, current, *self.options, "-o", reference)
        args = ["preflight", self.db, self.accounts, *self.options,
                "--business-manifest", original, "--pair-manifest", self.catalog,
                "--compare-current", current, reference]
        extra = self.root / "虚构错误输入"
        before = {p: fingerprint(p) for p in self.root.iterdir()}
        for duplicate in (["--compare-current", extra, reference], ["--compare-current", current, reference],
                          ["--compare-curr", extra, reference], ["--business-manifest", extra], [f"--pair-manifest={extra}"],
                          ["--commit", "b"*40], ["--backup-time", "2026-11-02T08:00:00+08:00"]):
            with self.subTest(flag=duplicate[0]):
                result = subprocess.run([sys.executable, "-B", recover.__file__, "preflight",
                                         *duplicate, *args[1:]], capture_output=True, text=True, timeout=20)
                self.assertEqual(result.returncode, 2)
                self.assertEqual(result.stdout, "")
                self.assertIn("预检参数", result.stderr)
                self.assertNotIn(str(self.root), result.stderr)
        for argv in (["verify", self.db, "-m", extra, "--manifest", original],
                     ["manifest", self.db, "--output", extra, "-o", self.root / "新清单"]):
            with self.subTest(action=argv[0]), redirect_stderr(io.StringIO()), redirect_stdout(io.StringIO()):
                with self.assertRaises(SystemExit) as error:
                    recover.main(list(map(str, argv)))
                self.assertEqual(error.exception.code, 2)
        self.assertEqual(before, {p: fingerprint(p) for p in self.root.iterdir()})

    def test_preflight_protects_all_inputs(self):
        reference = self.root / "基准"
        self.command("manifest", self.db, "-o", reference)
        self.command("pair-manifest", self.db, self.accounts, *self.options, "-o", self.catalog)
        args = ["preflight", self.db, self.accounts, *self.options, "--pair-manifest", self.catalog,
                "--business-manifest"]
        alias = self.root / "别名"
        alias.symlink_to(reference)
        self.command(*args, alias, error="软链接")
        alias.unlink()
        os.link(self.db, alias)
        self.command(*args, alias, error="独立")
        sidecar = self.root / (self.accounts.name + "-wal")
        sidecar.touch()
        self.command(*args, reference, error="伴随文件")
        sidecar.unlink()
        original = recover.file_hash
        for victim in (reference, self.catalog, self.db, self.accounts):
            def change(path):
                value = original(path)
                if path == self.accounts.resolve():
                    stat = victim.stat()
                    os.utime(victim, ns=(stat.st_atime_ns, stat.st_mtime_ns - 1000000000))
                return value

            with patch.object(recover, "file_hash", change):
                log = self.command(*args, reference, error="输入发生变化")
                self.assertNotIn("预检通过", log)

    def test_account_damaged_before_pairing(self):
        broken = self.root / "损坏副本"
        shutil.copyfile(self.accounts, broken)
        with closing(sqlite3.connect(broken)) as db:
            page = db.execute("SELECT rootpage FROM sqlite_master WHERE name='identity_versions'").fetchone()[0]
            size = db.execute("PRAGMA page_size").fetchone()[0]
        self.assertGreater(page, 1)
        with broken.open("r+b") as stream:
            stream.seek((page-1)*size)
            stream.write(bytes(size))
        self.reject_account(broken, "账号库完整性")
        broken.write_bytes(b"not a database")
        self.reject_account(broken, "账号库完整性")

        for sql, reason in (("DELETE FROM identity_actors", "账号库外键"),
                            ("DROP TABLE identity_actors", "账号库结构"),
                            ("UPDATE identity_versions SET role=zeroblob(1)", "账号库字段类型")):
            with self.subTest(sql=sql):
                shutil.copyfile(self.accounts, broken)
                with closing(sqlite3.connect(broken)) as db, db:
                    db.execute("PRAGMA foreign_keys=OFF")
                    db.execute(sql)
                    self.assertEqual(db.execute("PRAGMA integrity_check").fetchall(), [("ok",)])
                self.reject_account(broken, reason)

    def test_account_schema_before_pairing(self):
        damaged = self.root / "结构异常副本"
        for original, replacement in (("version INTEGER", "version TEXT"),
                                      ("changed_at TEXT", "other TEXT"),
                                      ("PRIMARY KEY(actor_id,version)", "PRIMARY KEY(version,actor_id)"),
                                      ("REFERENCES identity_actors(actor_id)", "")):
            with self.subTest(change=original):
                shutil.copyfile(self.accounts, damaged)
                with closing(sqlite3.connect(damaged)) as db, db:
                    ddl = db.execute("SELECT sql FROM sqlite_master WHERE name='identity_versions'").fetchone()[0]
                    self.assertIn(original, ddl)
                    db.execute("ALTER TABLE identity_versions RENAME TO previous")
                    db.execute(ddl.replace(original, replacement))
                    db.execute("INSERT INTO identity_versions SELECT * FROM previous")
                    db.execute("DROP TABLE previous")
                self.reject_account(damaged, "账号库结构")

    def test_interleaved_recovery(self):
        directory = identity.AccountDirectory(self.root / "identity")
        actor = directory.list()[0]["actorId"]
        menu = {"hidden_pages": ["daily"]} if hasattr(identity, "MENU_PAGE_IDS") else {}
        directory.update(actor, 1, role="manager", stations=["S2"], **menu)
        second, third = self.root / "新身份", self.root / "新业务"
        backup(self.root / "identity", second)
        with closing(sqlite3.connect(self.root / "source")) as db, db:
            db.execute("INSERT INTO daily VALUES ('S1','2024-02-29',27,1)")
        backup(self.root / "source", third)
        before = {p: fingerprint(p) for p in (self.db, self.accounts, second, third)}
        # 第一次只换账号，第二次只换业务。未变的另一份沿用原始封存字节。
        points = [(self.db, self.accounts), (self.db, second), (third, second)]
        pairs, catalogs = [], {}
        for i, (business, accounts) in enumerate(points):
            pair = self.root / f"pair-{i}"
            flags = ["--commit", self.commit, "--backup-time", f"2026-11-01T0{i}:00:00Z"]
            self.command("pair-manifest", business, accounts, *flags, "-o", pair)
            pairs.append([*flags, "-m", pair])
            data = json.loads(pair.read_bytes())
            self.assertEqual(set(data), {"format", "commit", "backupTime", "business", "accounts", "checksum"})
            for key, file in (("business", business), ("accounts", accounts)):
                self.assertEqual(data[key], sha256(file.read_bytes()).hexdigest())
            for hidden in (business.name, accounts.name, self.username, actor, str(self.root), "S1-D1"):
                self.assertNotIn(hidden, pair.read_text())
            if business not in catalogs:
                catalogs[business] = self.root / f"business-{i}"
                self.command("manifest", business, "-o", catalogs[business])
        base, diff = self.root / "base", self.root / "increment"
        self.command("full", self.db, "-o", base)
        self.command("delta", self.db, third, "-o", diff)
        for i in (2, 1, 0):
            business, accounts = points[i]
            recovered, copy = self.root / f"rebuilt-{i}", self.root / f"copy-{i}"
            self.command("restore", base, *([diff] if i == 2 else []), "-m", catalogs[business], "-o", recovered)
            shutil.copyfile(accounts, copy)
            self.command("pair-verify", recovered, copy, *pairs[i])
            self.command("pair-verify", recovered, second if i == 0 else self.accounts,
                         *pairs[i], error="账号库字节摘要")
            self.command("pair-verify", self.db if i == 2 else third, copy, *pairs[i], error="业务库字节摘要")
        self.command("pair-verify", third, second, *pairs[0], error="业务库、账号库")
        self.assertEqual(before, {p: fingerprint(p) for p in before})

    def test_reserved_pair_and_metadata(self):
        create = ["pair-manifest", self.db, self.accounts]
        verify = ["pair-verify", self.db, self.accounts, "-m", self.catalog]
        for commit, stamp in (("abc", self.stamp), ("0"*40, self.stamp), (self.commit, "2026-02-29T00:00:00Z"),
                              (self.commit, "2026-11-01T08:00:00"), (self.commit, "not-a-time")):
            self.command(*create, "--commit", commit, "--backup-time", stamp, "-o", self.catalog, error="未完成")
            self.assertFalse(self.catalog.exists())
        self.command(*create, *self.options, "-o", self.catalog)
        self.command(*verify, "--commit", "b"*40, "--backup-time", self.stamp, error="程序提交")
        self.command(*verify, "--commit", self.commit, "--backup-time", "2026-11-02T08:00:00+08:00", error="备份时点")
        self.command("verify", self.db, "-m", self.catalog, error="清单损坏")
        original = self.catalog.read_bytes()
        for data in (b"", original[:-1], original + b"\n", original.replace(b"2026", b"2025")):
            self.catalog.write_bytes(data)
            self.command(*verify, *self.options, error="清单损坏")
        data = json.loads(original)
        del data["checksum"]
        for invalid in (dict(data, extra="unexpected"), dict(data, accounts=None), dict(data, business="0")):
            recover.write_manifest(self.catalog, invalid)
            self.command(*verify, *self.options, error="字段异常")
        self.catalog.unlink()
        self.command("manifest", self.db, "-o", self.catalog)
        self.command(*verify, *self.options, error="清单损坏")

    def test_roles_aliases_and_changes(self):
        out = self.catalog
        create = ["pair-manifest", self.db, self.accounts, *self.options, "-o"]
        alias, demo = self.root / "alias", self.root / "demo"
        os.link(self.db, alias)
        link = self.root / "link"
        link.symlink_to(self.accounts)
        backup(self.db, demo)
        with closing(sqlite3.connect(demo)) as db, db:
            db.execute("PRAGMA application_id=0")
        for a, b, reason in ((self.db, alias, "独立"), (demo, self.accounts, "账号模式"),
                             (self.db, link, "软链接"), (self.db, self.root / "missing", "齐全"),
                             (self.accounts, self.db, "业务库"), (self.db, demo, "账号库")):
            self.command("pair-manifest", a, b, *self.options, "-o", out, error=reason)
            self.assertFalse(out.exists())
        for conflict in (self.db, alias, self.accounts):
            self.command(*create, conflict, error="已存在")
        sidecar = self.root / (self.accounts.name+"-wal")
        sidecar.touch()
        self.command(*create, out, error="伴随文件")
        sidecar.unlink()
        self.command(*create, out)
        verify = ["pair-verify", self.db, self.accounts, *self.options, "-m"]
        self.command(*verify, alias, error="独立")
        original = recover.file_hash
        for victim in (out, self.accounts, self.db):
            def change(path):
                value = original(path)
                if path == self.accounts.resolve():
                    stat = victim.stat()
                    os.utime(victim, ns=(stat.st_atime_ns, stat.st_mtime_ns-1000000000))
                return value

            with patch.object(recover, "file_hash", change):
                self.command(*verify, out, error="输入发生变化")
                if victim != out:
                    dest = self.root / "changed"
                    self.command(*create, dest, error="输入发生变化")
                    self.assertFalse(dest.exists())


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
