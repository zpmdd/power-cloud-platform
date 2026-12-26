"""只读比对同一时点、同一版本的两份独立业务库，包含原图和批次回执。"""
import argparse
import json
import sqlite3
import sys
from collections import Counter, defaultdict
from contextlib import closing
from datetime import datetime
from itertools import groupby, zip_longest
from pathlib import Path

from domain import STATIONS, Problem, imported_forms, valid_task_history, valid_task_items
from restore_support import Mismatch, independent, require, snapshot
from server import initialize_business
from production_dispatch import read_receipt
from changes import (DEFECT_ACTIONS, PROJECT_DISPATCH_ACTION, REGISTER_ATTACHMENT_ACTION,
                     SURVEY_DEFECT_ACTION, drill_operations)
from modules import ACTOR_MODULES, evidence, production, sites, training
from modules.assets import register_attachments
from modules.defects import losses as defect_losses, photos as defect_photos
from modules.production import photos


def schema(db):
    # 忽略查询优化器统计信息及物理页号。保留自增位置、索引、触发器和建表定义。
    return [tuple(row) for row in db.execute("""
        SELECT type, name, tbl_name, sql FROM sqlite_master
        WHERE name NOT GLOB 'sqlite_stat[0-9]*' ORDER BY type, name
    """)]


def keyed_rows(db, name, keys):
    # 表名及列序号均取自当前程序生成的内存基准。使用主键顺序，不依赖文件中的物理行序。
    order = ", ".join(str(index + 1) for index in keys)
    previous = None
    for row in db.execute(f'SELECT * FROM "{name}" ORDER BY {order}'):
        key = tuple(row[index] for index in keys)
        require(None not in key and key != previous, f"{name} 存在空键或重复键")
        previous = key
        yield tuple(row)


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
        SELECT a.stationId,a.subjectId,a.version,a.role,a.action,a.actorId IS NOT NULL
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


def check_records(db, mode):
    """整库比对与离线清单共用同一套业务核对。"""
    check_register_attachments(db)
    check_project_records(db)
    _check_certificates(db)
    check_drills(db, bool(mode))


def compare(reference, restored):
    left, right = independent(reference, restored)
    with snapshot(left) as (before, source_mode, _), snapshot(right) as (after, target_mode, _), \
            closing(sqlite3.connect(":memory:")) as template:
        require(source_mode == target_mode, "两份业务库的身份模式不一致")
        template.row_factory = sqlite3.Row
        initialize_business(template)
        expected = schema(template)
        for label, db in (("基准", before), ("恢复件", after)):
            require(schema(db) == expected, f"{label}结构与当前程序不一致，请核对配套版本")
            require(not db.execute("PRAGMA foreign_key_check").fetchone(), f"{label}外键检查未通过")
        require(before.execute("PRAGMA user_version").fetchone()[0] ==
                after.execute("PRAGMA user_version").fetchone()[0], "业务库版本标记不同")
        tables = rows = 0
        for kind, name, _, _ in expected:
            if kind != "table":
                continue
            columns = template.execute(f'PRAGMA table_info("{name}")')
            keys = [col["cid"] for col in sorted(columns, key=lambda c: c["pk"]) if col["pk"]]
            if name == "sqlite_sequence":
                keys = [0]  # 自增表名
            require(keys, f"{name} 缺少可核对的主键")
            for a, b in zip_longest(keyed_rows(before, name, keys), keyed_rows(after, name, keys)):
                require(a is not None and b is not None, f"{name} 记录数量不同")
                require(a == b and all(type(x) is type(y) for x, y in zip(a, b)), f"{name} 记录内容不同")
                rows += 1
            tables += 1
        # 已逐字段核对两份副本相同，恢复件只需额外校验一次。
        check_records(after, target_mode)
        return tables, rows


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("reference", type=Path, help="同一时点的基准备份")
    parser.add_argument("restored", type=Path, help="停止写入的独立恢复件")
    args = parser.parse_args(argv)
    try:
        tables, rows = compare(args.reference, args.restored)
    except Mismatch as exc:
        print(f"核对未通过。{exc}。", file=sys.stderr)
        return 1
    except (OSError, sqlite3.Error, ValueError, TypeError, RuntimeError):
        print("无法核对，请检查文件是否为可读的完整业务库副本。", file=sys.stderr)
        return 1
    print(f"两份业务库结构和内容一致。共 {tables} 张表、{rows} 行，含自增序号。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
