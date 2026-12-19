"""独立的本机虚构两票演练。仅保存演练回执，不操作设备或写入两票档案。"""
import re
import sqlite3
from datetime import datetime
from itertools import groupby
from uuid import uuid4

from domain import Problem, STATIONS, check, devices, now, report_snapshot, station_allowed

from . import receipts


NOTICE = "仅供本机虚构演练，不构成作业许可。"
_DAMAGED = "两票演练资料不完整或不一致，请核对演练记录"
_CONFLICT = "演练记录已变更，请刷新后核对"
_REQUEST = re.compile(r"[A-Za-z0-9_-]{1,128}")
_DRILL_ID = re.compile(r"drill-[0-9a-f]{32}")
_TYPES = ("work", "operation")
# 每一步的前置状态、演练角色和回执状态同时用于写入、可操作项和恢复核验。
_STEPS = {
    "fill": (None, "operator", "pending"),
    "approve": ("pending", "reviewer", "approved"),
    "return": ("pending", "reviewer", "returned"),
    "resubmit": ("returned", "operator", "pending"),
    "issue": ("approved", "reviewer", "issued"),
    "permit": ("issued", "reviewer", "permitted"),
    "execute": ("permitted", "operator", "executed"),
    "finish": ("executed", "operator", "finished"),
    "archive": ("finished", "reviewer", "archived"),
}
_FIELDS = ("version", "requestId", "action", "status", "role", "actorId", "at", "deviceId", "title", "note")


def initialize(db):
    db.execute("""
        CREATE TABLE IF NOT EXISTS permit_drill_records(
            stationId TEXT NOT NULL, id TEXT NOT NULL, type TEXT NOT NULL,
            version INTEGER NOT NULL, status TEXT NOT NULL, snapshot TEXT NOT NULL,
            PRIMARY KEY(stationId,id))""")
    db.execute("""
        CREATE TABLE IF NOT EXISTS permit_drill_steps(
            stationId TEXT NOT NULL, drillId TEXT NOT NULL, version INTEGER NOT NULL,
            requestId TEXT NOT NULL, action TEXT NOT NULL, status TEXT NOT NULL,
            role TEXT NOT NULL, actorId TEXT, at TEXT NOT NULL,
            deviceId TEXT NOT NULL, title TEXT NOT NULL, note TEXT NOT NULL,
            PRIMARY KEY(stationId,drillId,version), UNIQUE(stationId,requestId),
            FOREIGN KEY(stationId,drillId) REFERENCES permit_drill_records(stationId,id))""")


def _actor_ok(actor):
    return actor is None or isinstance(actor, str) and re.fullmatch("[0-9a-f]{32}", actor)


def _separate(history, role, actor):
    # 演示角色没有账号编号。禁止跨模式接续，账号改换角色也不能兼任两侧。
    if (history[0]["actorId"] is None) != (actor is None):
        return False
    return actor is None or all(e["role"] == role or e["actorId"] != actor for e in history)


def _text_ok(value, limit, required):
    return (isinstance(value, str) and len(value) <= limit and (not required or value.strip())
            and all(c.isprintable() or c in "\n\r\t　" for c in value))


def _snapshot(sid, key, kind, history):
    return report_snapshot(dict(stationId=sid, id=key, type=kind, history=history))


def _verify(sid, key, kind, version, status, snapshot, history):
    check(isinstance(key, str) and _DRILL_ID.fullmatch(key) and kind in _TYPES
          and type(version) is int and version == len(history) > 0, 409, _DAMAGED)
    previous = None
    actors = {}
    device_ids = {d["id"] for d in devices(sid)}
    for number, event in enumerate(history, 1):
        action, actor, role = event["action"], event["actorId"], event["role"]
        before = previous["status"] if previous else None
        check(type(event["version"]) is int and event["version"] == number
              and isinstance(event["requestId"], str) and _REQUEST.fullmatch(event["requestId"])
              and _STEPS.get(action) == (before, role, event["status"])
              and _actor_ok(actor) and (actor is None) == (history[0]["actorId"] is None), 409, _DAMAGED)
        if actor is not None:
            check(actors.setdefault(actor, role) == role, 409, _DAMAGED)
        at = event["at"]
        check(isinstance(at, str) and at.endswith("+08:00") and len(at) == 25, 409, _DAMAGED)
        try:
            valid_time = datetime.fromisoformat(at).isoformat(timespec="seconds") == at
        except ValueError:
            valid_time = False
        check(valid_time and (not previous or previous["at"] <= at), 409, _DAMAGED)
        check(event["deviceId"] in device_ids and _text_ok(event["title"], 100, True)
              and _text_ok(event["note"], 500, action == "return")
              and event["title"] == event["title"].strip() and event["note"] == event["note"].strip(),
              409, _DAMAGED)
        if previous and action != "resubmit":
            check(all(event[k] == previous[k] for k in ("deviceId", "title")), 409, _DAMAGED)
        previous = event
    check(status == previous["status"] and snapshot == _snapshot(sid, key, kind, history), 409, _DAMAGED)


def _records(db, sid, key=None):
    sql = """
        SELECT d.id,d.type,d.version,d.status,d.snapshot,
               s.version,s.requestId,s.action,s.status,s.role,s.actorId,s.at,s.deviceId,s.title,s.note
        FROM permit_drill_records d
        LEFT JOIN permit_drill_steps last ON last.stationId=d.stationId
            AND last.drillId=d.id AND last.version=d.version
        LEFT JOIN permit_drill_steps s ON s.stationId=d.stationId AND s.drillId=d.id
        WHERE d.stationId=?"""
    args = [sid]
    if key is not None:
        sql += " AND d.id=?"
        args.append(key)
    rows = db.execute(sql + " ORDER BY last.rowid DESC,d.id,s.version", args)
    for head, steps in groupby(rows, key=lambda row: row[:5]):
        ident, kind, version, status, _ = head
        history = [dict(zip(_FIELDS, row[5:])) for row in steps]
        _verify(sid, *head, history)
        yield dict(stationId=sid, id=ident, type=kind, version=version, status=status, history=history)


def _one(db, sid, key):
    row = next(_records(db, sid, key), None)
    check(row, 404, "本站未找到该两票演练")
    return row


def _view(row, role, actor):
    history = row["history"]
    latest = history[-1]
    allowed = []
    if _separate(history, role, actor):
        allowed = [action for action, (state, who, _) in _STEPS.items()
                   if state == row["status"] and who == role]
    return dict(row, title=latest["title"], deviceId=latest["deviceId"], notice=NOTICE,
                createdAt=history[0]["at"], updatedAt=latest["at"], allowedActions=allowed)


def check_restore(db):
    """在恢复连接上只读核对全部回执，保留已停用测试站的历史。"""
    try:
        registered = {s["id"] for s in STATIONS}
        if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='trial_stations'").fetchone():
            registered.update(s for s, in db.execute("SELECT station FROM trial_stations")
                              if isinstance(s, str) and re.fullmatch("T[0-9a-f]{12}", s))
        check(not db.execute("""
            SELECT 1 FROM permit_drill_steps s WHERE NOT EXISTS (
                SELECT 1 FROM permit_drill_records d WHERE d.stationId=s.stationId AND d.id=s.drillId)
            LIMIT 1""").fetchone(), 409, _DAMAGED)
        for sid, in db.execute("SELECT DISTINCT stationId FROM permit_drill_records"):
            check(sid in registered, 409, _DAMAGED)
            for _ in _records(db, sid):
                pass
    except sqlite3.Error:
        raise Problem(409, _DAMAGED) from None


def _parse(sid, key, role, body):
    check(isinstance(body, dict), 400, "请提交演练信息")
    action = "fill" if key is None else body.get("action")
    check(isinstance(action, str) and action in _STEPS and (key is None or action != "fill"),
          400, "请选择有效的演练步骤")
    check(role == _STEPS[action][1], 403, "当前角色无权进行该演练步骤")
    required = {"requestId", "type"} if key is None else {"requestId", "version", "action"}
    if action in ("fill", "resubmit"):
        required.update(("deviceId", "title"))
    check(body.keys() - {"note"} == required, 400, "请核对演练字段，不得指定操作者、状态或时间")
    request_id = body["requestId"]
    check(isinstance(request_id, str) and _REQUEST.fullmatch(request_id), 400, "演练请求号无效")
    if key is None:
        check(body["type"] in _TYPES, 400, "请选择工作票或操作票演练")
    else:
        check(type(body["version"]) is int and body["version"] > 0, 400, "请提供当前演练版本")
    fields = dict(action=action, requestId=request_id)
    note = body.get("note", "")
    check(_text_ok(note, 500, action == "return"), 400, "演练说明最多 500 字，退回时须填写原因")
    fields["note"] = note.strip()
    if action in ("fill", "resubmit"):
        check(_text_ok(body["title"], 100, True), 400, "请填写 1 至 100 字的虚构演练主题")
        check(isinstance(body["deviceId"], str) and body["deviceId"].strip(), 400, "请选择本站设备")
        check(any(d["id"] == body["deviceId"] for d in devices(sid)), 404, "未找到本站设备")
        fields.update(title=body["title"].strip(), deviceId=body["deviceId"])
    return fields


def _write(db, sid, key, body, fields, role, actor):
    prior = db.execute("""
        SELECT drillId,version FROM permit_drill_steps WHERE stationId=? AND requestId=?
    """, (sid, fields["requestId"])).fetchone()
    if prior:
        row = _one(db, sid, prior[0])
        step = row["history"][prior[1] - 1]
        check(role == step["role"] and actor == step["actorId"], 403, "不能重用其他身份的演练请求")
        check((key is None or key == prior[0]) and body.get("version", 0) == step["version"] - 1
              and body.get("type", row["type"]) == row["type"]
              and all(step[k] == v for k, v in fields.items()), 409, "该请求号已用于其他演练内容，请核对")
        return row

    before, _, status = _STEPS[fields["action"]]
    if key is None:
        row = dict(stationId=sid, id="drill-" + uuid4().hex, type=body["type"], version=0, history=[])
    else:
        row = _one(db, sid, key)
        check(_separate(row["history"], role, actor), 403, "请由不同身份分工演练，并保持身份模式一致")
        check(body["version"] == row["version"], 409, _CONFLICT)
        check(row["status"] == before, 409, "当前状态不允许该演练步骤，请刷新后核对")
        if fields["action"] != "resubmit":
            last = row["history"][-1]
            fields.update(deviceId=last["deviceId"], title=last["title"])
    at = now()
    check(not row["history"] or at >= row["history"][-1]["at"], 409, "演练时间不连续，请核实服务时间")
    row.update(status=status, version=row["version"] + 1)
    event = dict(fields, version=row["version"], role=role, actorId=actor, at=at, status=status)
    row["history"].append(event)
    snapshot = _snapshot(sid, row["id"], row["type"], row["history"])
    if key is None:
        db.execute("""
            INSERT INTO permit_drill_records(stationId,id,type,version,status,snapshot)
            VALUES(?,?,?,?,?,?)""", (sid, row["id"], row["type"], 1, status, snapshot))
    else:
        count = db.execute("""
            UPDATE permit_drill_records SET version=?,status=?,snapshot=?
            WHERE stationId=? AND id=? AND version=? AND status=?""",
            (row["version"], status, snapshot, sid, key, body["version"], before)).rowcount
        check(count == 1, 409, _CONFLICT)
    db.execute("""
        INSERT INTO permit_drill_steps(stationId,drillId,version,requestId,action,status,
                                       role,actorId,at,deviceId,title,note)
        VALUES(:stationId,:id,:version,:requestId,:action,:status,
               :role,:actorId,:at,:deviceId,:title,:note)""", dict(event, stationId=sid, id=row["id"]))
    return row


def _receipts(db, sid, query, download):
    check(isinstance(query, dict) and query.keys() <= {"id", "type", "status", "deviceId", "snapshot"},
          400, "演练回执查询参数无效")
    check(("snapshot" in query) == download, 400, "仅下载时须提供列表快照")
    filters = {}
    for key, values in query.items():
        check(isinstance(values, list) and len(values) == 1 and isinstance(values[0], str)
              and values[0] and values[0].strip() == values[0], 400, "请提供单个非空的演练回执参数")
        filters[key] = values[0]
    snapshot = filters.pop("snapshot", None)
    if download:
        check(re.fullmatch("[a-f0-9]{64}", snapshot), 400, "请提供有效的演练回执快照")
    if "id" in filters:
        check(_DRILL_ID.fullmatch(filters["id"]), 400, "请提供完整的演练记录号")
    if "type" in filters:
        check(filters["type"] in _TYPES, 400, "请选择工作票或操作票演练")
    if "status" in filters:
        check(any(filters["status"] == state for _, _, state in _STEPS.values()), 400, "请选择有效的演练状态")
    if "deviceId" in filters:
        check(any(d["id"] == filters["deviceId"] for d in devices(sid)), 404, "未找到本站设备")
    rows = _records(db, sid, filters.get("id"))
    return receipts.report(sid, rows, filters, snapshot, "电力云平台 · " + NOTICE)


def handle(db, method, sid, tail, query, role, body, *, actor_id=None):
    """站点与身份由统一入口提供。请求号重试不新增回执或操作记录。"""
    check(isinstance(role, str) and isinstance(sid, str) and station_allowed(db, role, sid),
          403, "无该站权限")
    check(_actor_ok(actor_id), 403, "演练身份无效")
    if tail in (["receipts"], ["receipts", "export"]):
        check(method == "GET", 405, "演练回执仅支持查询和下载")
        return _receipts(db, sid, query, len(tail) == 2)
    check(not query, 400, "两票演练不接受查询参数")
    if method == "GET":
        if not tail:
            return dict(stationId=sid, notice=NOTICE,
                        items=[_view(row, role, actor_id) for row in _records(db, sid)])
        check(len(tail) == 1, 404, "未找到演练资源")
        return _view(_one(db, sid, tail[0]), role, actor_id)
    check(role != "manager", 403, "管理者仅可查阅演练记录")
    check(method == "POST", 405, "仅支持查询或提交演练步骤")
    check(not tail or len(tail) == 2 and tail[1] == "actions", 404, "未找到演练资源")
    key = tail[0] if tail else None
    fields = _parse(sid, key, role, body)
    # 保留外层事务。即使调用者捕获写入异常，也不能留下缺少回执的版本。
    if not db.in_transaction:
        db.execute("BEGIN IMMEDIATE")
    db.execute("SAVEPOINT permit_drill_write")
    try:
        record = _write(db, sid, key, body, fields, role, actor_id)
    except Exception:
        db.execute("ROLLBACK TO permit_drill_write")
        raise
    finally:
        db.execute("RELEASE permit_drill_write")
    return _view(record, role, actor_id)
