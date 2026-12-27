"""独立误报的撤回依据。原单及历史按号保留，有效业务共用同一筛选。"""

import json

from domain import Problem, check


# d 是缺陷原单。撤回是终止办理的事件，不给原来的消缺状态增加统计桶。
ACTIVE = """NOT EXISTS (
    SELECT 1 FROM defects_history wd
    WHERE wd.stationId=d.stationId AND wd.defectId=d.id AND wd.action='withdraw')"""
_INCOMPLETE = "撤回记录与原单不一致，请核对原始记录"


def initialize(db):
    db.execute("""
        CREATE TABLE IF NOT EXISTS defects_report_withdrawals (
            stationId TEXT NOT NULL, defectId TEXT NOT NULL, version INTEGER NOT NULL,
            snapshot TEXT NOT NULL,
            PRIMARY KEY (stationId, defectId),
            FOREIGN KEY (stationId, defectId, version)
                REFERENCES defects_history(stationId, defectId, version))""")


def lock_active(db, sid, did):
    """办理与首次建立交换引用均先串行取原单，锁内复核有效版本。历史回读不经过这里。"""
    if not db.in_transaction:
        db.begin_write()
    check("defects_records" in db.tables(), 404, "缺陷不存在")
    row = db.execute("""
        SELECT stationId,id,version FROM defects_records WHERE stationId=? AND id=? FOR UPDATE""",
        (sid, did)).fetchone()
    check(row and row[0] == sid and row[1] == did, 404, "缺陷不存在")
    check(db.execute(f"""
        SELECT 1 FROM defects_records d
        WHERE d.stationId=? AND d.id=? AND d.version=? AND {ACTIVE}""",
        (sid, did, row[2])).fetchone(), 409, "缺陷已撤回或版本已变化，请刷新核对")
    return row[2]


def candidates(db, sid, items, correctable):
    """先由订正共用逻辑核对完整的处理前履历，再排除样例、派生来源和任意版交换引用。"""
    allowed = set(correctable)
    pending = [item for item in items if item["id"] in allowed and item["id"]
               and not item["id"].startswith("demo-") and not item["result"]
               and item["deviceName"] and item["deviceType"] and item["categoryName"] and item["level"]]
    if not pending or not {"imagery_cases", "exchange_messages", "exchange_events"} <= db.tables():
        return []
    result = []
    for start in range(0, len(pending), 128):
        batch = pending[start:start + 128]
        marks = ",".join("?" for _ in batch)
        rows = db.execute(f"""
            SELECT d.id,d.version FROM defects_records d
            WHERE d.stationId=? AND d.id IN ({marks}) AND d.status='reported' AND {ACTIVE}
              AND NOT EXISTS (SELECT 1 FROM defects_history h
                  WHERE h.stationId=d.stationId AND h.defectId=d.id AND h.version>d.version)
              AND NOT EXISTS (SELECT 1 FROM imagery_cases i
                  WHERE i.stationId=d.stationId AND i.defectId=d.id)
              AND NOT EXISTS (SELECT 1 FROM exchange_messages m
                  WHERE m.stationId=d.stationId AND m.defectId=d.id)
              AND NOT EXISTS (SELECT 1 FROM exchange_events e
                  WHERE e.stationId=d.stationId AND e.kind='defect' AND e.recordId=d.id)""",
            (sid, *(item["id"] for item in batch)))
        versions = dict(rows)
        result.extend(item["id"] for item in batch if versions.get(item["id"]) == item["version"])
    return result


def save(db, item, version):
    # 各版历史、照片留在原表。前值仅冻结撤回前最后一版单据字段。
    before = {key: value for key, value in item.items() if key != "history"}
    db.execute("""
        INSERT INTO defects_report_withdrawals (stationId,defectId,version,snapshot)
        VALUES (?,?,?,?)""", (item["stationId"], item["id"], version, json.dumps(before, ensure_ascii=False)))


def summary(event):
    return dict(version=event["version"], previousVersion=event["version"] - 1,
                role=event["role"], at=event["at"], reason=event["note"])


def _before(raw, sid, did, version):
    try:
        data = json.loads(raw)
    except (ValueError, TypeError, RecursionError):
        raise Problem(409, _INCOMPLETE) from None
    check(isinstance(data, dict) and data.get("stationId") == sid and data.get("id") == did
          and data.get("version") == version - 1 and data.get("status") == "reported", 409, _INCOMPLETE)
    return data


def attach(db, item):
    if not item["history"] or item["history"][-1]["action"] != "withdraw":
        return
    event = item["history"][-1]
    key = item["stationId"], item["id"], item["version"]
    row = db.execute("""
        SELECT snapshot FROM defects_report_withdrawals
        WHERE stationId=? AND defectId=? AND version=?""", key).fetchone()
    check(row and event["version"] == item["version"], 409, _INCOMPLETE)
    event["before"] = _before(row[0], *key)
    item["withdrawal"] = summary(event)


def listing(db, sid, did):
    rows = db.execute("""
        SELECT d.id,h.version,h.role,h.at,h.note,w.snapshot
        FROM defects_records d JOIN defects_history h
          ON h.stationId=d.stationId AND h.defectId=d.id AND h.version=d.version
        LEFT JOIN defects_report_withdrawals w
          ON w.stationId=h.stationId AND w.defectId=h.defectId AND w.version=h.version
        WHERE d.stationId=? AND h.action='withdraw' AND (? IS NULL OR d.id=?)
        ORDER BY h.at DESC,d.id""", (sid, did, did))
    return [dict(_before(row["snapshot"], sid, row["id"], row["version"]),
                 version=row["version"], withdrawal=summary(row)) for row in rows]
