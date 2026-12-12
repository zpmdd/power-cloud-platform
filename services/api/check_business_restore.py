"""只读比对同一时点、同一版本的两份独立业务库，包含原图和批次回执。"""
import argparse
import json
import sqlite3
import sys
from contextlib import closing
from itertools import zip_longest
from pathlib import Path

from domain import Problem, imported_forms, report_snapshot, valid_task_history, valid_task_items
from restore_support import Mismatch, independent, require, snapshot
from server import initialize_business
from changes import PROJECT_DISPATCH_ACTION, REGISTER_ATTACHMENT_ACTION
from modules import production, sites
from modules.assets import register_attachments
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


def _check_inspections(db):
    # 逐站只加载一次冻结的检查项摘要，不能拿今天的模板覆盖下达时的原件。
    for (sid,) in db.execute("SELECT DISTINCT station FROM tasks"):
        forms = imported_forms(db, sid)
        for key, raw in db.execute("SELECT id,data FROM tasks WHERE station=?", (sid,)):
            task = json.loads(raw)
            require(isinstance(task, dict) and task.get("stationId") == sid and task.get("id") == key
                    and valid_task_history(task), "巡检工单流转记录与当前版本或状态不符")
            require(valid_task_items(task, forms.get(key)), "巡检项目与派单快照或历次答案不符")


def check_project_records(db):
    """两份库相同也不代表关联完备。另核月检、原件、派单快照与操作记录。"""
    try:
        registrations = {(sites.project_code(db, sid), month, sid, key)
                         for sid, month, key in db.execute("SELECT stationId,month,id FROM checklists_reports")}
        require(registrations == {tuple(row) for row in db.execute(
            "SELECT projectId,month,stationId,reportId FROM checklists_project_months")}, "月检项目部登记不完整")
        _check_inspections(db)
        for row in db.execute("SELECT stationId,id,history,version,status,startDate,endDate FROM production_tasks"):
            task = dict(row)
            task["history"] = json.loads(task["history"])
            require(production.valid_task_history(task), "生产工单流转记录与当前版本、状态或调期日期不符")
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
        receipt = json.loads(raw)
        tasks, project = receipt["tasks"], receipt["projectId"]
        require(receipt["requestId"] == request_id and receipt["preview"] is False
                and isinstance(tasks, list) and 1 <= len(tasks) <= 20, message)
        drafts, items = [], []
        for index, task in enumerate(tasks, 1):
            sid, key = task["stationId"], task["id"]
            saved = db.execute("SELECT * FROM production_tasks WHERE stationId=? AND id=?", (sid, key)).fetchone()
            require(saved and sites.project_code(db, sid) == project and task["version"] == 1
                    and task["status"] == "assigned" and task["result"] == "" and task["itemResults"] == {}
                    and all(task[k] == saved[k] for k in ("planId", "planName", "title", "category", "cycle"))
                    and task["items"] == json.loads(saved["items"]), message)
            history = json.loads(saved["history"])
            # 调期后按第一次调期之前的日期核对原派发回执，不能用最新日期替代。
            dates = next((e["before"] for e in history if e["action"] == "reschedule"), saved)
            require(task["history"] == history[:1] and history[0]["action"] == "assign"
                    and all(task[k] == dates[k] for k in ("startDate", "endDate")), message)
            linked.append((sid, key, actor))
            drafts.append(dict(task, id=f"preview-{index}", version=0, history=[]))
            items.append({k: task[k] for k in ("stationId", "planId", "planVersion", "startDate", "endDate")})
        digest = report_snapshot([project, drafts])
        request = dict(preview=False, projectId=project, items=items, snapshot=digest, requestId=request_id)
        require(receipt["snapshot"] == digest and signature == report_snapshot(request), message)
    require(sorted(linked) == actions, message)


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
        check_register_attachments(after)
        check_project_records(after)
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
