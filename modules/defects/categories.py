"""按站点追加分类版本。报缺只读取当前版本，历史工单保留原分类名称。"""

import sqlite3
from uuid import uuid4

from domain import STATIONS, check, devices, now, verify_version


_FIELDS = "id, name, deviceType, limitHours, enabled, version"
_INSERT = """
    INSERT INTO defects_category_versions
        (stationId, id, name, deviceType, limitHours, enabled, version, action, reason, role, at)
    VALUES (:stationId, :id, :name, :deviceType, :limitHours, :enabled, :version,
            :action, :reason, :role, :at)
    ON CONFLICT(stationId, id, version) DO NOTHING"""


def initialize(db, defaults):
    db.execute("""
        CREATE TABLE IF NOT EXISTS defects_category_versions (
            stationId TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL,
            deviceType TEXT NOT NULL, limitHours INTEGER NOT NULL,
            enabled INTEGER NOT NULL, version INTEGER NOT NULL,
            action TEXT NOT NULL, reason TEXT NOT NULL, role TEXT NOT NULL, at TEXT NOT NULL,
            PRIMARY KEY (stationId, id, version))""")
    seed_stations(db, STATIONS, defaults)


def seed_stations(db, stations, defaults):
    for station in stations:
        for item in defaults:
            db.execute(_INSERT, dict(item, stationId=station["id"], enabled=True, version=1,
                                    action="seed", reason="虚构样例初始化", role="system",
                                    at="2026-11-01T00:00:00+08:00"))


def _snapshots(db, sql, params):
    # 旧调用方可在设置连接的 row_factory 之前初始化模块。
    cursor = db.cursor()
    cursor.row_factory = sqlite3.Row
    return [dict(row, enabled=bool(row["enabled"])) for row in cursor.execute(sql, params)]


def current(db, sid):
    return _snapshots(db, f"""
        SELECT {_FIELDS} FROM defects_category_versions c
        WHERE stationId=? AND version=(
            SELECT MAX(version) FROM defects_category_versions
            WHERE stationId=c.stationId AND id=c.id)
        ORDER BY rowid""", (sid,))


def get(db, sid, category_id):
    rows = _snapshots(db, f"""
        SELECT {_FIELDS} FROM defects_category_versions
        WHERE stationId=? AND id=? ORDER BY version DESC LIMIT 1""", (sid, category_id))
    check(rows, 404, "缺陷类别不存在")
    return rows[0]


def history(db, sid, category_id):
    snapshots = _snapshots(db, f"""
        SELECT {_FIELDS}, action, reason, role, at FROM defects_category_versions
        WHERE stationId=? AND id=? ORDER BY version""", (sid, category_id))
    check(snapshots, 404, "缺陷类别不存在")
    return snapshots


def _text(value, limit, label):
    check(isinstance(value, str) and 1 <= len(value.strip()) <= limit,
          400, f"{label}须填写 1 至 {limit} 个字符")
    return value.strip()


def save(db, sid, category_id, role, body):
    check(role == "operator", 403, "仅运行员可维护缺陷类别")
    if category_id is None:
        check(body.keys() == {"name", "deviceType", "limitHours"}, 400, "请填写类别名称、设备类型和消缺时限")
        kind = body["deviceType"]
        check(any(d["type"] == kind for d in devices(sid)), 400, "请选择本站设备类型")
        item = dict(id=uuid4().hex, deviceType=kind, enabled=True, version=1)
        action, reason = "create", "新增缺陷类别"
    else:
        current_item = get(db, sid, category_id)
        check(body.keys() == {"name", "limitHours", "enabled", "version", "reason"},
              400, "请提交名称、时限、启用状态、版本和变更原因")
        verify_version(body, current_item["version"])
        check(type(body["enabled"]) is bool, 400, "启用状态须为布尔值")
        item = dict(current_item, enabled=body["enabled"], version=current_item["version"] + 1)
        action, reason = "update", _text(body["reason"], 1000, "变更原因")

    hours = body["limitHours"]
    check(type(hours) is int and 1 <= hours <= 8760, 400, "消缺时限须为 1 至 8760 的整数小时")
    item.update(name=_text(body["name"], 80, "类别名称"), limitHours=hours)
    if category_id is not None:
        check(any(item[k] != current_item[k] for k in ("name", "limitHours", "enabled")),
              400, "缺陷类别未发生变化")

    # 服务在写事务中串行检查同名类别，停用的名称同样保留。
    duplicate = any(c["id"] != category_id and c["deviceType"] == item["deviceType"]
                    and c["name"].casefold() == item["name"].casefold() for c in current(db, sid))
    check(not duplicate, 409, "该设备类型已有同名类别，请检查含停用项的清单")
    result = db.execute(_INSERT, dict(item, stationId=sid, action=action, reason=reason,
                                     role=role, at=now()))
    check(result.rowcount == 1, 409, "缺陷类别已变更，请刷新")
    return item
