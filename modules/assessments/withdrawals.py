"""单笔初登来源与原号留痕。退出依据仅从原笔历史读取。"""

import json

from domain import check


# r 为考核原笔。终止事件不改变原有的奖惩阶段与计数分类。
ACTIVE = """NOT EXISTS (SELECT 1 FROM assessments_history w
            WHERE w.stationId=r.stationId AND w.recordId=r.id AND w.action='withdraw')"""


def initialize(db):
    db.execute("""
        CREATE TABLE IF NOT EXISTS assessments_manual_entries (
            stationId TEXT NOT NULL, recordId TEXT NOT NULL, version INTEGER NOT NULL,
            snapshot TEXT NOT NULL, PRIMARY KEY(stationId, recordId),
            FOREIGN KEY(stationId, recordId, version)
                REFERENCES assessments_history(stationId, recordId, version))""")


def initial_values(record):
    # 保留登记时的台账原值及是否随附材料，原件和附图仍只在原材料表留存。
    values = {k: v for k, v in record.items() if k not in ("notice", "history", "supplement", "groupProgress")}
    return dict(values, hasSupplement="supplement" in record)


def remember(db, record):
    saved = db.execute("""
        INSERT INTO assessments_manual_entries(stationId, recordId, version, snapshot)
        VALUES (?, ?, 1, ?)""", (record["stationId"], record["id"],
                                 json.dumps(initial_values(record), ensure_ascii=False)))
    check(saved.rowcount == 1, 409, "人工登记依据未保存，请刷新核对")


def read(db, record, role):
    row = db.execute("""
        SELECT snapshot FROM assessments_manual_entries
        WHERE stationId=? AND recordId=? AND version=1""", (record["stationId"], record["id"])).fetchone()
    return trace(record, json.loads(row[0]) if row else None, role)


def exit_event(history):
    return next((e for e in history if e["action"] == "withdraw"), None)


def trace(record, initial, role):
    history = record["history"]
    registration = next((e for e in history if e["version"] == 1 and e["action"] == "register"), None)
    event = exit_event(history)
    withdrawal = (dict(version=event["version"], reason=event["note"], role=event["role"], at=event["at"])
                  if event else None)
    manual = (isinstance(initial, dict) and registration is not None and registration["role"] == "operator"
              and registration["at"] == record["registeredAt"] and bool(registration["note"].strip())
              and initial.get("version") == 1 and initial.get("status") == "pending"
              and all(initial.get(k) == record[k] for k in ("stationId", "id", "month", "registeredAt")))
    candidate = (manual and role == "operator" and event is None and len(history) == 1
                 and initial.get("hasSupplement") is False
                 and record.keys().isdisjoint({"supplement", "original", "groupProgress"})
                 and initial == initial_values(record))
    return dict(stationId=record["stationId"], recordId=record["id"], month=record["month"],
                active=event is None, source="manual" if manual else "unknown",
                registration=registration, initial=initial if manual else None, record=record, withdrawal=withdrawal,
                withdrawalCandidate=candidate, supportsWithdrawal=False)
