"""电力云平台 · 虚构 PAD 终端档案。启停仅影响台账。"""

import csv
import io
import re
import unicodedata
from uuid import uuid4

from domain import Problem, SCOPES, STATIONS, check, now, verify_version


_TASKS = {"inspection": "巡检任务", "production": "生产任务"}
_STATES = {"enabled": "启用", "disabled": "停用"}
_STATION_NAMES = {site["id"]: site["name"] for site in STATIONS}
_FIELDS = {"code", "name", "taskType"}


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


def _detail(db, sid, tid):
    row = db.execute("SELECT * FROM terminals_records WHERE stationId=? AND id=?",
                     (sid, tid)).fetchone()
    check(row, 404, "本站没有该终端")
    return dict(row)


def _listing(db, sid, query):
    check(query.keys() <= _FIELDS | {"status"}, 400, "筛选字段无效")
    filters = {}
    for key, values in query.items():
        check(len(values) == 1 and 0 < len(values[0].strip()) <= 60, 400, "筛选值为空、重复或过长")
        filters[key] = values[0].strip()
    kind, status = filters.get("taskType"), filters.get("status")
    check(not kind or kind in _TASKS, 400, "任务类型无效")
    check(not status or status in _STATES, 400, "台账状态无效")
    records = db.execute("""
        SELECT id, stationId, code, name, taskType, status, version, updatedAt
          FROM terminals_records
         WHERE stationId=? AND instr(lower(code), lower(?)) AND instr(lower(name), lower(?))
           AND (? IS NULL OR taskType=?) AND (? IS NULL OR status=?)
         ORDER BY updatedAt DESC, code
    """, (sid, filters.get("code", ""), filters.get("name", ""), kind, kind, status, status))
    return [dict(row) for row in records]


def _cell(value):
    # CSV 引号只负责分列。另把公式前缀和可能失去精度、前导零的编号标为文本。
    text = str(value)
    normalized = unicodedata.normalize("NFKC", text).lstrip()
    if normalized.startswith(("=", "+", "-", "@")) or normalized[:1].isdigit():
        return "'" + text
    return text


def _export(sid, records):
    output = io.StringIO(newline="")
    writer = csv.writer(output, quoting=csv.QUOTE_ALL)
    writer.writerow(("站点编号", "电站（虚构样例）", "终端编号", "终端名称", "任务类型",
                     "台账状态（不代表在线）", "版本", "更新时间"))
    for row in records:
        writer.writerow((sid, _STATION_NAMES[sid], _cell(row["code"]), _cell(row["name"]),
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
    duplicate = db.execute(
        "SELECT 1 FROM terminals_records WHERE stationId=? AND code=? AND id<>?",
        (sid, code, tid)).fetchone()
    check(not duplicate, 400, "本站已有该编号，请使用其他终端编号")
    at = now()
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
    return _detail(db, sid, tid)


def handle(db, method, sid, tail, query, role, body):
    check(sid in SCOPES.get(role, ()), 403, "无该站权限")
    if method == "GET" and (not tail or tail == ["export"]):
        records = _listing(db, sid, query)
        return _export(sid, records) if tail else records
    check(not query, 400, "该操作不接受筛选条件")
    if method == "GET" and len(tail) == 1:
        return _detail(db, sid, tail[0])
    create = method == "POST" and not tail
    edit = method == "PUT" and len(tail) == 1
    change_status = method == "PUT" and len(tail) == 2 and tail[1] == "status"
    if not (create or edit or change_status):
        raise Problem(404, "终端操作不存在")
    check(role == "operator", 403, "当前角色仅可查阅和导出终端台账")
    if create:
        return _save(db, sid, body)
    record = _detail(db, sid, tail[0])
    verify_version(body, record["version"])
    if edit:
        return _save(db, sid, body, record)
    status = body.get("status")
    check(body.keys() == {"status", "confirmed", "version"} and body["confirmed"] is True,
          400, "请确认启停终端台账")
    check(isinstance(status, str) and status in _STATES, 400, "台账状态无效")
    check(status != record["status"], 409, "台账已处于该状态，请刷新")
    db.execute("""
        UPDATE terminals_records SET status=?, version=version+1, updatedAt=?
         WHERE stationId=? AND id=?
    """, (status, now(), sid, tail[0]))
    return _detail(db, sid, tail[0])
