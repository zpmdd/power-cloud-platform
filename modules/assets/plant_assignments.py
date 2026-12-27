"""虚构厂站台账归属。仅登记本站已有设备，不改动设备属性、模型或图面位置。"""

import json
import re
import unicodedata

from domain import check, now, verify_version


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
    return {device: dict(version=version, target=json.loads(data)) for device, version, data in rows}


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


def save(db, dev, body, role):
    check(role == "operator", 403, "仅本站运行员可登记设备归属")
    check(body.keys() == {"version", "target", "confirmed"} and body["confirmed"] is True,
          400, "请核对设备并确认虚构归属")
    current = dev["plantAssignment"]
    verify_version(body, current["version"])
    updated = target(body["target"])
    check(updated != current["target"], 400, "设备归属未修改")
    result = db.execute("""
        INSERT INTO assets_plant_assignments(station, device, version, data, role, at)
        VALUES(?,?,?,?,?,?) ON CONFLICT DO NOTHING
    """, (dev["stationId"], dev["id"], current["version"] + 1,
          json.dumps(updated, ensure_ascii=False), role, now()))
    check(result.rowcount == 1, 409, "设备归属已变更，请刷新核对")
