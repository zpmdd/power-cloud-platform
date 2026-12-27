"""本机虚构设备资料。经纬度不参与站内示意图标注，投运登记不改变设备现态。"""

import re

from domain import check, now, verify_version


def initialize(db):
    db.execute("""
        CREATE TABLE IF NOT EXISTS assets_position_records(
            station TEXT NOT NULL, device TEXT NOT NULL, version INTEGER NOT NULL,
            position_version INTEGER NOT NULL, longitude TEXT, latitude TEXT,
            operation TEXT, role TEXT NOT NULL, at TEXT NOT NULL,
            PRIMARY KEY(station, device, version),
            FOREIGN KEY(station, device) REFERENCES assets_positions(station, device),
            CHECK((longitude IS NULL AND latitude IS NULL) OR
                  (longitude IS NOT NULL AND latitude IS NOT NULL)))
    """)


def latest(db, sid):
    rows = db.execute("""
        SELECT device, version, longitude, latitude, operation
        FROM assets_position_records AS r
        WHERE station=? AND version=(SELECT MAX(v.version) FROM assets_position_records AS v
            WHERE v.station=r.station AND v.device=r.device)
    """, (sid,))
    return {device: dict(version=version, longitude=longitude, latitude=latitude, operation=operation)
            for device, version, longitude, latitude, operation in rows}


def _degree(value, limit):
    # 保留人工填写的小数位，避免浮点回读时改变输入。
    return (isinstance(value, str) and re.fullmatch(r"-?[0-9]{1,3}(?:\.[0-9]{1,6})?", value)
            and abs(float(value)) <= limit)


def next_record(previous, body):
    check(body.get("confirmed") is True, 400, "请确认仅登记本机虚构资料")
    check(type(body.get("recordVersion")) is int and body["recordVersion"] == previous["version"],
          409, "设备资料已变更，请刷新核对")
    fields = body.keys() - {"version", "recordVersion", "confirmed"}
    if fields == {"longitude", "latitude"}:
        check(_degree(body["longitude"], 180) and _degree(body["latitude"], 90),
              400, "请核对虚构经度和纬度的范围及小数位")
    else:
        check(fields == {"operation"} and body["operation"] in ("在运", "未投运"), 400, "请核对投运状态")
    check(any(previous[key] != body[key] for key in fields), 400, "资料未修改")
    return {**previous, **{key: body[key] for key in fields}, "version": previous["version"] + 1}


def save(db, dev, body, role):
    verify_version(body, dev["version"])
    check(not dev["locked"], 409, "请先解锁位置")
    updated = next_record(dev["positionRecord"], body)
    inserted = db.execute("""
        INSERT INTO assets_position_records(
            station, device, version, position_version, longitude, latitude, operation, role, at)
        SELECT station, device, ?, version, ?, ?, ?, ?, ? FROM assets_positions
        WHERE station=? AND device=? AND version=? AND locked=0
        ON CONFLICT DO NOTHING
    """, (updated["version"], updated["longitude"], updated["latitude"], updated["operation"],
          role, now(), dev["stationId"], dev["id"], dev["version"]))
    check(inserted.rowcount == 1, 409, "位置或设备资料已变更，请刷新核对")
