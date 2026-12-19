"""按站点和影像单回放历史，核对两个批次、原图、类别及关联工单。"""
from collections import defaultdict
from datetime import datetime
from hashlib import sha256
import json
import sqlite3

from domain import Problem, check, devices, report_snapshot
from modules import aerial, defects
from modules.evidence import images
from . import rules

DAMAGED = "影像、判读历史或关联工单不一致，请核对备份"
BATCH_SIZE = 128


def initialize(db):
    db.execute("""
        CREATE TABLE IF NOT EXISTS imagery_cases(
            stationId TEXT NOT NULL, id TEXT NOT NULL, taskId TEXT NOT NULL, deviceId TEXT NOT NULL,
            status TEXT NOT NULL, version INTEGER NOT NULL, defectId TEXT, snapshot TEXT NOT NULL,
            PRIMARY KEY(stationId,id), UNIQUE(stationId,taskId,deviceId), UNIQUE(stationId,defectId),
            FOREIGN KEY(stationId,defectId) REFERENCES defects_records(stationId,id))""")
    db.execute("""
        CREATE TABLE IF NOT EXISTS imagery_steps(
            stationId TEXT NOT NULL, caseId TEXT NOT NULL, version INTEGER NOT NULL,
            requestId TEXT NOT NULL, action TEXT NOT NULL, at TEXT NOT NULL,
            role TEXT NOT NULL, actorId TEXT, fields TEXT NOT NULL,
            PRIMARY KEY(stationId,caseId,version), UNIQUE(stationId,requestId),
            FOREIGN KEY(stationId,caseId) REFERENCES imagery_cases(stationId,id))""")
    db.execute("""
        CREATE TABLE IF NOT EXISTS imagery_files(
            stationId TEXT NOT NULL, caseId TEXT NOT NULL, version INTEGER NOT NULL,
            kind TEXT NOT NULL, id TEXT NOT NULL, content BLOB NOT NULL,
            PRIMARY KEY(stationId,caseId,version,kind), UNIQUE(stationId,id),
            FOREIGN KEY(stationId,caseId,version) REFERENCES imagery_steps(stationId,caseId,version))""")


def require(condition):
    check(condition, 409, DAMAGED)


def _original(ref, content):
    require(isinstance(content, bytes) and len(content) == ref["size"] and
            sha256(content).hexdigest() == ref["sha256"])
    images.verify(ref["mime"], content)


def _files(rows, history, full):
    refs = {(step["version"], k): step[k] for step in history if step["action"] in rules.CAPTURES
            for k in rules.CHANNELS}
    require(len({r["sha256"] for r in refs.values()}) == len(refs))
    for version, kind, pid, value in rows:
        ref = refs.pop((version, kind), None)
        require(ref and pid == ref["id"])
        if full:
            _original(ref, value)
        else:
            require(value == ref["size"])
    require(not refs)


def original(db, item, pid):
    for step in item["history"]:
        if step["action"] not in rules.CAPTURES:
            continue
        for kind in rules.CHANNELS:
            ref = step[kind]
            if ref["id"] == pid:
                row = db.execute("SELECT content FROM imagery_files WHERE stationId=? AND caseId=? AND id=?",
                                 (item["stationId"], item["id"], pid)).fetchone()
                require(row)
                try:
                    _original(ref, row[0])
                except Problem:
                    raise Problem(409, DAMAGED) from None
                suffix = "png" if ref["mime"] == "image/png" else "jpg"
                return f"{pid}.{suffix}", ref["mime"], row[0]
    raise Problem(404, "本单没有该影像")


def _defect(item, orders):
    history, did = item["history"], item["defectId"]
    last = history[-1]
    if last["action"] != "approve" or history[-2]["finding"] != "abnormal":
        require(did is None)
        return
    require(rules.valid_id(did))
    draft = rules.defect_fields(item["id"], history[:-1])
    order, source = orders[did]
    require(source == (draft["deviceId"], draft["description"], draft["location"], draft["discoveredAt"]))
    require(order["categoryId"] == draft["categoryId"] and order["categoryName"] == history[-2]["categoryName"])
    # 工单重放已核对第一步为审核员报缺，且时间与 reportedAt 相同。
    first = order["history"][0]
    require(first["at"] == last["at"] and first["role"] == last["role"] and first["note"] == draft["description"])
    return order


def _replay(sid, row, steps, tasks, types, categories):
    key, task, device, status, version, did, digest = row
    require(rules.valid_id(key) and task in tasks and device in types)
    history = []
    state = None
    for v, number, action, at, role, actor, raw in steps:
        require(v == len(history) + 1 and (actor is None or rules.valid_id(actor)))
        require(action in rules.allowed(state, history, role, actor))
        rules.request_number(number)
        require(at.endswith("+08:00") and datetime.fromisoformat(at).isoformat(timespec="seconds") == at
                and (not history or at >= history[-1]["at"]))
        fields = json.loads(raw)
        rules.validate(action, fields)
        if action in rules.CAPTURES:
            require(fields["taskId"] in tasks and fields["deviceId"] == device)
            require(rules.includes_device(tasks[fields["taskId"]], device))
            if action == "capture":
                require(fields["taskId"] == task)
        if "categoryId" in fields:
            categories.add((fields["categoryId"], fields["categoryVersion"], types[device], fields["categoryName"]))
        history.append(dict(fields, version=v, requestId=number, action=action, at=at, role=role, actorId=actor))
        state = rules.STEPS[action][2]
    require(history and len(history) == version and state == status)
    item = dict(stationId=sid, id=key, simulation=True, taskId=task, deviceId=device, version=version,
                status=status, defectId=did, history=history)
    require(report_snapshot(item) == digest)
    return item


def _check_categories(db, sid, expected):
    # 一张单可能有多轮退回与更正。核对每次判读时引用的版本，不要求它仍是当前版本。
    ids = list({row[0] for row in expected})
    for start in range(0, len(ids), BATCH_SIZE):
        batch = ids[start:start + BATCH_SIZE]
        markers = ",".join("?" for _ in batch)
        for cid, version, device, name, enabled in db.execute(f"""
                SELECT id,version,deviceType,name,enabled FROM defects_category_versions
                WHERE stationId=? AND id IN ({markers})""", (sid, *batch)):
            if enabled:
                expected.discard((cid, version, device, name))
    require(not expected)


def _batch(db, sid, rows, tasks, types, full, include_defect):
    keys = [row[0] for row in rows]
    markers = ",".join("?" for _ in keys)
    steps, files = defaultdict(list), defaultdict(list)
    for key, *step in db.execute(f"""
            SELECT caseId,version,requestId,action,at,role,actorId,fields FROM imagery_steps
            WHERE stationId=? AND caseId IN ({markers}) ORDER BY caseId,version""", (sid, *keys)):
        steps[key].append(step)
    if not full:
        for key, *ref in db.execute(f"""
                SELECT caseId,version,kind,id,length(content) FROM imagery_files
                WHERE stationId=? AND caseId IN ({markers})""", (sid, *keys)):
            files[key].append(ref)
    categories = set()
    items = [_replay(sid, row, steps[row[0]], tasks, types, categories) for row in rows]
    _check_categories(db, sid, categories)
    ids = [item["defectId"] for item in items if item["defectId"] is not None]
    orders = defects.survey_orders(db, sid, ids)
    for item in items:
        key = item["id"]
        # 全量恢复和办理仍逐张读原图，避免把整批二进制常驻内存。
        refs = db.execute("""
            SELECT version,kind,id,content FROM imagery_files WHERE stationId=? AND caseId=?""",
            (sid, key)) if full else files[key]
        _files(refs, item["history"], full)
        order = _defect(item, orders)
        if include_defect:
            item["defect"] = order
    return items


def read(db, sid, key=None, *, full=False, tasks=None, include_defect=False):
    if tasks is None:
        tasks = aerial.completed_tasks(db, sid)
    by_id = {t["id"]: t for t in tasks}
    types = {d["id"]: d["type"] for d in devices(sid)}
    sql = "SELECT id,taskId,deviceId,status,version,defectId,snapshot FROM imagery_cases WHERE stationId=?"
    if key is not None:
        sql += " AND id=?"
    else:
        # 同秒按最后一步实际追加顺序排列。重放不写新步骤，不改变顺序。
        sql += """ ORDER BY (SELECT s.rowid FROM imagery_steps s WHERE s.stationId=imagery_cases.stationId
                    AND s.caseId=imagery_cases.id AND s.version=imagery_cases.version) DESC"""
    rows = db.execute(sql, (sid,) if key is None else (sid, key))
    try:
        items = []
        while batch := rows.fetchmany(BATCH_SIZE):
            items.extend(_batch(db, sid, batch, by_id, types, full, include_defect))
    except (Problem, ValueError, TypeError, KeyError, AttributeError, RecursionError, OverflowError):
        raise Problem(409, DAMAGED) from None
    if key is not None:
        check(items, 404, "本站没有该影像记录")
        return items[0]
    items.sort(key=lambda item: item["history"][-1]["at"], reverse=True)
    return items


def check_restore(db):
    """停用站也要检查。已完成的任务由航巡模块按站内回执重放。"""
    try:
        require(not db.execute("PRAGMA foreign_key_check(imagery_files)").fetchone())
        require(not db.execute("PRAGMA foreign_key_check(imagery_steps)").fetchone())
        for sid, in db.execute("SELECT DISTINCT stationId FROM imagery_cases"):
            read(db, sid, full=True)
    except (Problem, sqlite3.Error):
        raise Problem(409, DAMAGED) from None
