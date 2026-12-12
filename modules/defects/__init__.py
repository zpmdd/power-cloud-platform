"""电力云平台 · 站内缺陷与消缺审核。类别、时限和初始记录均为虚构样例。"""

import re
from collections import Counter
from uuid import uuid4

from domain import SCOPES, STATIONS, Problem, check, devices, note, now, verify_version


CATEGORIES = (
    dict(id="INV-TEMP", deviceType="逆变器", name="温度异常", limitHours=8),
    dict(id="INV-COMM", deviceType="逆变器", name="通信中断", limitHours=4),
    dict(id="BOX-DISPLAY", deviceType="箱变", name="仪表显示异常", limitHours=12),
    dict(id="MAIN-TEMP", deviceType="主变", name="温度异常", limitHours=4),
    dict(id="METEO-DATA", deviceType="气象站", name="测量数据缺失", limitHours=24),
    dict(id="SVG-COMM", deviceType="SVG", name="通信中断", limitHours=8),
)
LEVELS = ("general", "major", "critical")
STATUSES = ("reported", "submitted", "returned", "archived")
TRANSITIONS = {
    "submit": ("operator", {"reported", "returned"}, "submitted"),
    "return": ("reviewer", {"submitted"}, "returned"),
    "archive": ("reviewer", {"submitted"}, "archived"),
}


def initialize(db):
    db.execute("""
        CREATE TABLE IF NOT EXISTS defects_records (
            stationId TEXT, id TEXT, deviceId TEXT, deviceType TEXT, deviceName TEXT,
            categoryId TEXT, categoryName TEXT, description TEXT, location TEXT,
            level TEXT, shutdown INTEGER, lostKwh INTEGER, reportedAt TEXT,
            status TEXT, result TEXT, version INTEGER,
            PRIMARY KEY (stationId, id))""")
    db.execute("""
        CREATE TABLE IF NOT EXISTS defects_history (
            stationId TEXT, defectId TEXT, version INTEGER, action TEXT,
            status TEXT, role TEXT, at TEXT, note TEXT,
            PRIMARY KEY (stationId, defectId, version),
            FOREIGN KEY (stationId, defectId) REFERENCES defects_records(stationId, id))""")
    for site in STATIONS:
        sid = site["id"]
        for device in devices(sid):
            if device["status"] != "warning":
                continue
            category = next((c for c in CATEGORIES if c["deviceType"] == device["type"]), None)
            if category:
                sample = dict(deviceId=device["id"], categoryId=category["id"],
                              description=f"虚构样例 · {device['name']} {category['name']}")
                _report(db, sid, sample, "demo-" + device["id"], "2026-11-16T09:00:00+08:00")


def _device(sid, device_id):
    check(isinstance(device_id, str) and device_id.strip(), 400, "请选择设备")
    device = next((d for d in devices(sid) if d["id"] == device_id), None)
    check(device, 404, "设备不存在")
    return device


def _event(db, sid, did, version, action, status, role, at, remark):
    db.execute("INSERT INTO defects_history VALUES (?,?,?,?,?,?,?,?)",
               (sid, did, version, action, status, role, at, remark))


def _report(db, sid, body, did, at):
    check(body.keys() <= {"deviceId", "categoryId", "description", "location",
                          "level", "shutdown", "lostKwh"})
    device = _device(sid, body.get("deviceId"))
    category_id = body.get("categoryId")
    check(isinstance(category_id, str) and category_id.strip(), 400, "请选择缺陷类别")
    category = next((c for c in CATEGORIES if c["id"] == category_id), None)
    check(category, 404, "缺陷类别不存在")
    check(category["deviceType"] == device["type"], 400, "该类别不适用于所选设备")
    description = note(body, "description")
    location = note(body, "location", required=False)
    level = body.get("level", "general")
    shutdown = body.get("shutdown", False)
    lost = body.get("lostKwh")
    check(level in LEVELS and type(shutdown) is bool)
    check(lost is None or (type(lost) is int and 0 <= lost <= 10**9))
    inserted = db.execute("""
        INSERT INTO defects_records
            (stationId,id,deviceId,deviceType,deviceName,categoryId,categoryName,
             description,location,level,shutdown,lostKwh,reportedAt,status,result,version)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,'reported','',1)
        ON CONFLICT(stationId,id) DO NOTHING""",
        (sid, did, device["id"], device["type"], device["name"], category_id,
         category["name"], description, location, level, shutdown, lost, at))
    if inserted.rowcount:
        _event(db, sid, did, 1, "report", "reported", "operator", at, description)


def _record(db, sid, did):
    row = db.execute("SELECT * FROM defects_records WHERE stationId=? AND id=?",
                     (sid, did)).fetchone()
    check(row, 404, "缺陷不存在")
    return dict(row, shutdown=bool(row["shutdown"]))


def _detail(db, sid, did):
    item = _record(db, sid, did)
    item["history"] = [dict(row) for row in db.execute("""
        SELECT version,action,status,role,at,note FROM defects_history
        WHERE stationId=? AND defectId=? AND version<=? ORDER BY version""",
        (sid, did, item["version"]))]
    return item


def _change(db, sid, did, role, body):
    action = body.get("action")
    check(isinstance(action, str) and action in TRANSITIONS, 400, "操作无效")
    actor, allowed, dest = TRANSITIONS[action]
    check(role == actor, 403, "无操作权限")
    check(body.keys() <= {"action", "version", "note"})
    item = _record(db, sid, did)
    verify_version(body, item["version"])
    check(item["status"] in allowed, 409, "当前状态不允许此操作")
    remark = note(body, required=action != "archive")
    result = remark if action == "submit" else item["result"]
    changed = db.execute("""
        UPDATE defects_records SET status=?,result=?,version=version+1
        WHERE stationId=? AND id=? AND version=?""",
        (dest, result, sid, did, item["version"]))
    check(changed.rowcount == 1, 409, "记录已变更，请刷新")
    _event(db, sid, did, item["version"] + 1, action, dest, role, now(), remark)


def _filters(query, allowed):
    check(query.keys() <= allowed, 400, "筛选项无效")
    filters = {}
    for key, values in query.items():
        check(len(values) == 1 and values[0].strip(), 400, "筛选值为空或重复")
        filters[key] = values[0].strip()
    return filters


def _categories(sid, query):
    filters = _filters(query, {"deviceId", "deviceType", "keyword"})
    kinds = {d["type"] for d in devices(sid)}
    if "deviceId" in filters:
        kinds &= {_device(sid, filters["deviceId"])["type"]}
    if "deviceType" in filters:
        kinds &= {filters["deviceType"]}
    keyword = filters.get("keyword", "").casefold()
    return [dict(c) for c in CATEGORIES if c["deviceType"] in kinds
            and keyword in c["name"].casefold()]


def _matching(db, sid, query):
    fields = ("deviceId", "deviceType", "categoryId", "status", "level")
    filters = _filters(query, set(fields) | {"keyword", "month"})
    if "status" in filters:
        check(filters["status"] in STATUSES, 400, "缺陷状态无效")
    if "level" in filters:
        check(filters["level"] in LEVELS, 400, "缺陷等级无效")
    clauses = ["stationId=:stationId"]
    for key in fields:
        if key in filters:
            clauses.append(f"{key}=:{key}")
    if "month" in filters:
        check(re.fullmatch(r"[1-9][0-9]{3}-(0[1-9]|1[0-2])", filters["month"]))
        clauses.append("substr(reportedAt,1,7)=:month")
    if "keyword" in filters:
        clauses.append("(" + " OR ".join(
            f"instr(lower({field}),lower(:keyword))>0"
            for field in ("deviceName", "description", "categoryName", "location")) + ")")
    sql = "SELECT * FROM defects_records WHERE " + " AND ".join(clauses) + " ORDER BY rowid DESC"
    for row in db.execute(sql, dict(filters, stationId=sid)):
        yield dict(row, shutdown=bool(row["shutdown"]))


def _stats(sid, records):
    by_status = dict.fromkeys(STATUSES, 0)
    by_category = Counter()
    by_type = Counter()
    for item in records:
        by_status[item["status"]] += 1
        by_category[item["categoryId"]] += 1
        by_type[item["deviceType"]] += 1
    total = sum(by_status.values())
    return dict(stationId=sid, total=total, open=total - by_status["archived"],
                byStatus=by_status, byCategory=dict(by_category), byDeviceType=dict(by_type))


def handle(db, method, sid, tail, query, role, body):
    check(sid in SCOPES.get(role, ()), 403, "无该站权限")
    if method == "GET":
        if tail == ["categories"]:
            return _categories(sid, query)
        if not tail:
            return list(_matching(db, sid, query))
        if tail == ["stats"]:
            return _stats(sid, _matching(db, sid, query))
        if len(tail) == 1:
            return _detail(db, sid, tail[0])
        if len(tail) == 2 and tail[1] == "history":
            return _detail(db, sid, tail[0])["history"]
    if method == "POST":
        check(role != "manager", 403, "仅有查询权限")
        if not tail:
            check(role == "operator", 403, "无报缺权限")
            did = uuid4().hex
            _report(db, sid, body, did, now())
            return _detail(db, sid, did)
        if len(tail) == 2 and tail[1] == "actions":
            _change(db, sid, tail[0], role, body)
            return _detail(db, sid, tail[0])
    raise Problem(404, "资源不存在")
