"""接入目录单台设备的已知影响，仅供查阅。"""
import json

from domain import Problem, check, devices, station_allowed
from modules import ACTOR_MODULES, REGISTRY, defects, standards

from . import _AREAS, device_references, plant_assignments
from .register import _text, storage_key


def _registration(device, version, raw):
    message = "接入设备与当前登记资料未能核对，请刷新台账"
    try:
        row = json.loads(raw)
        check(isinstance(row, dict), 409, message)
        code = _text(row.get("assetCode"), "资产编号", 64, required=True)
    except (TypeError, ValueError, RecursionError, Problem):
        raise Problem(409, message) from None
    check(row.get("stationId") == device["stationId"] and row.get("id") == device["id"]
          and type(row.get("version")) is int and row["version"] == version and version > 0
          and row["assetCode"] == code, 409, message)
    operating = row.get("operating", {"runState": "未登记"})
    check(isinstance(operating, dict) and operating.get("runState") in ("未登记", "在运", "停运", "检修"),
          409, "运行资料未能核对，请刷新台账")
    return dict(source="connected", stationId=device["stationId"], deviceId=device["id"],
                deviceName=device["name"], assetCode=code, registerVersion=version,
                runState=operating["runState"], readOnly=True, retirementSupported=False)


def _position(sid, row):
    if row:
        area, version, marked, locked = row
        known = area == sid or any(area == f"{sid}-{code}" for code, _, _ in _AREAS)
        if (known and type(version) is int and version > 0 and marked in (0, 1)
                and locked in (0, 1) and (marked or not locked)):
            return dict(coverage="direct", areaId=area, version=version, marked=bool(marked), locked=bool(locked))
    return dict(coverage="unverified")


def _position_record(row):
    if row is None:
        return dict(coverage="direct", present=False, version=0)
    if type(row[0]) is int and row[0] > 0:
        return dict(coverage="direct", present=True, version=row[0])
    return dict(coverage="unverified")


def _assignment(row):
    if row is None:
        return dict(coverage="direct", version=0, state="unassigned")
    version, raw = row
    if type(version) is not int or version < 1:
        return dict(coverage="unverified")
    try:
        current = plant_assignments._current(version, json.loads(raw))
    except (Problem, TypeError, ValueError, RecursionError):
        return dict(coverage="unverified")
    if current.get("released"):
        return dict(coverage="direct", version=version, state="released")
    return dict(coverage="direct", version=version, state="assigned", kind=current["target"]["kind"])


def _asset_facts(db, sid, did):
    tables = db.tables()
    facts = {key: dict(coverage="unverified") for key in (
        "position", "positionRecord", "plantAssignment", "components")}
    # 只读该设备的标注状态和独立资料版次，不取坐标或其他设备的档案。
    if "assets_positions" in tables:
        row = db.execute("""
            SELECT area, version, CASE WHEN x IS NULL AND y IS NULL THEN 0
                WHEN x IS NOT NULL AND y IS NOT NULL THEN 1 END, locked
            FROM assets_positions WHERE station=? AND device=?""", (sid, did)).fetchone()
        facts["position"] = _position(sid, row)
    if "assets_position_records" in tables:
        row = db.execute("""
            SELECT version FROM assets_position_records
            WHERE station=? AND device=? ORDER BY version DESC LIMIT 1""", (sid, did)).fetchone()
        facts["positionRecord"] = _position_record(row)
    if "assets_plant_assignments" in tables:
        row = db.execute("""
            SELECT version, data FROM assets_plant_assignments
            WHERE station=? AND device=? ORDER BY version DESC LIMIT 1""", (sid, did)).fetchone()
        facts["plantAssignment"] = _assignment(row)
    if "assets_components" in tables:
        count, = db.execute("SELECT COUNT(*) FROM assets_components WHERE station=? AND device=?", (sid, did)).fetchone()
        facts["components"] = dict(coverage="direct", count=count)
    return facts


def read(db, sid, did, role):
    check(station_allowed(db, role, sid), 403, "无该站权限")
    device = next((d for d in devices(sid) if d["id"] == did), None)
    check(device, 404, "本站没有该接入设备")
    row = db.execute("""
        SELECT version, code_key, data FROM assets_register
        WHERE station=? AND device=? AND active=1""", (sid, did)).fetchone()
    check(row, 404, "本站没有该设备登记资料")
    result = _registration(device, row["version"], row["data"])
    check(storage_key(db, result["assetCode"]) == row["code_key"], 409, "资产编号与登记记录不符，请核对")
    result.update(_asset_facts(db, sid, did))

    # 这些清单、留存和版本均沿用已核对的本站 GET 范围。登记入口不具备演练的身份上下文。
    visible = {key for key, module in (("defects", defects), ("standards", standards))
               if REGISTRY.get(key) is module and key not in ACTOR_MODULES}
    if "tasks" not in REGISTRY:  # 站内任务及其留存由原站点路由直接读取。
        visible.add("tasks")
    result.update(device_references.read(db, sid, did, role, visible=visible))
    return result
