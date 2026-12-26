"""电力云平台 · 虚构 PAD 终端档案。启停仅影响台账。"""

import csv
import io
import re
import sqlite3
import unicodedata
from uuid import uuid4

from domain import Problem, station_allowed, station_by_id, STATIONS, check, check_snapshot, now, report_snapshot, verify_version


_TASKS = {"inspection": "巡检任务", "production": "生产任务"}
_STATES = {"enabled": "启用", "disabled": "停用"}
_STATION_NAMES = {site["id"]: site["name"] for site in STATIONS}
_FIELDS = {"code", "name", "taskType"}


def _code_key(column):
    # 旧库可能保留小写和首尾空白。列名仅来自下列固定 SQL。
    return f"upper(trim({column}, char(9,10,11,12,13,32,160,12288)))"


def _people(sid):
    return [dict(id=f"{sid}-W{i}", name=f"现场人员{label}（虚构）")
            for i, label in enumerate("甲乙丙", 1)]


def initialize(db):
    db.execute("""
        CREATE TABLE IF NOT EXISTS terminals_records(
            id TEXT PRIMARY KEY NOT NULL,
            stationId TEXT NOT NULL,
            code TEXT NOT NULL COLLATE NOCASE,
            name TEXT NOT NULL,
            taskType TEXT NOT NULL CHECK(taskType IN ('inspection','production')),
            status TEXT NOT NULL DEFAULT 'disabled' CHECK(status IN ('enabled','disabled')),
            note TEXT NOT NULL DEFAULT '',
            version INTEGER NOT NULL DEFAULT 1,
            createdAt TEXT NOT NULL,
            updatedAt TEXT NOT NULL,
            UNIQUE(stationId, code))
    """)
    # 唯一索引会使已有重号的旧库无法启动。保留所有原行，仅拦截后续写入。
    db.execute(f"""CREATE INDEX IF NOT EXISTS terminals_code_lookup
                      ON terminals_records({_code_key('code')})""")
    for event, suffix in (("INSERT", "insert"), ("UPDATE OF code", "update")):
        db.execute(f"""
            CREATE TRIGGER IF NOT EXISTS terminals_code_{suffix}
            BEFORE {event} ON terminals_records
            WHEN EXISTS (SELECT 1 FROM terminals_records
                         WHERE {_code_key('code')}={_code_key('NEW.code')} AND id<>NEW.id)
            BEGIN SELECT RAISE(ABORT, 'duplicate_terminal_code'); END
        """)
    db.execute("""
        CREATE TABLE IF NOT EXISTS terminals_bindings(
            stationId TEXT NOT NULL,
            terminalId TEXT NOT NULL REFERENCES terminals_records(id),
            personId TEXT NOT NULL,
            personName TEXT NOT NULL,
            boundAt TEXT NOT NULL,
            boundVersion INTEGER NOT NULL,
            endedAt TEXT,
            endVersion INTEGER,
            endReason TEXT CHECK(endReason IN ('replaced','unbound','disabled')),
            PRIMARY KEY(stationId, terminalId, boundVersion))
    """)
    db.execute("""CREATE UNIQUE INDEX IF NOT EXISTS terminals_current_binding
                  ON terminals_bindings(stationId, terminalId) WHERE endedAt IS NULL""")
    # 已有档案的库只增设约束和历史表，不补写、改号或合并样例。
    if db.execute("SELECT 1 FROM terminals_records LIMIT 1").fetchone():
        return
    at = "2026-11-01T08:00:00+08:00"
    for sid in _STATION_NAMES:
        for i, (name, kind, status) in enumerate((
            ("日常巡检", "inspection", "enabled"),
            ("生产记录", "production", "enabled"),
            ("备用巡检", "inspection", "disabled"),
        ), 1):
            db.execute("""
                INSERT INTO terminals_records
                    (id, stationId, code, name, taskType, status, createdAt, updatedAt)
                VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING
            """, (f"{sid}-T{i}", sid, f"{sid}-PAD-{i:02}", f"{name}终端（虚构）",
                  kind, status, at, at))


_RECORDS = f"""
    SELECT t.id, t.stationId, t.code, t.name, t.taskType, t.status, t.version, t.updatedAt,
           t.createdAt, t.note, b.personId, b.personName,
           CASE WHEN EXISTS(SELECT 1 FROM terminals_records AS other
                  WHERE {_code_key('other.code')}={_code_key('t.code')} AND other.id<>t.id)
               THEN 1 ELSE 0 END AS codeConflict
      FROM terminals_records AS t
      LEFT JOIN terminals_bindings AS b ON b.stationId=t.stationId AND b.terminalId=t.id
                                      AND b.endedAt IS NULL
     WHERE t.stationId=?
"""


def _record(row):
    item = dict(row)
    person_id, name = item.pop("personId"), item.pop("personName")
    item["boundPerson"] = dict(id=person_id, name=name) if person_id else None
    item["codeConflict"] = bool(item["codeConflict"])
    return item


def _detail(db, sid, tid):
    row = db.execute(_RECORDS + " AND t.id=?", (sid, tid)).fetchone()
    check(row, 404, "本站没有该终端")
    item = _record(row)
    item["bindingHistory"] = [dict(r) for r in db.execute("""
        SELECT personId, personName, boundAt, boundVersion, endedAt, endVersion, endReason
          FROM terminals_bindings WHERE stationId=? AND terminalId=?
         ORDER BY boundVersion DESC
    """, (sid, tid))]
    return item


def _filters(query):
    check(query.keys() <= _FIELDS | {"status"}, 400, "筛选字段无效")
    filters = {}
    for key, values in query.items():
        check(len(values) == 1 and 0 < len(values[0].strip()) <= 60, 400, "筛选值为空、重复或过长")
        filters[key] = values[0].strip()
    check("taskType" not in filters or filters["taskType"] in _TASKS, 400, "任务类型无效")
    check("status" not in filters or filters["status"] in _STATES, 400, "台账状态无效")
    return filters


def _listing(db, sid, filters):
    sql, args = _RECORDS, [sid]
    for key in ("code", "name", "taskType", "status"):
        if key in filters:
            sql += f" AND instr(lower({key}),lower(?))>0" if key in ("code", "name") else f" AND {key}=?"
            args.append(filters[key])
    records = db.execute(sql + " ORDER BY updatedAt DESC, code", args)
    result = []
    for row in records:
        item = _record(row)
        del item["createdAt"], item["note"]
        result.append(item)
    return result


def _cell(value):
    # CSV 引号只负责分列。另把公式前缀和可能失去精度、前导零的编号标为文本。
    text = str(value)
    normalized = unicodedata.normalize("NFKC", text).lstrip()
    if normalized.startswith(("=", "+", "-", "@")) or normalized[:1].isdigit():
        return "'" + text
    return text


def _export(db, sid, records):
    output = io.StringIO(newline="")
    writer = csv.writer(output, quoting=csv.QUOTE_ALL)
    writer.writerow(("站点编号", "电站（虚构样例）", "终端编号", "终端名称", "任务类型",
                     "台账状态（不代表在线）", "版本", "更新时间"))
    for row in records:
        writer.writerow((sid, station_by_id(db, sid)["name"], _cell(row["code"]), _cell(row["name"]),
                         _TASKS[row["taskType"]], _STATES[row["status"]], row["version"],
                         row["updatedAt"]))
    return f"{sid}-terminals.csv", "text/csv", "\ufeff" + output.getvalue()


def _save(db, sid, body, existing=None):
    required = _FIELDS | ({"version"} if existing else set())
    check(required <= body.keys() <= required | {"note"}, 400, "请核对终端档案字段")
    code, name, kind = body["code"], body["name"], body["taskType"]
    note = body.get("note", existing["note"] if existing else "")
    check(isinstance(code, str) and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,39}", code.strip()),
          400, "编号须以英文字母或数字开头，可含点、下划线和短横线，最长 40 位")
    check(isinstance(name, str) and 0 < len(name.strip()) <= 60 and name.strip().isprintable(),
          400, "请填写 1 至 60 个可显示字符的终端名称")
    check(isinstance(kind, str) and kind in _TASKS, 400, "任务类型无效")
    check(isinstance(note, str) and len(note) <= 200 and note.strip().isprintable(),
          400, "备注须为单行文字，最长 200 字")
    code, name, note = code.strip().upper(), name.strip(), note.strip()
    tid = existing["id"] if existing else uuid4().hex
    if getattr(db, "native", False):
        # 服务端的唯一索引只识别普通空格，在同一写事务内补查旧档案的完整空白集合。
        occupied = db.execute(f"SELECT 1 FROM terminals_records WHERE {_code_key('code')}=? AND id<>? LIMIT 1",
                              (code, tid)).fetchone()
        check(not occupied, 400, "该终端编号不可用，请更换系统内唯一的编号")
    at = now()
    try:
        if existing:
            db.execute("""
                UPDATE terminals_records SET code=?, name=?, taskType=?, note=?,
                       version=version+1, updatedAt=? WHERE stationId=? AND id=?
            """, (code, name, kind, note, at, sid, tid))
        else:
            db.execute("""
                INSERT INTO terminals_records(id, stationId, code, name, taskType, note, createdAt, updatedAt)
                VALUES(?,?,?,?,?,?,?,?)
            """, (tid, sid, code, name, kind, note, at, at))
    except sqlite3.IntegrityError as exc:
        if str(exc) != "duplicate_terminal_code":
            raise
        raise Problem(400, "该终端编号不可用，请更换系统内唯一的编号") from None
    return _detail(db, sid, tid)


def _change(db, record, body, binding):
    """绑定、换绑、解绑和启停共用档案版本与外层写事务。"""
    sid, tid = record["stationId"], record["id"]
    field = "personId" if binding else "status"
    check(body.keys() == {field, "confirmed", "version"} and body["confirmed"] is True,
          400, "请核对操作内容并确认")
    status = record["status"]
    current = record["boundPerson"]
    person = reason = None
    if binding:
        check(status == "enabled", 409, "终端已停用，请刷新后核对状态")
        target = body["personId"]
        if target is None:
            check(current, 409, "终端尚未绑定人员，请刷新")
            reason = "unbound"
        else:
            check(isinstance(target, str) and target.strip(), 400, "请选择本站人员")
            person = next((p for p in _people(sid) if p["id"] == target), None)
            check(person, 404, "本站没有该人员")
            check(not current or current["id"] != target, 409, "该人员已绑定此终端，请刷新")
            if current:
                reason = "replaced"
    else:
        status = body["status"]
        check(isinstance(status, str) and status in _STATES, 400, "台账状态无效")
        check(status != record["status"], 409, "台账已处于该状态，请刷新")
        if status == "disabled":
            reason = "disabled"
    if person or (not binding and status == "enabled"):
        check(not record["codeConflict"], 409, "历史编号重复，请先维护终端编号")

    at, version = now(), record["version"] + 1
    db.execute("""
        UPDATE terminals_records SET status=?, version=?, updatedAt=?
         WHERE stationId=? AND id=?
    """, (status, version, at, sid, tid))
    if reason:
        db.execute("""
            UPDATE terminals_bindings SET endedAt=?, endVersion=?, endReason=?
             WHERE stationId=? AND terminalId=? AND endedAt IS NULL
        """, (at, version, reason, sid, tid))
    if person:
        db.execute("""
            INSERT INTO terminals_bindings
                (stationId, terminalId, personId, personName, boundAt, boundVersion)
            VALUES(?,?,?,?,?,?)
        """, (sid, tid, person["id"], person["name"], at, version))
    return _detail(db, sid, tid)


def handle(db, method, sid, tail, query, role, body):
    check(station_allowed(db, role, sid), 403, "无该站权限")
    if method == "GET" and (not tail or tail == ["export"]):
        params = query.copy()
        requested = params.pop("snapshot", None) if tail else None
        option = params.pop("includeSnapshot", ["0"]) if not tail else ["0"]
        check(option in (["0"], ["1"]), 400, "清单快照选项须为单个 0 或 1")
        filters = _filters(params)
        records = _listing(db, sid, filters)
        if option == ["1"] or requested is not None:
            # 校验完整列表行，包括未写入 CSV 的档案 ID、当前绑定和重号提示。
            snapshot = report_snapshot(dict(stationId=sid, filters=filters, items=records))
            if not tail:
                return dict(stationId=sid, items=records, snapshot=snapshot)
            check_snapshot(requested, snapshot)
        return _export(db, sid, records) if tail else records
    check(not query, 400, "该操作不接受筛选条件")
    if method == "GET" and tail == ["people"]:
        return _people(sid)
    if method == "GET" and len(tail) == 1:
        return _detail(db, sid, tail[0])
    create = method == "POST" and not tail
    edit = method == "PUT" and len(tail) == 1
    change = method == "PUT" and len(tail) == 2 and tail[1] in ("status", "binding")
    if not (create or edit or change):
        raise Problem(404, "终端操作不存在")
    check(role == "operator", 403, "当前角色仅可查阅和导出终端台账")
    if create:
        return _save(db, sid, body)
    record = _detail(db, sid, tail[0])
    verify_version(body, record["version"])
    if edit:
        return _save(db, sid, body, record)
    return _change(db, record, body, tail[1] == "binding")
