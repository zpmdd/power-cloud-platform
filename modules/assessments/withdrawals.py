"""单笔初登来源与原号留痕。退出依据仅从原笔历史读取。"""

import json

from domain import check, note, now, verify_version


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


def _block_reason(record, initial, manual, event, role):
    if event:
        return "该笔已撤回，仅可按原号查阅"
    if not manual:
        return "缺少可核的人工初登依据"
    if record["status"] != "pending":
        return "仅待处理的考核初登可撤回"
    if initial.get("hasSupplement") is not False or record.keys() & {"supplement", "original", "groupProgress"}:
        return "该笔有补充材料、原单或关联进度，请核对原记录"
    if record["version"] != 1 or len(record["history"]) != 1 or initial != initial_values(record):
        return "该笔已变更或与初登依据不符，请核对原记录"
    if role != "operator":
        return "仅运行员可撤回单笔考核误录"
    return None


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
    blocked = _block_reason(record, initial, manual, event, role)
    return dict(stationId=record["stationId"], recordId=record["id"], month=record["month"],
                active=event is None, source="manual" if manual else "unknown",
                registration=registration, initial=initial if manual else None, record=record, withdrawal=withdrawal,
                withdrawalCandidate=blocked is None, withdrawalBlockReason=blocked, supportsWithdrawal=True)


def verify_basis(view, body):
    check(body.keys() == {"stationId", "month", "recordId", "version", "reason", "confirmed"}
          and body["confirmed"] is True, 400, "请明确确认仅撤回所选一笔误录")
    check(all(body[key] == view[key] for key in ("stationId", "month", "recordId")),
          409, "所选电站、月份或考核记录已变化，请刷新核对")
    verify_version(body, view["record"]["version"])
    check(view["withdrawalCandidate"], 409, view["withdrawalBlockReason"])
    return note(body, "reason")


def save(db, view, role, body):
    reason = verify_basis(view, body)
    sid, rid, version = view["stationId"], view["recordId"], view["record"]["version"]
    # 与补登、确认竞争同一原笔版本。只推进版本，退出由独立历史事件标识。
    changed = db.execute(f"""
        UPDATE assessments_records r SET version=version+1
        WHERE stationId=? AND id=? AND month=? AND version=? AND status='pending' AND {ACTIVE}
          AND NOT EXISTS (SELECT 1 FROM assessments_supplements s
                          WHERE s.stationId=r.stationId AND s.recordId=r.id)""",
        (sid, rid, view["month"], version))
    check(changed.rowcount == 1, 409, "考核记录已变化，请刷新后重新核对")
    saved = db.execute("INSERT INTO assessments_history VALUES (?,?,?,'withdraw',?,?,?)",
                       (sid, rid, version + 1, role, now(), reason))
    check(saved.rowcount == 1, 409, "考核误录撤回依据未保存，请刷新核对")
