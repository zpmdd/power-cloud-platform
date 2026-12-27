"""虚构厂站台账归属。仅登记本站已有设备，不改动设备属性、模型或图面位置。"""

import json
import re
import unicodedata

from domain import check, now, verify_version

from . import plant_lines
from .register import _text


def initialize(db):
    db.execute("""
        CREATE TABLE IF NOT EXISTS assets_plant_assignments(
            station TEXT NOT NULL, device TEXT NOT NULL, version INTEGER NOT NULL,
            data TEXT NOT NULL, role TEXT NOT NULL, at TEXT NOT NULL,
            PRIMARY KEY(station, device, version),
            FOREIGN KEY(station, device) REFERENCES assets_positions(station, device))
    """)


def latest(db, sid):
    rows = db.execute("""
        SELECT device, version, data FROM assets_plant_assignments AS r
        WHERE station=? AND version=(SELECT MAX(v.version) FROM assets_plant_assignments AS v
            WHERE v.station=r.station AND v.device=r.device)
    """, (sid,))
    return {device: _current(version, json.loads(data)) for device, version, data in rows}


def _current(version, data):
    # 初版存的是目标本身，新增记录才有前后值。只有明确的解除记录可以是正版本空目标。
    check(isinstance(data, dict) and version > 0, 409, "设备归属记录不完整，请核对")
    if data.get("action") == "release":
        check(version > 1 and data.get("beforeVersion") == version - 1 and "target" in data
              and data["target"] is None and target(data.get("beforeTarget")) == data["beforeTarget"],
              409, "设备归属解除记录不完整，请核对")
        return dict(version=version, target=None, released=True)
    value = data.get("target") if data.get("action") == "assign" else data
    check(target(value) == value, 409, "设备归属路径不完整，请核对")
    return dict(version=version, target=value)


def _entry(sid, did, version, data, role, at):
    current = _current(version, data)
    fields = data if "action" in data else dict(action="assign")
    return dict(fields, **current, stationId=sid, deviceId=did, role=role, at=at)


def history(db, sid, did):
    rows = db.execute("""
        SELECT version, data, role, at FROM assets_plant_assignments
        WHERE station=? AND device=? ORDER BY version DESC
    """, (sid, did))
    return [_entry(sid, did, version, json.loads(data), role, at) for version, data, role, at in rows]


def target(value):
    fields = {"primary": {"voltageKv"}, "auxiliary": set(), "secondary": set(),
              "collector": {"lineName", "arrayName"}, "outgoing": {"lineName"}}
    check(isinstance(value, dict) and isinstance(value.get("kind"), str), 400, "请选择设备归属")
    kind = value["kind"]
    check(kind in fields and value.keys() == fields[kind] | {"kind"}, 400, "请核对归属字段")
    if kind == "primary":
        voltage = value["voltageKv"]
        check(isinstance(voltage, str) and re.fullmatch(r"(?:0|[1-9][0-9]{0,3})(?:\.[0-9]{1,3})?", voltage)
              and float(voltage) > 0, 400, "电压等级须为正数，最多四位整数和三位小数")
        return dict(kind=kind, voltageKv=voltage.rstrip("0").rstrip(".") if "." in voltage else voltage)
    for key in fields[kind]:
        name = value[key]
        check(isinstance(name, str) and name == name.strip() and 1 <= len(name) <= 40
              and not any(unicodedata.category(c).startswith("C") for c in name),
              400, "请填写不超过 40 字的虚构线路名或方阵名")
    return value


def _context(dev, items, updated):
    before = dev["plantAssignment"]["target"]
    values = dict(deviceName=dev["name"], areaId=dev["areaId"], areaName=dev["areaName"],
                  areaPath=dev["areaPath"], beforeVersion=dev["plantAssignment"]["version"], beforeTarget=before)
    if before is None:
        return values
    # 分支比较完整路径，整条集电线路的成员则来自同线的全部方阵。
    count = sum(item["plantAssignment"]["target"] == before for item in items.values())
    values.update(branchMembers=count, branchRemaining=count - 1)
    if before["kind"] in ("collector", "outgoing"):
        key = before["kind"], before["lineName"]
        members = sum(line == key for line in plant_lines._line_keys(items))
        same_line = updated and (updated["kind"], updated.get("lineName")) == key
        values.update(lineMembers=members, lineRemaining=members if same_line else members - 1)
    return values


def impact(dev, items):
    current = dev["plantAssignment"]
    check(current["version"] > 0 and current["target"] is not None,
          409, "设备当前没有可解除的厂站归属")
    expected = dict(stationId=dev["stationId"], deviceId=dev["id"], **_context(dev, items, None))
    return dict(version=current["version"], expected=expected)


def save(db, dev, body, role, items):
    check(role == "operator", 403, "仅本站运行员可登记设备归属")
    check(isinstance(body, dict) and body.get("confirmed") is True, 400, "请核对设备并确认虚构归属")
    current = dev["plantAssignment"]
    verify_version(body, current["version"])
    if body.get("action") == "release":
        check(body.keys() == {"action", "version", "expected", "confirmed", "reason"}
              and isinstance(body["expected"], dict), 400, "请核对原设备、归属及解除去向")
        reason = _text(body["reason"], "解除原因", 200, required=True)
        expected = impact(dev, items)["expected"]
        check(json.dumps(body["expected"], sort_keys=True) == json.dumps(expected, sort_keys=True),
              409, "设备、原归属或成员已变化，请刷新后重新确认")
        data = dict(expected, action="release", target=None, reason=reason)
    else:
        check(body.keys() == {"version", "target", "confirmed"}, 400, "请选择并确认设备归属")
        updated = target(body["target"])
        check(updated != current["target"], 400, "设备归属未修改")
        data = dict(_context(dev, items, updated), action="assign", target=updated)
    version = current["version"] + 1
    at = now()
    result = db.execute("""
        INSERT INTO assets_plant_assignments(station, device, version, data, role, at)
        VALUES(?,?,?,?,?,?) ON CONFLICT DO NOTHING
    """, (dev["stationId"], dev["id"], version, json.dumps(data, ensure_ascii=False), role, at))
    check(result.rowcount == 1, 409, "设备归属已变更，请刷新核对")
    return _entry(dev["stationId"], dev["id"], version, data, role, at)
