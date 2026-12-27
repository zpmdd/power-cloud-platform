"""按站点追加分类版本。报缺只读取当前版本，历史工单保留原分类名称。"""

from uuid import uuid4

from domain import STATIONS, check, devices, now, verify_version


_FIELDS = ("id", "name", "deviceType", "limitHours", "enabled", "version")
_ITEM = ", ".join(_FIELDS) + ", action"
_REVISION = _ITEM + ", reason, role, at"
_REMOVED = "remove"
# 先按本站、类别号定版。若在子查询里排除移出版本，旧版会重回现行目录。
_LATEST = """
    FROM defects_category_versions c
    WHERE stationId=? AND version=(
        SELECT MAX(version) FROM defects_category_versions
        WHERE stationId=c.stationId AND id=c.id)"""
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
    return [dict(row, enabled=bool(row["enabled"])) for row in db.execute(sql, params)]


def _latest(db, sid):
    return _snapshots(db, f"SELECT {_ITEM} {_LATEST} ORDER BY pc_order", (sid,))


def _listed(rows):
    return [{key: row[key] for key in _FIELDS} for row in rows if row["action"] != _REMOVED]


def current(db, sid):
    return _listed(_latest(db, sid))


def removed(db, sid, category_id=None):
    sql = f"SELECT {_REVISION} {_LATEST} AND c.action=?"
    params = (sid, _REMOVED)
    if category_id is not None:
        sql += " AND c.id=?"
        params += (category_id,)
    return _snapshots(db, sql + " ORDER BY pc_order", params)


def get(db, sid, category_id):
    rows = _snapshots(db, f"""
        SELECT {_ITEM} FROM defects_category_versions
        WHERE stationId=? AND id=? ORDER BY version DESC LIMIT 1""", (sid, category_id))
    check(rows, 404, "缺陷类别不存在")
    listed = _listed(rows)
    check(listed, 409, "该缺陷类别已移出目录，请刷新后重新选择")
    return listed[0]


def history(db, sid, category_id):
    snapshots = _snapshots(db, f"""
        SELECT {_REVISION} FROM defects_category_versions
        WHERE stationId=? AND id=? ORDER BY version""", (sid, category_id))
    check(snapshots, 404, "缺陷类别不存在")
    return snapshots


def _text(value, limit, label):
    check(isinstance(value, str) and 1 <= len(value.strip()) <= limit,
          400, f"{label}须填写 1 至 {limit} 个字符")
    return value.strip()


def _append(db, sid, role, fields):
    revision = dict(fields, role=role, at=now())
    result = db.execute(_INSERT, dict(revision, stationId=sid))
    check(result.rowcount == 1, 409, "缺陷类别已变更，请刷新")
    return revision


def _removal_fields(sid, category_id, item, body):
    check(body.keys() == {*_FIELDS, "stationId", "confirmed", "reason"} and body["confirmed"] is True,
          400, "请核对本站类别完整版本并确认移出目录")
    verify_version(body, item["version"])
    check(type(body["enabled"]) is bool and type(body["limitHours"]) is int,
          400, "请核对类别启用状态和消缺时限")
    # 同一初始编号可出现在不同站。确认内容只用于核对，新版沿用本站原值。
    check(body["stationId"] == sid and item["id"] == category_id
          and all(body[key] == item[key] for key in _FIELDS),
          409, "电站或缺陷类别已变更，请刷新后重新确认")
    return dict(item, enabled=False, version=item["version"] + 1, action=_REMOVED,
                reason=_text(body["reason"], 1000, "移出原因"))


def remove(db, sid, category_id, role, body):
    check(role == "operator", 403, "仅运行员可维护缺陷类别")
    item = get(db, sid, category_id)
    return _append(db, sid, role, _removal_fields(sid, category_id, item, body))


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

    # 同名检查包含停用及已移出的类别。
    duplicate = any(c["id"] != category_id and c["deviceType"] == item["deviceType"]
                    and c["name"].casefold() == item["name"].casefold() for c in _latest(db, sid))
    check(not duplicate, 409, "该设备类型已有同名类别，请检查现行目录及移出记录")
    _append(db, sid, role, dict(item, action=action, reason=reason))
    return item
