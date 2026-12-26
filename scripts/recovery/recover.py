"""只读核验停写后独立恢复的原生业务库、身份目录和外置清单。"""
import argparse
import json
import os
import re
import shutil
import struct
import sys
import tempfile
import time
from contextlib import contextmanager
from datetime import datetime
from hashlib import sha256
from itertools import combinations, groupby
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "services" / "api"))
import check_business_restore as business
from database import Database, Error, session, settings
from domain import Problem
from identity._accounts import _ITERATIONS
from identity.lifecycle import _public
from restore_support import Mismatch, configured_pair, independent, require, snapshot


FORMAT = "native-business-v1"
PAIR_FORMAT = "native-pair-v1"
PAIR_COMMANDS = ("pair-manifest", "pair-verify", "preflight")
MAGIC = {".sql": b"PCSQLD02", ".dmp": b"PCDMDP02"}
HEADER = struct.Struct(">8sQ32sQ32s")
NUMBER = struct.Struct(">Q")
BLOCK = 4096
DIGEST = sha256().digest_size
HEX = re.compile("[0-9a-f]{64}")


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False).encode("ascii")


def file_hash(path):
    digest = sha256()
    with path.open("rb") as stream:
        for part in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(part)
    return digest.digest()


def table_hash(rows):
    # 固定列数和顺序。用类型及长度分隔字段，区别空值、文本、数值与二进制原件。
    digest = sha256()
    count = 0
    for row in rows:
        count += 1
        for value in row:
            if value is None:
                digest.update(b"n")
            elif isinstance(value, int):
                digest.update(b"i" + struct.pack(">q", value))
            elif isinstance(value, float):
                digest.update(b"f" + struct.pack(">d", value))
            else:
                text = isinstance(value, str)
                data = value.encode("utf-8") if text else value
                digest.update(b"t" if text else b"b")
                digest.update(NUMBER.pack(len(data)))
                digest.update(data)
    return {"rows": count, "sha256": digest.hexdigest()}


def digest(value):
    return sha256(canonical(value)).hexdigest()


def inventory(config):
    """只使用配套程序的结构及主键次序，含内部排序列和原件字节。"""
    with snapshot(config) as (db, mode, names):
        schema = business.schema(db)
        business._business_checks(db, mode, names)
        columns, primary = business._expected(db.mysql)[:2]
        tables = {}
        for name in sorted(names):
            keys = [columns[name].index(k) for k in primary[name]]
            tables[name] = table_hash(business.keyed_rows(db, name, keys))
        return dict(format=FORMAT, driver=config.driver, mode="account" if mode else "demo",
                    schema=digest(schema), tables=tables)


def write_manifest(path, data):
    checksum = sha256(canonical(data)).hexdigest()
    path.write_bytes(canonical(dict(data, checksum=checksum)) + b"\n")


def load_manifest(path, kind=FORMAT):
    invalid = "清单损坏或版本不支持"
    require(path.stat().st_size <= 1024 * 1024, invalid)
    data = path.read_bytes()
    try:
        payload = json.loads(data)
    except ValueError:
        raise Mismatch(invalid) from None
    require(isinstance(payload, dict) and payload.get("format") == kind, invalid)
    checksum = payload.pop("checksum", None)
    require(checksum == sha256(canonical(payload)).hexdigest()
            and data == canonical(dict(payload, checksum=checksum)) + b"\n", invalid)
    if kind == PAIR_FORMAT:
        require(payload.keys() == {"format", "commit", "backupTime", "business", "accounts"}
                and all(isinstance(payload[k], str) and re.fullmatch(r"[0-9a-f]{64}", payload[k])
                        for k in ("business", "accounts")), "配对清单字段异常")
        validate_point(payload["commit"], payload["backupTime"])
    else:
        require(payload.keys() == {"format", "driver", "mode", "schema", "tables"}
                and payload["driver"] in ("mysql", "dm") and payload["mode"] in ("demo", "account")
                and HEX.fullmatch(payload["schema"]) and isinstance(payload["tables"], dict)
                and all(isinstance(v, dict) and v.keys() == {"rows", "sha256"}
                        and type(v["rows"]) is int and v["rows"] >= 0 and HEX.fullmatch(v["sha256"])
                        for v in payload["tables"].values()), invalid)
    return payload


def verify_inventory(current, expected):
    require(all(current[k] == expected[k] for k in ("driver", "mode", "schema")),
            "业务库驱动、模式或结构不一致")
    for name, content in current["tables"].items():
        require(expected["tables"].get(name) == content, f"{name} 与外置清单不一致")
    require(current == expected, "业务库与清单不一致")


def file_state(path):
    require(not path.is_symlink() and path.is_file(), "请提供已存在的独立文件，不能使用软链接")
    info = path.stat()
    return info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns


@contextmanager
def stable(paths):
    states = [file_state(p) for p in paths]
    require(len({s[:2] for s in states}) == len(paths), "所有输入文件须各自独立")
    yield
    require(all(file_state(p) == state for p, state in zip(paths, states)), "读取期间输入发生变化")


@contextmanager
def stable_databases(*configs):
    """先排除复用同一库，发布或报成功前再从新会话复读，拒绝可见变动。"""
    for left, right in combinations(configs, 2):
        independent(left, right)
    checked = {}

    def read(config, reader=inventory):
        value = reader(config)
        checked[config] = reader, value
        return value

    yield read
    for config, (reader, value) in checked.items():
        require(reader(config) == value, "读取期间数据库输入发生变化")


def check_destination(path):
    require(not os.path.lexists(path), "输出已存在，请另选新文件")


@contextmanager
def publish(destination, inputs):
    # 临时文件位于同一文件系统。硬链接只在目标不存在时创建，竞态下也不会覆盖。
    destination = destination.parent.resolve(strict=True) / destination.name
    check_destination(destination)
    with tempfile.TemporaryDirectory(dir=destination.parent) as work:
        stage = Path(work) / "result"
        stage.touch(mode=0o600)
        with stable(inputs):
            yield stage
            with stage.open("rb") as stream:
                os.fsync(stream.fileno())
        stage.chmod(0o400)
        check_destination(destination)
        os.link(stage, destination)


# 主键顺序和可空字段按身份目录定义核对。禁止通过会自动建表或升级的入口打开。
ACCOUNT_COLUMNS = {
    "identity_accounts": ("username", "role", "stations", "salt", "iterations", "password_hash"),
    "identity_actors": ("username", "actor_id"),
    "identity_versions": ("actor_id", "version", "enabled", "role", "stations", "changed_at", "hidden_pages"),
}
ACCOUNT_KEYS = {
    "identity_accounts": ("username",),
    "identity_actors": ("username",),
    "identity_versions": ("actor_id", "version"),
}
ACCOUNT_LINKS = {("identity_actors", "username", "identity_accounts", "username"),
                 ("identity_versions", "actor_id", "identity_actors", "actor_id")}


def check_account_tables(db):
    invalid = "账号库结构与支持的三表格式不符"
    tables = db.tables() - {"pc_storage"}
    require(tables != {"identity_accounts", "identity_actors"}, "账号库缺少版本表，不支持两表格式")
    require(tables == ACCOUNT_COLUMNS.keys()
            and list(db.execute("SELECT id,purpose FROM pc_storage")) == [(1, "identity")], invalid)
    columns, keys, indexes, triggers = business._catalog(db)
    require(not triggers, invalid)
    fields = {name: [] for name in tables}
    for table, name, kind, *info in columns:
        if table == "pc_storage":
            continue
        fields[table].append(name)
        null = info[0] == "YES" if db.mysql else info[-1] == "Y"
        require(null == (name in ("changed_at", "hidden_pages")), invalid)
        if name in ("iterations", "version", "enabled"):
            types = ("BIGINT",)
        elif name in ("salt", "password_hash"):
            types = ("LONGBLOB",) if db.mysql else ("BLOB", "IMAGE")
        elif name == "hidden_pages":
            types = ("LONGTEXT",) if db.mysql else ("CLOB", "TEXT")
        else:
            types = ("VARCHAR(224)",) if db.mysql else ("VARCHAR", "VARCHAR2")
        require(kind.upper() in types, "账号库字段类型或结构不符")
    for table, expected in ACCOUNT_COLUMNS.items():
        if table == "identity_versions" and len(fields[table]) == 6:
            expected = expected[:-1]
        require(tuple(fields[table]) == expected, invalid)
    pk, fk = {}, set()
    for table, _, field, parent, remote in keys:
        if parent:
            fk.add((table, field, parent, remote))
        elif table != "pc_storage":
            pk.setdefault(table, []).append(field)
    require({k: tuple(v) for k, v in pk.items()} == ACCOUNT_KEYS and fk == ACCOUNT_LINKS, invalid)
    if db.mysql:
        actions = db._query("""SELECT TABLE_NAME, UPDATE_RULE, DELETE_RULE
            FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE()""")
    else:
        actions = db._query("""SELECT TABLE_NAME, 'NO ACTION', DELETE_RULE FROM ALL_CONSTRAINTS
            WHERE OWNER=? AND CONSTRAINT_TYPE='R'""", (db.config.name,))
    rules = {table: (update, delete) for table, update, delete in actions}
    restrict = ("NO ACTION", "RESTRICT")
    require(rules.keys() == {"identity_actors", "identity_versions"}
            and all(update in restrict for update, _ in rules.values())
            and rules["identity_actors"][1] == "CASCADE" and rules["identity_versions"][1] in restrict, invalid)
    require(any(table == "identity_actors" and (not kind if db.mysql else kind == "UNIQUE")
                and [r[3] for r in items] == ["actor_id"]
                for (table, _, kind), items in groupby(indexes, lambda r: r[:3])), invalid)
    try:
        business._check_foreign(db, {(t, (c,), p, (k,)) for t, c, p, k in ACCOUNT_LINKS})
    except Mismatch:
        raise Mismatch("账号库外键检查未通过") from None
    return columns, "hidden_pages" in fields["identity_versions"]


def check_account_history(db):
    # 外键只校验已有的子记录，还需从账号一侧检查是否缺少映射。
    require(db.execute("""
        SELECT 1 FROM identity_accounts a
        LEFT JOIN identity_actors m ON m.username = a.username
        WHERE m.actor_id IS NULL LIMIT 1
    """).fetchone() is None, "账号库缺少操作人映射")
    # 复合主键保证同一操作人的版号唯一。仅核验现有版号范围，无法推断遗失的末版。
    require(db.execute("""
        SELECT 1 FROM identity_actors m
        LEFT JOIN identity_versions v ON v.actor_id = m.actor_id
        GROUP BY m.actor_id
        HAVING COUNT(v.version) = 0 OR MIN(v.version) <> 1 OR MAX(v.version) <> COUNT(v.version)
        LIMIT 1
    """).fetchone() is None, "账号库版本历史缺失或不连续")


def account_state(config):
    """所有历史均须能按现行授权规则解读。清单只保留一个整库摘要。"""
    try:
        with session(config, "identity") as db:
            columns, has_menu = check_account_tables(db)
            check_account_history(db)
            accounts = {}
            menu = "hidden_pages" if has_menu else "NULL AS hidden_pages"
            for row in db.execute(f"""
                SELECT actor_id, version, enabled, role, stations, {menu}
                FROM identity_versions ORDER BY actor_id, version
            """):
                actor = row["actor_id"]
                require(re.fullmatch("[0-9a-f]{32}", actor) and row["enabled"] in (0, 1), "账号授权字段异常")
                accounts[actor] = _public(row)
            for original in db.execute("""
                SELECT a.salt,a.iterations,a.password_hash,a.role,a.stations,v.role AS first_role,
                    v.stations AS first_stations FROM identity_accounts a
                JOIN identity_actors m ON m.username=a.username
                JOIN identity_versions v ON v.actor_id=m.actor_id AND v.version=1
            """):
                salt, iterations, password_hash, role, stations, first_role, first_stations = original
                require(role == first_role and stations == first_stations, "账号授权配置与首版不一致")
                require(isinstance(salt, bytes) and len(salt) == 16 and iterations == _ITERATIONS
                        and isinstance(password_hash, bytes) and len(password_hash) == 32, "账号库完整性检查未通过")
            tables = {t: table_hash(db.execute(f"SELECT * FROM {t} ORDER BY {','.join(key)}"))
                      for t, key in ACCOUNT_KEYS.items()}
            return digest([config.driver, columns, tables]), accounts
    except (Problem, Error):
        raise Mismatch("账号库用途、完整性或授权配置检查未通过") from None


@contextmanager
def checking(stage):
    try:
        yield
    except Mismatch as exc:
        raise Mismatch(f"{stage}核对失败。{exc}") from None
    except Exception:
        # 库、清单和文件系统的原始异常可能带有字段值或路径。
        raise Mismatch(f"{stage}核对失败，请检查文件及配套版本") from None


def access_difference(current, restored):
    """比较方向为当前到拟恢复。菜单仅影响页面显示，不能算作站点授权。"""
    active = {key for key, row in current.items() if row["enabled"]}
    target = {key for key, row in restored.items() if row["enabled"]}
    both = active & target
    enabled = (target - active) & current.keys()
    new = target - current.keys()
    roles = sum(current[k]["role"] != restored[k]["role"] for k in both)
    menus = sum(current[k].get("hiddenPages", []) != restored[k].get("hiddenPages", []) for k in both)
    before = {(k, s) for k in active for s in current[k]["stations"]}
    after = {(k, s) for k in target for s in restored[k]["stations"]}
    warning = "请保持隔离，复核账号启用、岗位或站点授权的变化。\n" if active != target or roles or before != after else ""
    return (f"{warning}当前至拟恢复，重新启用 {len(enabled)} 个，新增可用账号 {len(new)} 个，"
            f"不再可用 {len(active-target)} 个，换岗 {roles} 个。"
            f"账号与站点授权新增 {len(after-before)} 对，移除 {len(before-after)} 对。"
            f"菜单变化 {menus} 个。仅比较账号库末版，另核组织关联及业务访问权限。")


def linked_scope(db, accounts):
    """与演练管理页共用档案和部门命中规则。只在内存中保留对照键。"""
    import access_trial
    from modules import organization
    from modules.organization.preview import memberships

    data = organization.read_for_access(db)
    users = {u["id"]: u for u in data["users"]}
    departments = {d["id"] for d in data["departments"]}
    invalid = "档案或部门关联异常，请核对配套双库"
    require(len(users) == len(data["users"]), invalid)
    for actor, first, last, count, revision in db.execute("""
        SELECT actor, MIN(version), MAX(version), COUNT(*), MAX(organization_version)
        FROM trial_account_bindings GROUP BY actor
    """):
        require(actor in accounts and first == 1 and last == count and 1 <= revision <= data["version"], invalid)

    grants, links = set(), {}
    for actor, account in accounts.items():
        entry = access_trial._entry(db, data, account)
        rule = entry["binding"]
        uid, allowed = rule["profileId"], rule["departmentIds"]
        require(isinstance(allowed, list) and len(allowed) == len(set(allowed))
                and set(allowed) <= departments, invalid)
        if uid is None:
            require(not allowed, invalid)
        else:
            require(uid in users and type(users[uid]["enabled"]) is bool, invalid)
            require(set(memberships(users[uid])) <= departments, invalid)
        grants.update((actor, station) for station in entry["effectiveStations"])
        links[actor] = (uid, tuple(sorted(allowed)), entry["profileEnabled"], tuple(entry["sourceIds"]))
    return grants, links


def linked_difference(source, current, target, restored):
    with snapshot(source) as (before, mode, _), snapshot(target) as (after, target_mode, _):
        require(mode and target_mode,
                "当前业务库须为配套结构的账号模式快照")
        active, old = linked_scope(before, current)
        effective, new = linked_scope(after, restored)
    changed = sum(old[k] != new[k] for k in old.keys() & new.keys())
    warning = "请保持隔离，拟恢复的权限可能包含已撤销的站点。\n" if effective - active else ""
    return (f"{warning}结合组织关联后，有效站点授权新增 {len(effective-active)} 对，移除 {len(active-effective)} 对。"
            f"两边共有的账号中，关联或命中来源变化 {changed} 个。请按岗位复核实际业务入口。")


def validate_point(commit, stamp):
    require(re.fullmatch(r"[0-9a-f]{40}|[0-9a-f]{64}", commit) and int(commit, 16),
            "请指定完整的小写程序提交号")
    invalid_time = "请指定带时区、精确到秒的备份时点"
    require(re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)",
                         stamp, re.ASCII), invalid_time)
    try:
        datetime.fromisoformat(stamp.replace("Z", "+00:00"))
    except ValueError:
        raise Mismatch(invalid_time) from None


def current_config(base, *, accounts=False):
    prefix = "POWER_CURRENT_ACCOUNT_" if accounts else "POWER_CURRENT_DB_"
    host = os.getenv(prefix + "HOST", base.host)
    port = os.getenv(prefix + "PORT", str(base.port))
    name, user, password = (os.getenv(prefix + key, "") for key in ("NAME", "USER", "PASSWORD"))
    require(host.strip() and re.fullmatch("[0-9]{1,5}", port) and 0 < int(port) <= 65535
            and re.fullmatch("[A-Za-z][A-Za-z0-9_]{0,62}", name) and user.strip() and password
            and os.getenv(prefix + "DRIVER", base.driver).lower() == base.driver, "请另行指定当前对照库连接配置")
    return Database(base.driver, host, int(port), name.upper() if base.driver == "dm" else name, user, password)


def current_difference(args, read, current, source, target, restored):
    with checking("授权变化"):
        reference = args.compare_current
        trusted = load_manifest(reference, PAIR_FORMAT)
        notices = []
        if args.current_point:
            commit, stamp = args.current_point
            validate_point(commit, stamp)
            require(trusted["commit"] == commit, "当前程序提交与当前配对清单不一致")
            require(trusted["backupTime"] == stamp, "当前备份时点与当前配对清单不一致")
            notices.append("已核对当前配对清单的程序提交和备份时点。")
        if args.expect_current_pair_sha256 is not None:
            expected = args.expect_current_pair_sha256
            require(HEX.fullmatch(expected), "请提供 64 位小写十六进制文件摘要")
            require(file_hash(reference).hex() == expected, "当前配对清单文件摘要不一致")
            notices.append("已核对当前配对清单文件摘要。")
        code, active = read(current, account_state)
        require(code == trusted["accounts"], "当前账号库与预留配对清单不一致")
        notices.append(access_difference(active, restored))
        if source:
            require(digest(read(source)) == trusted["business"], "当前业务库与预留配对清单不一致")
            notices.append(linked_difference(source, active, target, restored))
        else:
            notices.append("未对照当前业务库，无法确认组织关联后的实际访问范围。请补充 --current-business。")
        return "\n".join(notices)


def pair(args):
    validate_point(args.commit, args.backup_time)
    target, accounts = settings(), settings(accounts=True)
    current = current_config(accounts, accounts=True) if args.compare_current else None
    source = current_config(target) if args.current_business else None
    inputs = [p for p in (args.manifest, args.business_manifest, args.compare_current) if p]
    configs = [c for c in (target, accounts, current, source) if c]
    output = publish(args.output, inputs) if not args.manifest else stable(inputs)
    with output as work, stable_databases(*configs) as read:
        expected = baseline = None
        if args.manifest:
            with checking("配对清单"):
                expected = load_manifest(args.manifest, PAIR_FORMAT)
                require(expected["commit"] == args.commit, "程序提交与配对清单不一致")
                require(expected["backupTime"] == args.backup_time, "备份时点与配对清单不一致")
        if args.business_manifest:
            with checking("业务基准清单"):
                baseline = load_manifest(args.business_manifest)
                require(baseline["mode"] == "account", "请提供账号模式的业务基准清单")
                require(digest(baseline) == expected["business"], "两份清单的业务内容摘要不一致")
        with checking("业务库"):
            data = read(target)
            require(data["mode"] == "account", "请提供账号模式的业务快照")
            if baseline:
                verify_inventory(data, baseline)
        with checking("账号库"):
            code, restored = read(accounts, account_state)
        hashes = dict(business=digest(data), accounts=code)
        if expected:
            changed = [name for key, name in (("business", "业务库"), ("accounts", "账号库"))
                       if hashes[key] != expected[key]]
            require(not changed, "、".join(changed) + "内容摘要与配对清单不一致")
        with checking("组织关联"), snapshot(target) as (db, _, _):
            linked_scope(db, restored)
        if work:
            write_manifest(work, dict(format=PAIR_FORMAT, commit=args.commit, backupTime=args.backup_time, **hashes))
            success = "已生成独立双库配对清单"
        else:
            success = ("双库恢复预检通过。开放访问前仍须独立核对当前权限。\n" if baseline else "") + "程序提交、备份时点和双库内容均与清单一致。"
            if current:
                success += "\n" + current_difference(args, read, current, source, target, restored)
            elif baseline:
                success += "\n未对照当前授权。请另取当前双库副本，使用 --compare-current 和 --current-business 核对撤权。"
    print(success)


def logical(args):
    if args.action == "manifest":
        config = settings()
        with publish(args.output, []) as work, stable_databases(config) as read:
            write_manifest(work, read(config))
        print("已生成独立业务清单")
        return
    configs = configured_pair() if args.also_restore else (settings(),)
    with stable([args.manifest]), stable_databases(*configs) as read:
        expected = load_manifest(args.manifest)
        failures = []
        for number, config in enumerate(configs, 1):
            try:
                verify_inventory(read(config), expected)
            except Mismatch as exc:
                failures.append(f"副本 {number} {exc}")
        require(not failures, "。".join(failures))
    print(f"{len(configs)} 份业务副本内容一致")


def difference(base, target, output, old, new):
    require(old != new, "文件未变，无需生成增量")
    checksum = sha256()
    with base.open("rb") as a, target.open("rb") as b, output.open("wb") as out:
        def emit(data):
            checksum.update(data)
            out.write(data)

        emit(HEADER.pack(MAGIC[base.suffix.lower()], base.stat().st_size, old, target.stat().st_size, new))
        for index, part in enumerate(iter(lambda: b.read(BLOCK), b"")):
            if part != a.read(BLOCK):
                emit(NUMBER.pack(index))
                emit(part)
        out.write(checksum.digest())


def apply_delta(path, patch, suffix):
    # 只写未发布的临时副本。末块缩短也按目标长度处理，增量中不执行任何 SQL。
    invalid = "增量缺失、损坏或格式不支持"
    checksum = sha256()
    end = patch.stat().st_size - DIGEST
    with patch.open("rb") as src, path.open("r+b") as out:
        def take(n):
            data = src.read(n)
            require(len(data) == n, invalid)
            checksum.update(data)
            return data

        magic, before, old, size, new = HEADER.unpack(take(HEADER.size))
        require(magic == MAGIC[suffix] and size > 0 and old != new, invalid)
        require(path.stat().st_size == before and file_hash(path) == old,
                "基线不符或增量缺失、顺序不正确")
        previous, available = -1, before
        while src.tell() < end:
            index, = NUMBER.unpack(take(NUMBER.size))
            offset = BLOCK * index
            require(index > previous and offset <= available and offset < size, invalid)
            part = take(min(BLOCK, size - offset))
            out.seek(offset)
            out.write(part)
            available = max(available, offset + len(part))
            previous = index
        require(src.tell() == end and src.read(DIGEST) == checksum.digest() and size <= available, invalid)
        out.truncate(size)
    require(file_hash(path) == new, "增量重建后的文件摘要不符")


def artifacts(args):
    paths, output = args.files, args.output
    with publish(output, paths) as work:
        base = paths[0]
        suffix = base.suffix.lower()
        require(suffix in (".sql", ".dmp") and all(not p.stat().st_mode & 0o222 for p in paths),
                "只接收只读的原生逻辑导出件及其增量")
        require(HEX.fullmatch(args.sha256), "请提供目标导出件的独立 SHA-256 摘要")
        target = bytes.fromhex(args.sha256)
        if args.action == "delta":
            require(paths[1].suffix.lower() == suffix and output.suffix == ".diff", "导出件或增量类型不符")
            require(HEX.fullmatch(args.base_sha256) and file_hash(base).hex() == args.base_sha256
                    and file_hash(paths[1]) == target and base.stat().st_size and paths[1].stat().st_size,
                    "原始导出件摘要不符或文件为空")
            difference(*paths, work, bytes.fromhex(args.base_sha256), target)
        else:
            require(output.suffix.lower() == suffix and all(p.suffix == ".diff" for p in paths[1:]),
                    "导出件或增量类型不符")
            shutil.copyfile(base, work)
            for patch in paths[1:]:
                apply_delta(work, patch, suffix)
            require(work.stat().st_size and file_hash(work) == target, "目标导出件摘要不符或文件为空")
    print("已生成只读导出件或增量，仍须由原生工具独立恢复和核验")


class SingleValue(argparse.Action):
    """同一选项重复时，避免最后一组值静默取代先前的恢复依据。"""

    def __call__(self, parser, namespace, values, option_string=None):
        if getattr(namespace, self.dest, None) is not None:
            parser.error(f"{option_string} 只能指定一次")
        setattr(namespace, self.dest, True if self.nargs == 0 else values)


class Parser(argparse.ArgumentParser):
    def error(self, message):
        # argparse 的默认错误会回显多余参数，可能包含恢复件路径。
        super().error("请核对恢复预检参数，参见 --help")


def main(argv=None):
    parser = Parser(description=__doc__, allow_abbrev=False)
    commands = parser.add_subparsers(dest="action", required=True)
    for name, help_text in (
        ("manifest", "生成业务库逐表内容清单"),
        ("verify", "按清单只读核对业务副本"),
        ("pair-manifest", "生成独立双库配对清单"),
        ("pair-verify", "检查独立双库与原配对清单"),
        ("preflight", "按两份清单预检双库，可核对当前授权和组织范围"),
        ("full", "复制已核验的只读原生导出件"),
        ("delta", "对两份只读导出件生成增量"),
        ("restore", "从导出件和有序增量重建独立导出件"),
    ):
        command = commands.add_parser(name, help=help_text, allow_abbrev=False)
        command.set_defaults(manifest=None, business_manifest=None, compare_current=None, current_business=None)
        if name in PAIR_COMMANDS:
            command.add_argument("--commit", action=SingleValue, required=True, help="快照对应的完整程序提交号")
            command.add_argument("--backup-time", action=SingleValue, required=True, help="独立记录的带时区备份时点")
        if name in ("verify", "pair-verify"):
            command.add_argument("-m", "--manifest", action=SingleValue, required=True, type=Path, help="原清单")
        if name == "verify":
            command.add_argument("--also-restore", action=SingleValue, nargs=0, help="另核 POWER_RESTORE_* 副本")
        elif name == "preflight":
            command.add_argument("--business-manifest", action=SingleValue, required=True, type=Path, help="业务清单")
            command.add_argument("--pair-manifest", action=SingleValue, dest="manifest", required=True,
                                 type=Path, help="双库配对清单")
            command.add_argument("--compare-current", action=SingleValue, type=Path, metavar="当前配对清单",
                                 help="对照 POWER_CURRENT_ACCOUNT_* 账号授权")
            command.add_argument("--current-business", action=SingleValue, nargs=0,
                                 help="同时对照 POWER_CURRENT_DB_* 组织范围")
            command.add_argument("--current-point", action=SingleValue, nargs=2, metavar=("当前提交号", "当前备份时点"))
            command.add_argument("--expect-current-pair-sha256", action=SingleValue, metavar="当前配对清单文件摘要")
        if name in ("full", "restore", "delta"):
            command.add_argument("files", nargs={"full": 1, "restore": "+", "delta": 2}[name],
                                 type=Path, metavar="导出件或增量")
            command.add_argument("--sha256", action=SingleValue, required=True, help="目标原生导出件 SHA-256")
            if name == "delta":
                command.add_argument("--base-sha256", action=SingleValue, required=True, help="基线原生导出件 SHA-256")
        if name not in ("verify", "pair-verify", "preflight"):
            command.add_argument("-o", "--output", action=SingleValue, required=True, type=Path, help="未占用的输出路径")
    args = parser.parse_args(argv)
    if args.action == "preflight" and not args.compare_current:
        if args.current_business or args.current_point or args.expect_current_pair_sha256 is not None:
            parser.error("当前对照依据须与 --compare-current 同用")
    start = time.perf_counter()
    try:
        if args.action in PAIR_COMMANDS:
            pair(args)
        elif args.action in ("manifest", "verify"):
            logical(args)
        else:
            artifacts(args)
    except Mismatch as exc:
        print(f"未完成。{exc}。", file=sys.stderr)
        return 1
    except (OSError, Error, Problem, ValueError, KeyError, TypeError, RuntimeError, OverflowError):
        print("未完成。请核对独立副本、连接配置、配套版本及文件读写条件。", file=sys.stderr)
        return 1
    print(f"用时 {time.perf_counter() - start:.3f} 秒")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
