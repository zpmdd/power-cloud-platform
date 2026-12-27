"""站内示意图相对标注的逐版记录。只保存本次变更前后实际读到的值。"""

import json

from domain import Problem, check


def initialize(db):
    db.execute("""
        CREATE TABLE IF NOT EXISTS assets_position_history(
            station TEXT NOT NULL, device TEXT NOT NULL, version INTEGER NOT NULL,
            snapshot TEXT NOT NULL, PRIMARY KEY(station, device, version),
            FOREIGN KEY(station, device) REFERENCES assets_positions(station, device))
    """)


def entry(before, after, role, reason):
    check(all(before[key] == after[key] for key in ("stationId", "id", "areaId"))
          and after["version"] == before["version"] + 1, 409, "标注版本或区域已变更，请刷新")
    old, new = before["position"], after["position"]
    if old != new:
        action = "clear" if new is None else "mark" if old is None else "move"
    elif before["locked"] != after["locked"]:
        action = "lock" if after["locked"] else "unlock"
    else:
        # 旧调用可原值保存，不能把版本递增误报为移动。
        action = "save"
    return dict(stationId=before["stationId"], deviceId=before["id"], deviceName=before["name"],
                areaId=before["areaId"], areaName=before["areaName"],
                beforeVersion=before["version"], version=after["version"],
                beforePosition=old, position=new, beforeLocked=before["locked"], locked=after["locked"],
                action=action, role=role, at=after["updatedAt"], reason=reason)


def append(db, before, after, role, reason):
    row = entry(before, after, role, reason)
    result = db.execute("""
        INSERT INTO assets_position_history(station,device,version,snapshot)
        VALUES(?,?,?,?) ON CONFLICT(station,device,version) DO NOTHING
    """, (row["stationId"], row["deviceId"], row["version"], json.dumps(row, ensure_ascii=False)))
    check(result.rowcount == 1, 409, "标注版本已变更，请刷新")


def history(db, sid, did):
    result = []
    for version, raw in db.execute("""
            SELECT version,snapshot FROM assets_position_history
            WHERE station=? AND device=? ORDER BY version DESC""", (sid, did)):
        try:
            row = json.loads(raw)
        except (ValueError, TypeError, RecursionError):
            raise Problem(409, "标注历史无法读取，请核对") from None
        check(isinstance(row, dict) and row.get("stationId") == sid and row.get("deviceId") == did
              and row.get("version") == version and row.get("beforeVersion") == version - 1,
              409, "标注历史与设备或版本不符，请核对")
        result.append(row)
    return result
