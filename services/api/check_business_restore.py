"""只读比对同一时点、同一版本的两份独立业务库，包含原图和批次回执。"""
import argparse
import json
import re
import sys
from collections import Counter, defaultdict
from contextlib import closing
from datetime import datetime
from functools import lru_cache
from itertools import groupby, zip_longest

from domain import STATIONS, Problem, imported_forms, valid_task_history, valid_task_items
from restore_support import Mismatch, configured_pair, independent, require, snapshot
from database import Connection, Cursor, _value, dialect
from server import initialize_business
from check_training_restore import inspect_records
from production_dispatch import read_receipt
from changes import (DEFECT_ACTIONS, PROJECT_DISPATCH_ACTION, REGISTER_ATTACHMENT_ACTION,
                     SURVEY_DEFECT_ACTION, drill_operations)
from modules import ACTOR_MODULES, evidence, production, sites, training
from modules.assets import register_attachments
from modules.defects import losses as defect_losses, photos as defect_photos
from modules.production import photos


class _Definitions:
    """只收集当前版本的建表定义，不持有或打开数据库连接。"""
    executescript = Connection.executescript
    in_transaction = True

    def __init__(self):
        self.ddl = []

    def tables(self):
        return set()

    def execute(self, sql, params=()):
        if sql.strip().startswith("CREATE "):
            self.ddl.append(" ".join(sql.split()))
        # 跳过全部样例读写。初始化中逐条登记的种子按一条计，查询和复制没有来源行。
        cursor = Cursor(self)
        cursor.description = ()
        cursor.rowcount = int("VALUES" in sql or sql.strip().startswith("UPDATE"))
        return cursor

    def executemany(self, sql, rows):
        return Cursor(self)


def _fields(text):
    return tuple(item.strip() for item in text.split(","))


@lru_cache(maxsize=2)
def _expected(mysql):
    definitions = _Definitions()
    initialize_business(definitions)
    columns, primary, foreign, indexes, unique = {}, {}, set(), {}, set()
    specs, checks = {}, Counter()
    for sql in definitions.ddl:
        match = re.match(r"CREATE (?:UNIQUE )?INDEX IF NOT EXISTS (\w+) ON (\w+)", sql)
        if match:
            # 函数索引在两种引擎中没有相同的物理列名。
            expr = sql[match.end():].split(" WHERE ")[0].strip()[1:-1]
            plain = None if "(" in expr or " UNIQUE " in sql and " WHERE " in sql else _fields(expr.replace(" DESC", ""))
            indexes[match[2], match[1]] = " UNIQUE " in sql, plain
        if not sql.startswith("CREATE TABLE"):
            continue
        ddl = dialect.create_table(sql, mysql).replace('"', "").replace("`", "")
        ddl = ddl.replace("IDENTITY(1,1)", "IDENTITY")
        name = re.match(r"CREATE TABLE (\w+)", ddl)[1]
        fields = re.findall(r"[(,]\s*(\w+)\s+(BIGINT|DOUBLE|VARCHAR\(\d+(?: CHAR)?\)|LONGTEXT|LONGBLOB|CLOB|BLOB)([^,]*)", ddl)
        columns[name] = tuple(field for field, _, _ in fields)
        checks[name] = len(re.findall(r"\bCHECK\s*\(", ddl))
        pk = re.search(r"PRIMARY KEY\s*\(([^)]+)\)", ddl)
        if pk:
            primary[name] = _fields(pk[1])
        else:
            primary[name] = (re.search(r"[(,]\s*(\w+)\s+[^,]+? PRIMARY KEY\b", ddl)[1],)
        for field, kind, flags in fields:
            identity = "AUTO_INCREMENT" in flags or "IDENTITY" in flags
            required = field in primary[name] or "NOT NULL" in flags or identity
            specs[name, field] = (kind, required, identity)
        for left, parent, right in re.findall(r"FOREIGN KEY\s*\(([^)]+)\) REFERENCES (\w+)\s*\(([^)]+)\)", ddl):
            foreign.add((name, _fields(left), parent, _fields(right)))
        unique.update((name, _fields(k)) for k in re.findall(r"\bUNIQUE\s*\(([^)]+)\)", ddl))
        for col in re.findall(r"[(,]\s*(\w+)\s+[^,]+? UNIQUE\b", ddl):
            unique.add((name, (col,)))
    if not mysql:
        for table in dialect.OPTIONAL_KEYS:
            indexes[table, "pc_" + table] = True, None
    return columns, primary, foreign, indexes, unique, specs, checks


def _catalog(db):
    # 只查询当前连接的模式，不把系统生成的约束名当作业务标识。
    if db.mysql:
        disabled = db._query("""SELECT 1 FROM information_schema.TABLE_CONSTRAINTS
            WHERE TABLE_SCHEMA=DATABASE() AND ENFORCED='NO'""").fetchone()
        columns = db._query("""SELECT TABLE_NAME,COLUMN_NAME,COLUMN_TYPE,IS_NULLABLE,COLUMN_DEFAULT,EXTRA
            FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() ORDER BY TABLE_NAME,ORDINAL_POSITION""")
        keys = db._query("""SELECT TABLE_NAME,CONSTRAINT_NAME,COLUMN_NAME,REFERENCED_TABLE_NAME,
                REFERENCED_COLUMN_NAME FROM information_schema.KEY_COLUMN_USAGE
            WHERE TABLE_SCHEMA=DATABASE() AND (CONSTRAINT_NAME='PRIMARY' OR REFERENCED_TABLE_SCHEMA=DATABASE())
            ORDER BY TABLE_NAME,CONSTRAINT_NAME,ORDINAL_POSITION""")
        indexes = db._query("""SELECT TABLE_NAME,INDEX_NAME,NON_UNIQUE,COLUMN_NAME
            FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND INDEX_NAME<>'PRIMARY'
            ORDER BY TABLE_NAME,INDEX_NAME,SEQ_IN_INDEX""")
        triggers = db._query("""SELECT TRIGGER_NAME,EVENT_OBJECT_TABLE,ACTION_TIMING,EVENT_MANIPULATION,ACTION_STATEMENT
            FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=DATABASE() ORDER BY TRIGGER_NAME""")
    else:
        owner = (db.config.name,)
        disabled = db._query("""SELECT 1 FROM ALL_CONSTRAINTS
            WHERE OWNER=? AND CONSTRAINT_TYPE IN ('P','U','R','C') AND STATUS<>'ENABLED'""", owner).fetchone()
        columns = db._query("""SELECT TABLE_NAME,COLUMN_NAME,DATA_TYPE,CHAR_LENGTH,CHAR_USED,DATA_SCALE,NULLABLE
            FROM ALL_TAB_COLUMNS WHERE OWNER=? AND TABLE_NAME IN
                (SELECT TABLE_NAME FROM ALL_TABLES WHERE OWNER=?) ORDER BY TABLE_NAME,COLUMN_ID""", owner * 2)
        keys = db._query("""SELECT a.TABLE_NAME,a.CONSTRAINT_NAME,b.COLUMN_NAME,c.TABLE_NAME,c.COLUMN_NAME
            FROM ALL_CONSTRAINTS a JOIN ALL_CONS_COLUMNS b ON a.OWNER=b.OWNER AND a.CONSTRAINT_NAME=b.CONSTRAINT_NAME
            LEFT JOIN ALL_CONS_COLUMNS c ON c.OWNER=a.R_OWNER AND c.CONSTRAINT_NAME=a.R_CONSTRAINT_NAME
                AND c.POSITION=b.POSITION
            WHERE a.OWNER=? AND a.CONSTRAINT_TYPE IN ('P','R') AND (a.R_OWNER IS NULL OR a.R_OWNER=a.OWNER)
            ORDER BY a.TABLE_NAME,a.CONSTRAINT_NAME,b.POSITION""", owner)
        indexes = db._query("""SELECT i.TABLE_NAME,i.INDEX_NAME,i.UNIQUENESS,c.COLUMN_NAME
            FROM ALL_INDEXES i LEFT JOIN ALL_IND_COLUMNS c ON c.INDEX_OWNER=i.OWNER AND c.INDEX_NAME=i.INDEX_NAME
            WHERE i.OWNER=? ORDER BY i.TABLE_NAME,i.INDEX_NAME,c.COLUMN_POSITION""", owner)
        triggers = db._query("""SELECT TRIGGER_NAME,TABLE_NAME,TRIGGERING_TYPE,TRIGGERING_EVENT,TRIGGER_BODY,STATUS
            FROM ALL_TRIGGERS WHERE OWNER=? ORDER BY TRIGGER_NAME""", owner)
    require(not disabled, "数据库存在未启用的约束，无法核实恢复结果")
    return tuple(columns), tuple(keys), tuple(indexes), tuple(triggers)


def _check_foreign(db, foreign):
    for child, local, parent, remote in sorted(foreign):
        present = " AND ".join(f"c.{k} IS NOT NULL" for k in local)
        link = " AND ".join(f"p.{b}=c.{a}" for a, b in zip(local, remote))
        require(not db.execute(f"SELECT 1 FROM {child} c WHERE {present} AND NOT EXISTS "
                               f"(SELECT 1 FROM {parent} p WHERE {link}) LIMIT 1").fetchone(),
                f"{child} 外键检查未通过")


def schema(db):
    columns, primary, foreign, indexes, unique, specs, checks = _expected(db.mysql)
    message = "业务库结构与当前程序不一致，请核对配套版本"
    require(db.tables() - {"pc_storage"} == columns.keys(), message)
    fields, keys, indices, triggers = _catalog(db)
    actual = defaultdict(list)
    for table, field, kind, *metadata in fields:
        if table != "pc_storage":
            actual[table].append(field)
            if db.mysql:
                require(specs.get((table, field)) == (kind.upper(), metadata[0] == "NO",
                                                       metadata[2] == "auto_increment"), message)
            else:
                if kind == "DOUBLE PRECISION":
                    kind = "DOUBLE"
                if kind == "VARCHAR" and metadata[1] == "C":
                    kind = f"VARCHAR({metadata[0]} CHAR)"
                expected = specs.get((table, field))
                require(expected and expected[:2] == (kind, metadata[-1] == "N"), message)
    require({t: tuple(v) for t, v in actual.items()} == columns, message)
    pk, fk = {}, set()
    for (table, _, parent), group in groupby(keys, lambda k: (k[0], k[1], k[3])):
        parts = list(group)
        local = tuple(row[2] for row in parts)
        if parent:
            fk.add((table, local, parent, tuple(row[4] for row in parts)))
        elif table != "pc_storage":
            pk[table] = local
    require(pk == primary and fk == foreign, message)
    present, constraints = set(), set()
    foreign_keys = {(name, key) for name, key, _, _ in foreign}
    for (table, index, kind), group in groupby(indices, lambda r: r[:3]):
        key = tuple(row[3] for row in group)
        if (table, index) in indexes:
            is_unique, columns_in_index = indexes[table, index]
            require((not kind if db.mysql else kind == "UNIQUE") == is_unique and
                    (not columns_in_index or key == columns_in_index), message)
            present.add((table, index))
        elif db.mysql:
            if not kind:
                require((table, key) in unique and (table, key) not in constraints, message)
                constraints.add((table, key))
            else:
                require((table, key) in foreign_keys and re.fullmatch(key[0] + r"(?:_\d+)?", index), message)
        else:
            require(re.fullmatch(r"(?:INDEX|SYS_)\w+", index), message)
            if (table, key) in unique and kind == "UNIQUE":
                constraints.add((table, key))
    require(present == indexes.keys() and constraints == unique, message)
    require(len(triggers) == 1 and triggers[0][:2] == ("organization_department_version", "organization_state"),
            message)
    _check_foreign(db, foreign)
    if db.mysql:
        body = dialect.department_trigger(True).split("FOR EACH ROW")[1]
        require(triggers[0][2:4] == ("BEFORE", "UPDATE") and triggers[0][4].split() == body.split(), message)
        require(Counter(row[0] for row in db._query("""SELECT TABLE_NAME FROM information_schema.TABLE_CONSTRAINTS
                WHERE TABLE_SCHEMA=DATABASE() AND CONSTRAINT_TYPE='CHECK'""")) == +checks, message)
        # 重放建表语句后字符集可能显式标出。重启时重复种子会消耗内部排序号，
        # 逐行比较 pc_order，仍对照业务活动的下一个公开编号。
        definitions = []
        for table in sorted(columns):
            ddl = db._query(f"SHOW CREATE TABLE `{table}`").fetchone()[1]
            ddl = ddl.replace(" CHARACTER SET utf8mb4 COLLATE ", " COLLATE ")
            if table in dialect.ORDERED:
                ddl = re.sub(r" AUTO_INCREMENT=\d+", "", ddl)
            definitions.append(ddl)
        return tuple(definitions), triggers
    # 达梦重建函数索引后，依赖列返回次序可能改变。以实际表达式及键位为准。
    owner = (db.config.name,)
    expressions = tuple((t, i, pos, "".join(expr.split())) for t, i, pos, expr in db._query("""
        SELECT TABLE_NAME,INDEX_NAME,COLUMN_POSITION,COLUMN_EXPRESSION FROM ALL_IND_EXPRESSIONS
        WHERE INDEX_OWNER=? ORDER BY TABLE_NAME,INDEX_NAME,COLUMN_POSITION""", owner))
    functions = {key for key, (_, plain) in indexes.items() if not plain}
    require({row[:2] for row in expressions} == functions, message)
    plain = tuple(row for row in indices if row[:2] in indexes and row[:2] not in functions)
    require(triggers[0][2:4] == ("BEFORE ROW", "UPDATE") and triggers[0][5] == "Y"
            and triggers[0][4].split("FOR EACH ROW")[-1].split() ==
            dialect.department_trigger(False).split("FOR EACH ROW")[-1].split(), message)
    conditions = sorted((table, text) for table, text in db._query("""
        SELECT TABLE_NAME,SEARCH_CONDITION FROM ALL_CONSTRAINTS
        WHERE OWNER=? AND CONSTRAINT_TYPE='C' AND STATUS='ENABLED'""", owner))
    require(Counter(t for t, _ in conditions) == +checks, message)
    sequence = db._query("""SELECT IDENT_CURRENT('"activity_records"'), IDENT_INCR('"activity_records"'),
                                  IDENT_SEED('"activity_records"') FROM DUAL""").fetchone()
    require(sequence and sequence[0] is not None and sequence[1:] == (1, 1), message)
    return fields, plain, expressions, conditions, sequence, triggers



def keyed_rows(db, name, keys):
    # 读出物理列，包括用于列表排序的 pc_order。LOB 在原生游标有效期内逐行取值。
    require(name in _expected(db.mysql)[0] and keys and all(type(k) is int and k >= 0 for k in keys),
            "缺少可核对的表或主键")
    order = ",".join(str(i + 1) for i in keys)
    quote = "`" if db.mysql else '"'
    previous = None
    try:
        if db.mysql:
            from pymysql.cursors import SSCursor
            cursor = db.raw.cursor(SSCursor)
        else:
            cursor = db.raw.cursor()
        with closing(cursor):
            cursor.execute(f"SELECT * FROM {quote}{name}{quote} ORDER BY {order}")
            while (values := cursor.fetchone()) is not None:
                row = tuple(_value(v) for v in values)
                key = tuple(row[index] for index in keys)
                require(None not in key and key != previous, f"{name} 存在空键或重复键")
                previous = key
                yield row
    except Mismatch:
        raise
    except Exception:
        raise Mismatch(f"{name} 记录读取失败") from None


def check_register_attachments(db):
    # 每次成功追加只写一条操作。即使两份副本都少最后一件，也能从记录发现遗漏。
    operations = db.execute("""
        SELECT stationId, subjectId, version, role FROM activity_records
        WHERE resource='asset' AND action=? ORDER BY stationId, subjectId, id
    """, (REGISTER_ATTACHMENT_ACTION,))
    try:
        for ref, event in zip_longest(register_attachments.verified_references(db), operations):
            require(event is not None and ref == tuple(event), "设备台账资料与追加记录不一致")
    except Problem:
        raise Mismatch("设备台账资料无法按登记版本、附件序号和文件号核验") from None


def _check_inspections(db, registered):
    # 直接遍历所有行。按条件反查会漏掉站号为 NULL 的旧表记录。
    previous, forms = None, {}
    for sid, key, raw in db.execute("SELECT station,id,data FROM tasks ORDER BY station,id"):
        require(sid in registered and isinstance(key, str) and key.strip(), "巡检工单站点或编号无效")
        if previous != sid:
            previous, forms = sid, imported_forms(db, sid)
        task = json.loads(raw)
        require(isinstance(task, dict) and task.get("stationId") == sid and task.get("id") == key
                and valid_task_history(task), "巡检工单流转记录与当前版本或状态不符")
        require(valid_task_items(task, forms.get(key)), "巡检项目与派单快照或历次答案不符")
        try:
            evidence.require_available(db, sid, key, task)
        except Problem:
            raise Mismatch("巡检照片原件与历次提交记录不符") from None
    require(not db.execute("""
        SELECT 1 FROM evidence_photos p WHERE NOT EXISTS (
            SELECT 1 FROM tasks t WHERE t.station=p.station AND t.id=p.task
        ) LIMIT 1
    """).fetchone(), "巡检照片缺少对应站点的工单")
    require(not db.execute("""
        SELECT 1 FROM task_item_snapshots s WHERE NOT EXISTS (
            SELECT 1 FROM tasks t WHERE t.id=s.task AND t.station=s.station
        ) LIMIT 1
    """).fetchone(), "巡检项目缺少对应站点的工单")


def check_project_records(db):
    """两份库相同也不代表关联完备。另核月检、原件、派单快照与操作记录。"""
    try:
        registrations = {(sites.project_code(db, sid), month, sid, key)
                         for sid, month, key in db.execute("SELECT stationId,month,id FROM checklists_reports")}
        require(registrations == {tuple(row) for row in db.execute(
            "SELECT projectId,month,stationId,reportId FROM checklists_project_months")}, "月检项目部登记不完整")
        # 停用的演练站仍保有历史，不能只核对当下可选的站点。
        registered = {s["id"] for s in STATIONS}
        registered.update(sid for (sid,) in db.execute("SELECT station FROM trial_stations")
                          if isinstance(sid, str) and sid.strip())
        _check_inspections(db, registered)
        try:
            defect_photos.check_restore(db)
        except Problem:
            raise Mismatch("消缺附图与处理记录不符") from None
        try:
            defect_losses.check_restore(db)
        except Problem:
            raise Mismatch("消缺补报损失电量与处理记录不符") from None
        for row in db.execute("SELECT * FROM production_tasks"):
            task = dict(row)
            require(task["stationId"] in registered, "生产工单站点无效")
            for key in ("history", "items", "itemResults"):
                task[key] = json.loads(task[key])
            require(production.valid_task_history(task), "生产工单流转记录与当前版本、状态或调期日期不符")
            require(production.valid_task_items(task), "生产工单执行项、当前结果或历次填报不符")
            photos.require_available(db, task)
        _check_batches(db)
    except Problem:
        raise Mismatch("生产附图或项目归属与原记录不符") from None
    except (ValueError, TypeError, KeyError, IndexError, AttributeError, RecursionError):
        raise Mismatch("项目派发回执、巡检或生产记录无法解析") from None


def _check_batches(db):
    message = "项目派发回执与工单或操作记录不一致"
    actions = sorted((sid, key, actor or "demo") for sid, key, actor in db.execute(
        "SELECT stationId,subjectId,actorId FROM activity_records "
        "WHERE resource='production' AND action=? AND role='operator' AND version=1",
        (PROJECT_DISPATCH_ACTION,)))
    linked = []
    for actor, request_id, signature, raw in db.execute(
            "SELECT actor,requestId,signature,receipt FROM production_project_batches"):
        try:
            receipt = read_receipt(db, request_id, signature, raw)
        except Problem:
            raise Mismatch(message) from None
        linked.extend((task["stationId"], task["id"], actor) for task in receipt["tasks"])
    require(sorted(linked) == actions, message)


def check_drills(db, account_mode):
    for resource, module in ACTOR_MODULES.items():
        try:
            module.check_restore(db)
        except Problem:
            raise Mismatch(f"{resource} 演练记录或历史关联不一致") from None
    # 两份副本可能同时丢失一条操作、一次回执甚至整张单。双向核对，重放只应有一次操作。
    recorded = db.execute("""
        SELECT resource,stationId,subjectId,version,role,actorId,action
        FROM activity_records WHERE resource IN ('permitDrills','aerial','exchange','imagery')
            OR (resource='defect' AND action=?)
    """, (SURVEY_DEFECT_ACTION,))
    expected = Counter(drill_operations(db))
    require(all((actor is not None) == account_mode for _, _, _, _, _, actor, _ in expected),
            "演练身份与业务库模式不一致")
    require(expected == Counter(map(tuple, recorded)), "演练历史与站内操作记录不一致")

    # 建单已在上面核对。其余操作逐笔和后续历史比对，不能漏掉多出的首版或无版本操作。
    steps = db.execute("""
        SELECT h.stationId,h.defectId,h.version,h.role,h.action FROM defects_history h
        JOIN imagery_cases c ON h.stationId=c.stationId AND h.defectId=c.defectId
        WHERE h.version>1""")
    expected_followups = Counter((sid, did, v, role, DEFECT_ACTIONS[action], account_mode)
                                 for sid, did, v, role, action in steps)
    followups = db.execute("""
        SELECT a.stationId,a.subjectId,a.version,a.role,a.action,CASE WHEN a.actorId IS NULL THEN 0 ELSE 1 END
        FROM activity_records a JOIN imagery_cases c ON a.stationId=c.stationId AND a.subjectId=c.defectId
        WHERE a.resource='defect' AND a.action<>?""", (SURVEY_DEFECT_ACTION,))
    require(expected_followups == Counter(map(tuple, followups)), "航巡消缺历史与站内操作记录不一致")


def _check_certificates(db):
    message = "持证台账与证件历史不一致"

    def unique_fields(pairs):
        fields = dict(pairs)
        require(len(fields) == len(pairs), message)
        return fields

    # 证件历史早于站内操作记录。每张证只核已有操作覆盖的末段，不补造早期操作。
    labels = {"create": "新增证件", "update": "修订证件", "void": "作废证件"}
    operations = defaultdict(list)
    for sid, ident, version, role, label in db.execute("""
        SELECT stationId,subjectId,version,role,action FROM activity_records
        WHERE resource='certificate' ORDER BY id
    """):
        operations[sid, ident].append((version, role, label))

    rows = db.execute("""
        SELECT c.*, h.version AS historyVersion, h.at, h.fields, h.action, h.role, h.reason
        FROM training_certificate_history h LEFT JOIN training_certificates c
        ON c.stationId=h.stationId AND c.id=h.certificateId
        ORDER BY h.stationId DESC, h.certificateId DESC, h.version DESC
    """)
    for key, history in groupby(rows, lambda row: (row["stationId"], row["id"])):
        require(key[1] is not None, message)
        steps = operations.pop(key, [])
        newer = None
        for row in history:
            version, action, reason = row["historyVersion"], row["action"], row["reason"]
            require(type(version) is int and version > 0 and isinstance(row["fields"], str), message)
            try:
                fields = json.loads(row["fields"], object_pairs_hook=unique_fields)
                at = datetime.fromisoformat(row["at"])
                if action == "void":
                    require(training._text(reason, 240, multiline=True) == reason, message)
                else:
                    require(reason == "", message)
            except (Problem, ValueError, TypeError, RecursionError):
                raise Mismatch(message) from None
            require(at.tzinfo is not None and isinstance(fields, dict) and fields.keys() == set(training.CERTIFICATE)
                    and all(isinstance(v, str) and v.strip() for v in fields.values()), message)
            require((action == "baseline" and row["role"] is None)
                    or (action in labels and row["role"] == "operator"), message)
            if steps:
                require(steps.pop() == (version, row["role"], labels.get(action)), message)
            if newer is None:
                require(action != "baseline" and row["version"] == version and row["updatedAt"] == row["at"]
                        and all(row[k] == fields[k] for k in training.CERTIFICATE), message)
            else:
                # 作废只能是末次操作，只变版本和时间。相邻操作可在同一秒内完成。
                require(action != "void" and newer in ("update", "void")
                        and version + 1 == next_version and at <= next_at, message)
                if newer == "void":
                    require(fields == next_fields, message)
            newer, next_version, next_at, next_fields = action, version, at, fields
        require(not steps and (action == "baseline" or (action == "create" and version == 1)), message)
    require(not operations, message)


def _business_checks(db, mode, names):
    check_register_attachments(db)
    check_project_records(db)
    _check_certificates(db)
    check_drills(db, mode)
    inspect_records(db, mode, names)


def check_records(db, mode):
    """离线清单可单独核验一份库，无须初始化或修改它。"""
    require(db.purpose in ("demo", "business") and mode is (db.purpose == "business"), "业务库的身份模式不一致")
    schema(db)
    names = _expected(db.mysql)[0].keys()
    _business_checks(db, mode, names)
    return len(names), sum(db.execute(f"SELECT COUNT(*) FROM {name}").fetchone()[0] for name in names)


def compare(reference, restored):
    left, right = independent(reference, restored)
    with snapshot(left) as (before, source_mode, names), snapshot(right) as (after, target_mode, _):
        require(source_mode == target_mode, "两份业务库的身份模式不一致")
        require(schema(before) == schema(after), "两份业务库的结构、约束或自增位置不同")
        columns, primary, *_ = _expected(before.mysql)
        rows = 0
        for name in sorted(names):
            keys = [columns[name].index(col) for col in primary[name]]
            for a, b in zip_longest(keyed_rows(before, name, keys), keyed_rows(after, name, keys)):
                require(a is not None and b is not None, f"{name} 记录数量不同")
                require(a == b and all(type(x) is type(y) for x, y in zip(a, b)), f"{name} 记录内容不同")
                rows += 1
        _business_checks(after, target_mode, names)
        return len(names), rows


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    if parser.parse_known_args(argv)[1]:
        parser.error("请通过环境配置两份独立数据库，勿传入连接参数")
    try:
        tables, rows = compare(*configured_pair())
    except Mismatch as exc:
        print(f"核对未通过。{exc}。", file=sys.stderr)
        return 1
    except (OSError, Problem, ValueError, TypeError, RuntimeError):
        print("无法核对，请检查两份独立数据库的配置、读权限与结构。", file=sys.stderr)
        return 1
    print(f"两份业务库结构和内容一致。共 {tables} 张表、{rows} 行。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
