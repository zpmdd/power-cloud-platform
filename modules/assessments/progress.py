"""虚构原单的整组进度。逐笔阶段仅供核对，不决定整组进度。"""

import json

from domain import check, note, now, report_snapshot

from . import withdrawals


LABELS = {"pending": "待处理", "processing": "处理中", "confirmed": "已确认"}


def group_id(row, original):
    if not isinstance(original, dict) or not original.get("unit"):
        return None
    ref = original.get("reference")
    return report_snapshot([row["stationId"], row["month"], original["unit"], ref,
                            None if ref else row["id"]])


def _current(db, sid, start, end):
    return {row["id"]: dict(row) for row in db.execute("""
            SELECT id, status, version, at FROM assessments_progress
            WHERE stationId=? AND month BETWEEN ? AND ?""", (sid, start, end))}


def include(db, sid, start, end, rows):
    current = None
    for row in rows:
        original = row.get("original") or row.get("supplement", {}).get("original")
        key = group_id(row, original)
        if key:
            if current is None:
                current = _current(db, sid, start, end)
            state = current.get(key)
            if state:
                row["groupProgress"] = state.copy()
    return current or {}


def matches(row, status):
    return "original" in row and row.get("groupProgress", {}).get("status", "unregistered") == status


def bases(rows, current, group_ids=None, *, source_check=None):
    """只投影整组核对依据。rows 须含所选组的全部原单成员。"""
    result = {}
    for row in rows:
        original = row.get("original")
        key = group_id(row, original)
        if not key or (group_ids is not None and key not in group_ids):
            continue
        if key not in result:
            state = current.get(key)
            result[key] = dict(groupId=key, stationId=row["stationId"], month=row["month"],
                               unit=original["unit"], reference=original.get("reference"),
                               progressVersion=state["version"] if state else 0,
                               groupProgress=state, members=[])
        group = result[key]
        if source_check is not None:
            group["sourceComplete"] = group.get("sourceComplete", True) and source_check(original)
        group["members"].append(dict(recordId=row["id"], version=row["version"], status=row["status"]))
    for group in result.values():
        group["members"].sort(key=lambda member: member["recordId"])
    return result


def read_bases(db, sid, start, end, group_ids, current=None, *, source_check=None):
    """按站和月份重取成员，不沿用单笔状态、奖惩类型或台账单位筛选。"""
    if not group_ids:
        return {}
    if current is None:
        current = _current(db, sid, start, end)
    rows = db.execute(f"""
            SELECT r.stationId, r.month, r.id, r.version, r.status, s.detail
            FROM assessments_records r JOIN assessments_supplements s
              ON s.stationId=r.stationId AND s.recordId=r.id
            WHERE r.stationId=? AND r.month BETWEEN ? AND ? AND {withdrawals.ACTIVE}""", (sid, start, end))
    records = (dict(row, original=json.loads(row["detail"]).get("original")) for row in rows)
    return bases(records, current, group_ids, source_check=source_check)


def block_reason(group):
    members = group["members"]
    if not group.get("sourceComplete") or not members or any(
            not member["recordId"] or type(member["version"]) is not int or member["version"] < 1
            or member["status"] not in ("pending", "confirmed") for member in members):
        return "原单或成员依据不完整，请逐笔核对"
    if len({member["status"] for member in members}) != 1:
        return "本组含不同处理阶段的记录，请先逐笔核对"
    state = group["groupProgress"]
    if state and (state["id"] != group["groupId"] or state["status"] not in LABELS
                  or type(state["version"]) is not int or state["version"] < 1 or not state["at"]):
        return "原进度依据不完整，请核对"
    return None


def verify_basis(group, body):
    check(body.keys() == {"stationId", "month", "groupId", "members", "progressVersion",
                          "groupStatus", "reason", "confirmed"} and body["confirmed"] is True,
          400, "请核对并确认整组进度和全部成员")
    check(all(body[field] == group[field] for field in ("stationId", "month", "groupId"))
          and type(body["progressVersion"]) is int and body["progressVersion"] == group["progressVersion"],
          409, "所选原单组或进度版本已变化，请刷新核对")
    check(body["members"] == group["members"] and all(type(m["version"]) is int for m in body["members"]),
          409, "请重新核对整组成员、版本和处理阶段，不能只提交筛选行")


def history(db, group):
    rows = db.execute("""
        SELECT version, detail FROM assessments_progress_history
        WHERE stationId=? AND month=? AND id=? ORDER BY version""",
        (group["stationId"], group["month"], group["groupId"]))
    return history_view(group, [dict(version=version, **json.loads(detail)) for version, detail in rows])


def history_view(group, entries):
    # 旧库只有当前进度，首次留版之前的过程无法从当前值推断。
    complete = (len(entries) == group["progressVersion"]
                and all(entry["version"] == entry["after"]["version"] == i + 1
                        and entry["before"] == (entries[i - 1]["after"] if i else None)
                        for i, entry in enumerate(entries))
                and (entries[-1]["after"] if entries else None) == group["groupProgress"])
    return dict(stationId=group["stationId"], month=group["month"], groupId=group["groupId"],
                groupProgress=group["groupProgress"], progressVersion=group["progressVersion"],
                history=entries, historyComplete=complete)


def save(db, group, role, body, *, initial=False):
    check(role == "operator", 403, "仅运行员可登记整组进度")
    blocked = block_reason(group)
    check(not blocked, 409, blocked)
    current = group["groupProgress"]
    if initial:
        check(not current and len(group["members"]) == 1, 409, "请先核对完整原单组再登记进度")
        reason = note(body)
    else:
        verify_basis(group, body)
        reason = note(body, "reason")
    status = body["groupStatus"]
    check(isinstance(status, str) and status in LABELS, 400, "请选择整组考核状态")
    check(not current or current["status"] != status, 400, "请选择不同的整组进度")
    sid, month, key = group["stationId"], group["month"], group["groupId"]
    version, at = group["progressVersion"], now()
    if current:
        result = db.execute("""
            UPDATE assessments_progress SET status=?, version=version+1, at=?
            WHERE stationId=? AND id=? AND month=? AND version=?""", (status, at, sid, key, month, version))
    else:
        result = db.execute("""
            INSERT INTO assessments_progress(stationId, id, month, status, version, at)
            VALUES (?, ?, ?, ?, 1, ?) ON CONFLICT(stationId, id) DO NOTHING""", (sid, key, month, status, at))
    check(result.rowcount == 1, 409, "整组进度已变更，请刷新后核对")
    saved = dict(id=key, status=status, version=version + 1, at=at)
    entry = dict(before=current, after=saved, members=group["members"], role=role, at=at,
                 reason=reason, source="registration" if initial else "group")
    inserted = db.execute("""
        INSERT INTO assessments_progress_history(stationId, id, month, version, detail)
        VALUES (?, ?, ?, ?, ?)""", (sid, key, month, version + 1, json.dumps(entry, ensure_ascii=False)))
    check(inserted.rowcount == 1, 409, "整组进度留版未完成，请刷新核对")
    return saved
