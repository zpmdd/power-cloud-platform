"""全新隔离 MySQL 和虚构数据。服务停止写入后才核对独立副本。"""
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from contextlib import closing, contextmanager, redirect_stderr, redirect_stdout
from dataclasses import replace
from hashlib import sha256
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

if __package__:
    from . import recover
else:
    import recover
import identity
import testkit
from database import Connection, Database, connect, session
from identity import test_business
from server import create_server
from test_training_restore import png, upload


def fingerprint(config):
    if isinstance(config, Path):
        info = config.stat()
        return info.st_ino, info.st_mtime_ns, info.st_ctime_ns, sha256(config.read_bytes()).digest()
    with closing(connect(config)) as raw:
        db = Connection(raw, config)
        rows = sorted(testkit.contents(db).items())
        return sha256(repr(rows).encode()).digest()


@contextmanager
def physical(config, *, orphan=False):
    """只有损坏样例的专用连接才构造外键异常。"""
    with closing(connect(config)) as raw, closing(raw.cursor()) as cursor:
        if orphan:
            cursor.execute("SET FOREIGN_KEY_CHECKS=0")
        yield cursor
        raw.commit()


def arguments(action, *items):
    """测试调用中的配置对象只传入子进程环境，永不拼到命令行。"""
    args = list(items)
    env = {k: v for k, v in os.environ.items() if not k.startswith("POWER_")}

    def add(prefix, config):
        for key in ("host", "port", "name", "user", "password"):
            env[prefix + key.upper()] = str(getattr(config, key))

    if action in recover.PAIR_COMMANDS or action in ("manifest", "verify"):
        add("POWER_DB_", args.pop(0))
        if action in recover.PAIR_COMMANDS:
            add("POWER_ACCOUNT_", args.pop(0))
        if action == "verify" and isinstance(args[0], Database):
            add("POWER_RESTORE_", args.pop(0))
            args.append("--also-restore")
        if action == "preflight":
            for flag, prefix in (("--compare-current", "POWER_CURRENT_ACCOUNT_"),
                                 ("--current-business", "POWER_CURRENT_DB_")):
                if flag in args:
                    add(prefix, args.pop(args.index(flag) + 1))
    assert not any(isinstance(item, Database) for item in args)
    return [action, *map(str, args)], env


class CommandTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)

    def command(self, *args, error=None):
        argv, env = arguments(*args)
        stream = io.StringIO()
        with patch.dict(os.environ, env, clear=True), redirect_stdout(stream), redirect_stderr(stream):
            status = recover.main(argv)
        output = stream.getvalue()
        self.assertEqual(status, int(error is not None), output)
        if error is not None:
            self.assertIn(error, output)
            self.assertNotIn("预检通过", output)
        for hidden in (str(self.root), "虚构色块", "S1-D1", "S1-T1106", "Traceback"):
            self.assertNotIn(hidden, output)
        for key in env:
            if key.startswith("POWER_") and key.endswith(("_PASSWORD", "_NAME")):
                self.assertFalse(env[key] in output)
        return output

    def cli(self, *args):
        argv, env = arguments(*args)
        result = subprocess.run([sys.executable, "-E", "-B", recover.__file__, *argv], env=env,
                                cwd=self.root, capture_output=True, text=True, timeout=30)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertFalse(result.stderr)
        self.assertNotIn(str(self.root), result.stdout)


class ServiceTest(CommandTest):
    service = test_business.BusinessTest.service
    request = test_business.BusinessTest.request

    def setUp(self):
        super().setUp()
        test_business.BusinessTest.setUp(self)

    def test_drill_history_required_before_sealing_a_manifest(self):
        for demo in (True, False):
            with self.subTest(demo=demo), self.service(demo=demo):
                self.request("operator", "/stations/S1/permit-drills", dict(
                    requestId="sample", type="work", deviceId="S1-D1", title="虚构核对"))
                self.request("operator", "/stations/S1/aerial/nests", dict(code="N1", name="虚构甲巢"))
                self.request("operator", "/stations/S1/exchange/subscriptions", dict(
                    source="meter-a", subscriber="local-ops"))
            source = self.demo if demo else self.business
            manifest = self.root / f"{demo}.manifest"
            self.command("manifest", source, "-o", manifest)
            self.command("verify", source, "-m", manifest)
            for table, warning in (("permit_drill_steps", "permit-drills"), ("aerial_history", "aerial"),
                                   ("exchange_subscriptions", "站内操作记录"), ("activity_records", "站内操作记录")):
                faulty = testkit.clone(self, source)
                with physical(faulty, orphan=True) as cursor:
                    cursor.execute("DELETE FROM " + table)
                    self.assertGreater(cursor.rowcount, 0)
                output = self.root / "invalid"
                self.command("manifest", faulty, "-o", output, error=warning)
                self.assertFalse(output.exists())

    def test_two_offline_chains(self):
        for demo in (True, False):
            with self.subTest(demo=demo):
                self.exercise(demo)
        self.command("manifest", self.accounts, "-o", self.root / "ignored", error="账号库")
        self.command("verify", self.demo, "-m", self.root / "账号" / "2.json", error="模式")
        self.assertFalse((self.root / "ignored").exists())

    def exercise(self, demo):
        folder = self.root / ("演示" if demo else "账号")
        folder.mkdir()
        source = self.demo if demo else self.business
        url = "/stations/S1/assets/register/S1-D1/attachments"
        with self.service(demo=demo):
            self.assertEqual(self.request("reviewer", url)["items"], [])
        first = testkit.clone(self, source)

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
        added = testkit.clone(self, source)
        # 删除场景选用临时插入的日期，服务重启会补回内置的示例日期。
        with session(added, "demo" if demo else "business", write=True) as db:
            db.execute("INSERT INTO daily VALUES ('S1','2024-02-29',27,1)")
        latest = testkit.clone(self, added)
        with session(latest, "demo" if demo else "business", write=True) as db:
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

        runtime_accounts = testkit.clone(self, self.accounts)
        if not demo:
            pair = folder / "pair"
            options = ["--commit", PairTest.commit, "--backup-time", PairTest.stamp]
            self.cli("pair-manifest", latest, runtime_accounts, *options, "-o", pair)
        for i, before in enumerate((first, added, latest)):
            recovered = testkit.clone(self, before)
            self.cli("verify", before, recovered, "-m", manifests[i])
            tables, rows = recover.business.compare(before, recovered)
            self.assertEqual((tables, rows), (len(recover.load_manifest(manifests[i])["tables"]),
                                             sum(v["rows"] for v in recover.load_manifest(manifests[i])["tables"].values())))
            if i == 2:
                if not demo:
                    self.cli("preflight", recovered, runtime_accounts, *options,
                             "--business-manifest", manifests[i], "--pair-manifest", pair)
                with recover.snapshot(recovered) as (db, _, _):
                    self.assertTrue(db.execute("SELECT content FROM assets_register_attachments").fetchone()[0] == image)
                    self.assertEqual(db.execute("SELECT content FROM training_photos").fetchone()[0], png())
                    self.assertIsNone(db.execute("SELECT * FROM daily WHERE station='S1' AND day='2024-02-29'").fetchone())
            runtime = testkit.clone(self, recovered)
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
            self.command("verify", recovered, "-m", manifests[i])
        self.check_twins(added, manifests[1])
        for statement, reason in (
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
                ("UPDATE production_photos SET content=REPEAT(CHAR(0),size)", "生产附图"),
                ("DELETE FROM production_photo_refs", "生产附图"),
                ("DELETE FROM production_project_batches", "项目派发回执"),
                ("DELETE FROM checklists_project_months", "月检项目部")):
            damaged = testkit.clone(self, added)
            with physical(damaged, orphan=True) as cursor:
                cursor.execute(statement)
                self.assertGreater(cursor.rowcount, 0)
            output = folder / "invalid.json"
            self.command("manifest", damaged, "-o", output, error=reason)
            self.command("verify", damaged, "-m", manifests[1], error=reason)
            self.assertFalse(output.exists())
            if not demo and reason in ("生产工单流转", "生产附图"):
                # 即使先前误封存了同损数据，恢复前也要重做业务检查。
                reference, prior = folder / uuid4().hex, folder / uuid4().hex
                with patch.object(recover.business, "check_project_records"):
                    self.command("manifest", damaged, "-o", reference)
                    self.command("pair-manifest", damaged, runtime_accounts, *options, "-o", prior)
                self.command("pair-verify", damaged, runtime_accounts, *options, "-m", prior, error=reason)
                self.command("preflight", damaged, runtime_accounts, *options,
                             "--business-manifest", reference, "--pair-manifest", prior, error=reason)
            if reason in ("生产工单流转", "生产工单执行项", "巡检工单站点", "巡检项目缺少"):
                twin = testkit.clone(self, damaged)
                with self.assertRaisesRegex(recover.Mismatch, reason):
                    recover.business.compare(damaged, twin)
        self.assertEqual(originals, {p: fingerprint(p) for p in originals})

    def check_twins(self, healthy, manifest):
        swapped = png(128 * 1024, pixels=b"\0\x01\x02\x03")
        for missing, table in ((True, "activity_records"), (False, "assets_register_attachments")):
            a = testkit.clone(self, healthy)
            with physical(a) as cursor:
                if missing:
                    cursor.execute("DELETE FROM assets_register_attachments")
                    self.assertEqual(cursor.rowcount, 1)
                    cursor.execute("DELETE FROM activity_records WHERE resource='asset' AND action=%s",
                                   (recover.business.REGISTER_ATTACHMENT_ACTION,))
                else:
                    cursor.execute("UPDATE assets_register_attachments SET content=%s,sha256=%s",
                                   (swapped, sha256(swapped).hexdigest()))
                self.assertEqual(cursor.rowcount, 1)
            b = testkit.clone(self, a)
            # 仅两两比对，两份同样缺失或替换的副本仍完全一致。
            recover.business.compare(a, b)
            old = [fingerprint(p) for p in (a, b, manifest)]
            output = self.command("verify", a, b, "-m", manifest, error=table)
            self.assertIn(f"副本 1 {table}", output)
            self.assertIn(f"副本 2 {table}", output)
            self.assertEqual(old, [fingerprint(p) for p in (a, b, manifest)])


class PairTest(CommandTest):
    commit = "a" * 40
    stamp = "2026-11-01T08:00:00+08:00"

    def setUp(self):
        super().setUp()
        self.db, self.accounts = testkit.fresh(self), testkit.fresh(self)
        self.catalog = self.root / "配对"
        self.username = uuid4().hex
        identity.create_account(self.accounts, self.username, uuid4().hex, "operator", ["S1"])
        with create_server(self.db, accounts_path=self.accounts):
            pass
        self.options = ["--commit", self.commit, "--backup-time", self.stamp]

    def reject_account(self, damaged, reason):
        prior = self.root / "原配对"
        if not prior.exists():
            self.command("pair-manifest", self.db, self.accounts, *self.options, "-o", prior)
        output = self.root / uuid4().hex
        before = {p: fingerprint(p) for p in self.root.iterdir()}
        for action, flag, target in (("pair-manifest", "-o", output), ("pair-verify", "-m", prior)):
            log = self.command(action, self.db, damaged, *self.options, flag, target, error=reason)
            self.assertNotRegex(log, r"[0-9a-f]{32}")
            for private in (self.username, "identity_", damaged.name):
                self.assertNotIn(private, log)
            self.assertEqual(before, {p: fingerprint(p) for p in self.root.iterdir()})

    def three_versions(self):
        source = testkit.clone(self, self.accounts)
        directory = identity.AccountDirectory(source)
        actor = directory.list()[0]["actorId"]
        directory.update(actor, 1, enabled=False)
        directory.update(actor, 2, enabled=True)
        identity.create_account(source, uuid4().hex, uuid4().hex, "reviewer", ["S1"])
        return source, actor

    def test_missing_mapping_and_version_gaps(self):
        complete, actor = self.three_versions()
        for keep_mapping, version in ((False, None), (True, None), (True, 1), (True, 2)):
            with self.subTest(keep_mapping=keep_mapping, deleted_version=version):
                damaged = testkit.clone(self, complete)
                with session(damaged, "identity", write=True) as db:
                    deleted = db.execute("DELETE FROM identity_versions WHERE actor_id=? AND (? IS NULL OR version=?)",
                                         (actor, version, version))
                    self.assertEqual(deleted.rowcount, 3 if version is None else 1)
                    if not keep_mapping:
                        self.assertEqual(db.execute("DELETE FROM identity_actors WHERE actor_id=?", (actor,)).rowcount, 1)
                    self.assertEqual(testkit.orphans(db), [])
                self.reject_account(damaged, "版本历史" if keep_mapping else "操作人映射")

    def test_empty_accounts_and_unknown_initial_time(self):
        empty, imported = testkit.fresh(self), testkit.clone(self, self.accounts)
        identity.Identity(empty)
        with session(imported, "identity", write=True) as db:
            self.assertEqual(db.execute("UPDATE identity_versions SET changed_at=NULL WHERE version=1").rowcount, 1)
        for index, path in enumerate((empty, imported)):
            before = fingerprint(path)
            pair = self.root / f"健康清单{index}"
            self.command("pair-manifest", self.db, path, *self.options, "-o", pair)
            self.command("pair-verify", self.db, path, *self.options, "-m", pair)
            self.assertEqual(fingerprint(path), before)

    def test_contiguous_prefix_requires_reserved_manifest(self):
        complete, actor = self.three_versions()
        self.command("pair-manifest", self.db, complete, *self.options, "-o", self.catalog)
        short, later = testkit.clone(self, complete), self.root / "事后清单"
        with session(short, "identity", write=True) as db:
            deleted = db.execute("DELETE FROM identity_versions WHERE actor_id=? AND version=3", (actor,))
            self.assertEqual(deleted.rowcount, 1)
        before = [fingerprint(p) for p in (complete, short, self.catalog)]
        self.command("pair-verify", self.db, short, *self.options, "-m", self.catalog, error="账号库内容摘要")
        # 只看连续的 1、2 版，无法断言曾存在第 3 版。
        self.command("pair-manifest", self.db, short, *self.options, "-o", later)
        self.command("pair-verify", self.db, short, *self.options, "-m", later)
        self.assertEqual(before, [fingerprint(p) for p in (complete, short, self.catalog)])

    def test_preflight_keeps_six_column_account_snapshots_read_only(self):
        old, current = testkit.clone(self, self.accounts), testkit.clone(self, self.db)
        reference, baseline = self.root / "当前清单", self.root / "业务清单"
        with physical(old) as cursor:
            cursor.execute("ALTER TABLE identity_versions DROP COLUMN hidden_pages")
        original = fingerprint(old)
        self.command("manifest", self.db, "-o", baseline)
        self.command("pair-manifest", self.db, old, *self.options, "-o", self.catalog)
        self.command("pair-manifest", current, self.accounts, *self.options, "-o", reference)
        result = self.command("preflight", self.db, old, *self.options, "--business-manifest", baseline,
                              "--pair-manifest", self.catalog, "--compare-current", self.accounts, reference,
                              "--current-business", current)
        self.assertIn("菜单变化 0 个", result)
        self.assertIn("有效站点授权新增 0 对，移除 0 对", result)
        self.assertNotIn("请保持隔离", result)
        self.assertNotIn("未对照", result)
        self.assertEqual(fingerprint(old), original)

        with session(old, "identity") as db:
            self.assertNotIn("hidden_pages", db.columns("identity_versions"))

    def test_two_table_boundary(self):
        old = testkit.clone(self, self.accounts)
        with physical(old) as cursor:
            cursor.execute("DROP TABLE identity_versions")
        self.reject_account(old, "两表")

    def test_preflight(self):
        complete, actor = self.three_versions()
        baseline, catalog = self.root / "基准 #1", self.root / "独立原单 #2"
        self.command("manifest", self.db, "-o", baseline)
        self.command("pair-manifest", self.db, complete, *self.options, "-o", catalog)
        shorter, gap = testkit.clone(self, complete), testkit.clone(self, complete)
        for target, version in ((shorter, 3), (gap, 2)):
            with session(target, "identity", write=True) as db:
                deleted = db.execute("DELETE FROM identity_versions WHERE actor_id=? AND version=?", (actor, version))
                self.assertEqual(deleted.rowcount, 1)
        prior = self.root / "旧单"
        with patch.object(recover, "check_account_history"):
            self.command("pair-manifest", self.db, gap, *self.options, "-o", prior)
        other = testkit.clone(self, self.db)
        with session(other, "business", write=True) as db:
            db.execute("UPDATE daily SET kwh=kwh+1 WHERE station='S2'")
        alternate = self.root / "另一业务清单"
        self.command("manifest", other, "-o", alternate)
        wrong_size = self.root / "标记异常"
        payload = recover.load_manifest(baseline)
        payload["tables"]["daily"]["rows"] = float(payload["tables"]["daily"]["rows"])
        recover.write_manifest(wrong_size, payload)
        empty = testkit.fresh(self)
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
                self.assertIn("未对照当前授权", log)
                self.assertIn("--compare-current", log)
            self.assertEqual(before, {p: fingerprint(p) for p in self.root.iterdir()})

        check()
        check("账号库内容摘要", accounts=self.accounts)
        check("账号库内容摘要", accounts=shorter)
        check("版本历史", accounts=gap, pair=prior)
        check("业务库", business=other)
        check("两份清单", reference=alternate)
        check("清单损坏", reference=wrong_size)
        check("程序提交", commit="b" * 40)
        check("提交号", commit="abc")
        check("备份时点", stamp="2026-11-02T08:00:00+08:00")
        check("时区", stamp="2026-11-01T08:00:00")
        check("业务库", business=empty)
        check("账号库", accounts=empty)
        check("配对清单", pair=broken)
        check("业务基准清单", reference=broken)
        check("存在", reference=self.root / "虚构未提供文件")
        check("独立", reference=catalog)
        check("独立", accounts=self.db)

    def test_preflight_compares_restored_access_without_disclosing_accounts(self):
        source = testkit.clone(self, self.accounts)
        directory = identity.AccountDirectory(source)
        actor = directory.list()[0]["actorId"]
        identity.create_account(source, uuid4().hex, uuid4().hex, "manager", ["S1", "S2"])
        manager, = (r["actorId"] for r in directory.list() if r["role"] == "manager")
        target = testkit.clone(self, source)
        directory.update(actor, 1, enabled=False)
        directory.update(manager, 1, role="manager", stations=["S2"])
        identity.create_account(source, uuid4().hex, uuid4().hex, "reviewer", ["S1"])
        current = testkit.clone(self, source)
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
        self.assertIn("请保持隔离，复核账号", result)
        self.assertIn("未对照当前业务库", result)
        for expected in ("重新启用 1 个", "不再可用 1 个", "新增 2 对", "移除 1 对"):
            self.assertIn(expected, result)
        for hidden in (actor, manager, self.username, "S1", "S2", "reviewer", "operator"):
            self.assertNotIn(hidden, result)
        self.command(*args, "--compare-current", current, self.catalog, error="独立")
        self.command(*args, "--compare-current", self.accounts, reference, error="当前账号库与预留")
        self.assertEqual(before, {p: fingerprint(p) for p in self.root.iterdir()})

    def test_preflight_can_compare_department_scope_with_identical_account_grants(self):
        actor, = recover.account_state(self.accounts)[1]
        reference, baseline = self.root / "当前配对", self.root / "业务清单"
        current = testkit.clone(self, self.db)
        accounts = testkit.clone(self, self.accounts)
        with session(current, "business", write=True) as db:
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
        self.assertIn("可能包含已撤销的站点", result)
        self.assertNotIn("未对照", result)
        self.assertIn("关联或命中来源变化 1 个", result)
        for hidden in (actor, "S1", self.username, current.name, self.commit):
            self.assertNotIn(hidden, result)
        self.command(*args, "--current-business", self.db, error="独立")
        self.assertEqual(before, {p: fingerprint(p) for p in self.root.iterdir()})
        reverse = self.root / "另一基准"
        self.command("manifest", current, "-o", reverse)
        result = self.command("preflight", current, accounts, *self.options, "--business-manifest", reverse,
                              "--pair-manifest", reference, "--compare-current", self.accounts, self.catalog,
                              "--current-business", self.db)
        self.assertIn("有效站点授权新增 0 对，移除 1 对", result)
        self.assertNotIn("可能包含已撤销的站点", result)

    def test_linked_scope_counts_a_station_once_and_honors_both_disable_flags(self):
        actor, = recover.account_state(self.accounts)[1]
        active = {actor: dict(actorId=actor, enabled=True, stations=["S1", "S2"])}
        with session(self.db, "business", write=True) as db:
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
        reference, baseline = self.root / "当前配对", self.root / "业务清单"
        current = testkit.clone(self, self.db)
        accounts = testkit.clone(self, self.accounts)
        self.command("manifest", self.db, "-o", baseline)
        self.command("pair-manifest", self.db, self.accounts, *self.options, "-o", self.catalog)
        self.command("pair-manifest", current, accounts, *self.options, "-o", reference)
        args = ["preflight", self.db, self.accounts, *self.options, "--business-manifest", baseline,
                "--pair-manifest", self.catalog, "--current-business", current, "--compare-current", accounts]
        self.assertIn("有效站点授权新增 0 对，移除 0 对", self.command(*args, reference))
        original = recover.linked_difference

        def changed(*files):
            notice = original(*files)
            with session(current, "business", write=True) as db:
                db.execute("UPDATE daily SET kwh=kwh+1 WHERE station='S2'")
            return notice

        with patch.object(recover, "linked_difference", changed):
            self.assertNotIn("预检通过", self.command(*args, reference, error="输入发生变化"))

        actor, = recover.account_state(accounts)[1]
        with session(current, "business", write=True) as db:
            db.execute("INSERT INTO trial_account_bindings VALUES(?,?,?,?,?,?,?)",
                       (actor, 1, "未知档案", '["S1-RUN"]', 1, uuid4().hex, self.stamp))
        self.assertNotIn("预检通过", self.command(*args, reference, error="当前业务库与预留"))
        other = self.root / "错档配对"
        self.command("pair-manifest", current, accounts, *self.options, "-o", other, error="关联")
        with patch.object(recover, "linked_scope"):
            self.command("pair-manifest", current, accounts, *self.options, "-o", other)
        message = self.command(*args, other, error="关联")
        for hidden in ("预检通过", "新增", "未知档案", "S1", actor):
            self.assertNotIn(hidden, message)

    def test_preflight_can_check_the_current_point_against_separate_records(self):
        reference, baseline = self.root / "当前配对", self.root / "基准"
        current = testkit.clone(self, self.accounts)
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
        baseline, pinned, alternate = (self.root / name for name in ("业务清单", "现行配对", "另份配对"))
        self.command("manifest", self.db, "-o", baseline)
        self.command("pair-manifest", self.db, self.accounts, *self.options, "-o", self.catalog)
        another = testkit.clone(self, self.accounts)
        source = testkit.clone(self, self.accounts)
        directory = identity.AccountDirectory(source)
        directory.update(directory.list()[0]["actorId"], 1, enabled=False)
        current = testkit.clone(self, source)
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
        reference = self.root / "虚构现清单"
        current = testkit.clone(self, self.accounts)
        self.command("manifest", self.db, "-o", original)
        self.command("pair-manifest", self.db, self.accounts, *self.options, "-o", self.catalog)
        self.command("pair-manifest", self.db, current, *self.options, "-o", reference)
        args = ["preflight", self.db, self.accounts, *self.options, "--business-manifest", original,
                "--pair-manifest", self.catalog, "--compare-current", current, reference]
        self.assertIn("新增 0 对，移除 0 对", self.command(*args))
        report = recover.access_difference
        for victim in (reference, current):
            def change(*values):
                if victim == current:
                    with session(current, "identity", write=True) as db:
                        db.execute("UPDATE identity_versions SET enabled=0")
                else:
                    stat = victim.stat()
                    os.utime(victim, ns=(stat.st_atime_ns, stat.st_mtime_ns - 1000000000))
                return report(*values)

            with patch.object(recover, "access_difference", change):
                log = self.command(*args, error="输入发生变化")
                self.assertNotIn("预检通过", log)
                self.assertNotIn("重新启用", log)
        with session(current, "identity", write=True) as db:
            db.execute("UPDATE identity_versions SET stations='invalid'")
        # 即使账号快照与重新制出的清单一致，非法范围也不能进入比较结果。
        bad_manifest = self.root / "重制"
        self.command("pair-manifest", self.db, current, *self.options, "-o", bad_manifest, error="授权配置")
        log = self.command(*args, error="授权变化")
        self.assertNotIn("invalid", log)
        self.assertNotIn("预检通过", log)

    def test_access_changes_count_active_accounts_and_stations_separately(self):
        old = dict(enabled=True, role="operator", stations=["S1"])
        current = dict(old, role="manager", stations=["S1", "S2"], hiddenPages=["daily"])
        message = recover.access_difference({"a": current}, {"a": old, "b": old})
        for text in ("换岗 1 个", "新增可用账号 1 个", "新增 1 对", "移除 1 对", "菜单变化 1 个"):
            self.assertIn(text, message)

    def test_preflight_cli_requires_both_manifests(self):
        args = [sys.executable, "-E", "-B", recover.__file__, "preflight", *self.options]
        reference = ["--business-manifest", self.root / "虚构基准"]
        pair = ["--pair-manifest", self.catalog]
        extra = self.root / "虚构多余参数"
        for options in (reference, pair, [*reference, *pair, "-o", extra],
                        [*reference, *pair, "--compare-current"],
                        [*reference, *pair, "--current-point", self.commit, self.stamp],
                        [*reference, *pair, "--current-business"],
                        [*reference, *pair, "--compare-current", extra, "--current-business", "--current-business"],
                        [*reference, *pair, "--expect-current-pair-sha256", "c"*64],
                        [*reference, *pair, "--compare-current", extra,
                         "--expect-current-pair-sha256", "c"*64, "--expect-current-pair-sha256", "d"*64],
                        [*reference, *pair, "--compare-current", extra, "--current-point", self.commit],
                        [*reference, *pair, "--compare-current", extra, "--current-point", self.commit, self.stamp,
                         "--current-point", self.commit, self.stamp]):
            result = subprocess.run([*args, *options], cwd=self.root, capture_output=True, text=True, timeout=20,
                                    env=testkit.environment(self.db, self.accounts))
            self.assertEqual(result.returncode, 2)
            self.assertFalse(result.stdout)
            self.assertIn("预检参数", result.stderr)
            self.assertNotIn(str(self.root), result.stderr)
            self.assertNotIn(extra.name, result.stderr)
            self.assertFalse(extra.exists())

    def test_duplicate_options_never_replace_a_previous_snapshot(self):
        original, reference, extra = (self.root / n for n in ("基准", "当前配对", "虚构错误输入"))
        args = ["preflight", *self.options, "--business-manifest", original, "--pair-manifest", self.catalog,
                "--compare-current", reference]
        for duplicate in (["--compare-current", extra], ["--compare-current", reference],
                          ["--compare-curr", extra], ["--business-manifest", extra], [f"--pair-manifest={extra}"],
                          ["--commit", "b"*40], ["--backup-time", "2026-11-02T08:00:00+08:00"]):
            with self.subTest(flag=duplicate[0]):
                result = subprocess.run([sys.executable, "-B", recover.__file__, "preflight", *duplicate, *args[1:]],
                                        capture_output=True, text=True, timeout=20, env=testkit.environment(self.db))
                self.assertEqual(result.returncode, 2)
                self.assertEqual(result.stdout, "")
                self.assertIn("预检参数", result.stderr)
                self.assertNotIn(str(self.root), result.stderr)
        for argv in (["verify", "-m", extra, "--manifest", original],
                     ["manifest", "--output", extra, "-o", self.root / "新清单"]):
            with redirect_stderr(io.StringIO()), self.assertRaises(SystemExit) as error:
                recover.main(list(map(str, argv)))
            self.assertEqual(error.exception.code, 2)
        self.assertFalse(list(self.root.iterdir()))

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
        os.link(self.catalog, alias)
        self.command(*args, alias, error="独立")
        original = recover.linked_scope
        for victim in (reference, self.catalog):
            def change(*values):
                result = original(*values)
                info = victim.stat()
                os.utime(victim, ns=(info.st_atime_ns, info.st_mtime_ns-1000000000))
                return result
            with patch.object(recover, "linked_scope", change):
                self.command(*args, reference, error="输入发生变化")

    def test_account_damaged_before_pairing(self):
        empty = testkit.fresh(self)
        self.reject_account(empty, "完整性")
        with closing(connect(empty)) as raw:
            self.assertEqual(Connection(raw, empty).tables(), set())
        for sql, reason in (("DELETE FROM identity_actors", "账号库外键"),
                            ("DELETE FROM identity_accounts", "账号库外键"),
                            ("DROP TABLE identity_actors", "账号库结构"),
                            ("ALTER TABLE identity_versions MODIFY role LONGBLOB NOT NULL", "账号库字段类型"),
                            ("UPDATE identity_accounts SET salt=CHAR(0)", "完整性"),
                            ("UPDATE identity_accounts SET password_hash=CHAR(0)", "完整性"),
                            ("UPDATE identity_accounts SET role='reviewer'", "授权配置"),
                            ("UPDATE identity_versions SET hidden_pages='[1]'", "授权配置")):
            with self.subTest(reason=reason):
                broken = testkit.clone(self, self.accounts)
                with physical(broken, orphan=True) as cursor:
                    cursor.execute(sql)
                self.reject_account(broken, reason)

    def test_account_schema_before_pairing(self):
        changed_rule = testkit.clone(self, self.accounts)
        with physical(changed_rule) as cursor:
            cursor.execute("ALTER TABLE identity_actors DROP FOREIGN KEY identity_actors_ibfk_1")
            cursor.execute("ALTER TABLE identity_actors ADD FOREIGN KEY(username) REFERENCES identity_accounts(username)")
        self.reject_account(changed_rule, "结构")
        for change in ("MODIFY version DOUBLE NOT NULL", "RENAME COLUMN changed_at TO other",
                       "DROP PRIMARY KEY, ADD PRIMARY KEY(version,actor_id)",
                       "DROP FOREIGN KEY identity_versions_ibfk_1",
                       "ADD COLUMN other BIGINT"):
            with self.subTest(change=change):
                damaged = testkit.clone(self, self.accounts)
                with physical(damaged, orphan=True) as cursor:
                    if change.startswith("DROP PRIMARY KEY"):
                        cursor.execute("CREATE INDEX by_actor ON identity_versions(actor_id)")
                    cursor.execute("ALTER TABLE identity_versions " + change)
                self.reject_account(damaged, "结构")

    def test_interleaved_recovery(self):
        second, third = testkit.clone(self, self.accounts), testkit.clone(self, self.db)
        directory = identity.AccountDirectory(second)
        actor = directory.list()[0]["actorId"]
        directory.update(actor, 1, role="manager", stations=["S2"], hidden_pages=["daily"])
        with session(third, "business", write=True) as db:
            db.execute("INSERT INTO daily VALUES ('S1','2024-02-29',27,1)")
        before = {p: fingerprint(p) for p in (self.db, self.accounts, second, third)}
        points = [(self.db, self.accounts), (self.db, second), (third, second)]
        pairs, catalogs = [], {}
        for i, (business, accounts) in enumerate(points):
            pair = self.root / f"pair-{i}"
            flags = ["--commit", self.commit, "--backup-time", f"2026-11-01T0{i}:00:00Z"]
            self.command("pair-manifest", business, accounts, *flags, "-o", pair)
            pairs.append([*flags, "-m", pair])
            data = json.loads(pair.read_bytes())
            self.assertEqual(set(data), {"format", "commit", "backupTime", "business", "accounts", "checksum"})
            self.assertEqual(data["business"], recover.digest(recover.inventory(business)))
            self.assertEqual(data["accounts"], recover.account_state(accounts)[0])
            for hidden in (business.name, accounts.name, self.username, actor, str(self.root), "S1-D1"):
                self.assertNotIn(hidden, pair.read_text())
            if business not in catalogs:
                catalogs[business] = self.root / f"business-{i}"
                self.command("manifest", business, "-o", catalogs[business])
        for i in (2, 1, 0):
            business, accounts = points[i]
            recovered, copy = testkit.clone(self, business), testkit.clone(self, accounts)
            self.command("verify", recovered, "-m", catalogs[business])
            self.command("pair-verify", recovered, copy, *pairs[i])
            self.command("pair-verify", recovered, second if i == 0 else self.accounts,
                         *pairs[i], error="账号库内容摘要")
            self.command("pair-verify", self.db if i == 2 else third, copy, *pairs[i], error="业务库内容摘要")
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
        self.catalog.chmod(0o600)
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
        demo = testkit.fresh(self)
        with create_server(demo):
            pass
        args = [*self.options, "-o", self.catalog]
        for a, b, reason in ((self.db, self.db, "独立"), (demo, self.accounts, "账号模式"),
                             (self.db, replace(self.db, host="localhost"), "独立"),
                             (self.accounts, self.db, "业务库"), (self.db, demo, "账号库")):
            self.command("pair-manifest", a, b, *args, error=reason)
            self.assertFalse(self.catalog.exists())
        for purpose, sql in (("business", "UPDATE daily SET kwh=kwh+1 WHERE station='S2'"),
                             ("identity", "UPDATE identity_versions SET enabled=1-enabled")):
            original = recover.linked_scope
            target = self.db if purpose == "business" else self.accounts

            def change(*values):
                result = original(*values)
                with session(target, purpose, write=True) as db:
                    db.execute(sql)
                return result

            with patch.object(recover, "linked_scope", change):
                self.command("pair-manifest", self.db, self.accounts, *args, error="输入发生变化")
                self.assertFalse(self.catalog.exists())
            self.command("pair-manifest", self.db, self.accounts, *args)
            self.command("pair-manifest", self.db, self.accounts, *args, error="已存在")
            with patch.object(recover, "linked_scope", change):
                self.command("pair-verify", self.db, self.accounts, *self.options, "-m", self.catalog,
                             error="输入发生变化")
            self.catalog.unlink()


class FileTest(CommandTest):
    def setUp(self):
        super().setUp()
        self.source = self.root / "sample.sql"
        self.destination = self.root / "rebuilt.sql"
        self.export(self.source, b"-- MySQL dump: synthetic fixture\nSELECT 1;\n")

    @staticmethod
    def export(path, content):
        if path.exists():
            path.chmod(0o600)
        path.write_bytes(content)
        path.chmod(0o400)
        return sha256(content).hexdigest()

    def rejected(self, *args, reason="未完成", output=None):
        before = {p: fingerprint(p) for p in self.root.iterdir() if p.is_file()}
        dest = output or self.destination
        self.command(*args, "-o", dest, error=reason)
        self.assertEqual(before, {p: fingerprint(p) for p in self.root.iterdir() if p.is_file()})
        self.assertFalse(os.path.lexists(dest))

    def test_logical_equivalence_and_content_checks(self):
        source = testkit.fresh(self)
        with create_server(source):
            pass
        manifest = self.root / "外置清单"
        self.command("manifest", source, "-o", manifest)
        copy = testkit.clone(self, source)
        with physical(copy) as cursor:
            cursor.execute("CREATE TEMPORARY TABLE reordered AS SELECT * FROM daily ORDER BY station DESC, day DESC")
            cursor.execute("DELETE FROM daily")
            cursor.execute("INSERT INTO daily SELECT * FROM reordered")
            cursor.execute("ANALYZE TABLE daily")
        self.assertIn("内容一致", self.command("verify", source, copy, "-m", manifest))
        self.command("verify", source, source, "-m", manifest, error="独立")
        for sql, issue in (("UPDATE daily SET kwh=kwh+1 WHERE station='S2'", "daily"),
                           ("ALTER TABLE activity_records AUTO_INCREMENT=200", "结构"),
                           ("UPDATE pc_storage SET purpose='business'", "模式"),
                           ("DROP TRIGGER organization_department_version", "结构")):
            with self.subTest(issue=issue):
                copy = testkit.clone(self, source)
                with physical(copy) as cursor:
                    cursor.execute(sql)
                self.command("verify", copy, "-m", manifest, error=issue)
        damaged = self.root / "错误清单"
        damaged.write_bytes(manifest.read_bytes().replace(b'"rows":', b'"rows": ', 1))
        self.command("verify", source, "-m", damaged, error="清单损坏")

    def test_growth_truncation_and_rejected_chains(self):
        # 模拟只读逻辑导出件，包含非整块文件尾。不会执行其中的文本。
        a = self.source
        b, c, one, two, full = [self.root / s for s in ("large.sql", "small.sql", "one.diff", "two.diff", "base.sql")]
        sa = recover.file_hash(a).hex()
        sb = self.export(b, a.read_bytes() + ("-- 虚构导出内容\n" * 5000).encode())
        sc = self.export(c, a.read_bytes() + b"-- changed\n")
        self.command("full", a, "--sha256", sa, "-o", full)
        self.assertEqual(fingerprint(full)[-1], fingerprint(a)[-1])
        self.command("delta", full, b, "--base-sha256", sa, "--sha256", sb, "-o", one)
        self.command("delta", b, c, "--base-sha256", sb, "--sha256", sc, "-o", two)
        for chain, expected in (((full,), a), ((full, one), b), ((full, one, two), c)):
            self.command("restore", *chain, "--sha256", recover.file_hash(expected).hex(), "-o", self.destination)
            self.assertTrue(expected.read_bytes() == self.destination.read_bytes())
            self.assertEqual(self.destination.stat().st_mode & 0o777, 0o400)
            self.destination.unlink()
        for chain in ((c, one, two), (a, two, one), (a, one, one), (a, two), (a, one),
                      (a,), (a, self.root / "missing.diff"), (one, two)):
            with self.subTest(inputs=[p.name for p in chain]):
                self.rejected("restore", *chain, "--sha256", sc)
        self.rejected("restore", a, one, two, "--sha256", sa)
        other = self.root / "other.dmp"
        self.export(other, a.read_bytes())
        self.rejected("restore", other, one, two, "--sha256", sc, output=self.root / "new.dmp")
        damaged = self.root / "broken.diff"
        raw = one.read_bytes()
        split = len(raw) // 2
        changed = raw[:split] + bytes([raw[split] ^ 1]) + raw[split + 1:]
        for data in (raw[:8], b"x" + raw[1:], raw[:-1], raw + b"x", changed,
                     changed[:-32] + sha256(changed[:-32]).digest()):
            self.export(damaged, data)
            self.rejected("restore", a, damaged, two, "--sha256", sc)
        for digest in ("", "A"*64, sa, sc):
            self.rejected("full", b, "--sha256", digest)
        self.rejected("delta", a, b, "--base-sha256", sc, "--sha256", sb, output=self.root / "out.diff")
        self.rejected("delta", a, b, "--base-sha256", sa, "--sha256", sc, output=self.root / "out.diff")

    def test_no_clobber_aliases_wrong_types_and_changed_inputs(self):
        source, output = self.source, self.destination
        digest = recover.file_hash(source).hex()
        alias = self.root / "alias.sql"
        os.link(source, alias)
        options = ["--base-sha256", digest, "--sha256", digest]
        self.rejected("delta", source, alias, *options, reason="独立", output=self.root / "out.diff")
        twin = self.root / "twin.sql"
        self.export(twin, source.read_bytes())
        self.rejected("delta", source, twin, *options, reason="无需生成", output=self.root / "out.diff")
        for path in (source, alias, twin):
            self.command("full", source, "--sha256", digest, "-o", path, error="已存在")
        output.symlink_to(self.root / "absent")
        self.command("restore", source, "--sha256", digest, "-o", output, error="已存在")
        self.assertTrue(output.is_symlink())
        output.unlink()
        link = self.root / "link.sql"
        link.symlink_to(source)
        self.rejected("full", link, "--sha256", digest, reason="软链接")
        for ext in ("bin", "dat", "ibd"):
            other = self.root / ("sample." + ext)
            self.export(other, source.read_bytes())
            self.rejected("full", other, "--sha256", digest, reason="只读")
        twin.chmod(0o600)
        self.rejected("full", twin, "--sha256", digest, reason="只读")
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
        samples = [(None, ""), ("", None), (1, ""), (1.0, ""), ("1", ""),
                   (b"1", ""), ("a", "bc"), ("ab", "c")]
        self.assertEqual(len({recover.table_hash([pair])["sha256"] for pair in samples}), len(samples))


if __name__ == "__main__":
    unittest.main()
