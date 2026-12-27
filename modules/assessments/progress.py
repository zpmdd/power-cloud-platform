"""虚构原单的整组进度。逐笔阶段仅供核对，不决定整组进度。"""

import json

from domain import check, now, report_snapshot


LABELS = {"pending": "待处理", "processing": "处理中", "confirmed": "已确认"}


def group_id(row, original):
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
        if original:
            if current is None:
                current = _current(db, sid, start, end)
            state = current.get(group_id(row, original))
            if state:
                row["groupProgress"] = state.copy()
    return current or {}


def matches(row, status):
    return "original" in row and row.get("groupProgress", {}).get("status", "unregistered") == status


def bases(rows, current, group_ids=None):
    """只投影整组核对依据。rows 须含所选组的全部原单成员。"""
    result = {}
    for row in rows:
        original = row.get("original")
        if not original:
            continue
        key = group_id(row, original)
        if group_ids is not None and key not in group_ids:
            continue
        if key not in result:
            state = current.get(key)
            result[key] = dict(groupId=key, stationId=row["stationId"], month=row["month"],
                               unit=original["unit"], reference=original.get("reference"),
                               progressVersion=state["version"] if state else 0,
                               groupProgress=state, members=[])
        result[key]["members"].append(dict(recordId=row["id"], version=row["version"], status=row["status"]))
    for group in result.values():
        group["members"].sort(key=lambda member: member["recordId"])
    return result


def read_bases(db, sid, start, end, group_ids, current=None):
    """按站和月份重取成员，不沿用单笔状态、奖惩类型或台账单位筛选。"""
    if not group_ids:
        return {}
    if current is None:
        current = _current(db, sid, start, end)
    rows = db.execute("""
            SELECT r.stationId, r.month, r.id, r.version, r.status, s.detail
            FROM assessments_records r JOIN assessments_supplements s
              ON s.stationId=r.stationId AND s.recordId=r.id
            WHERE r.stationId=? AND r.month BETWEEN ? AND ?""", (sid, start, end))
    records = (dict(row, original=json.loads(row["detail"]).get("original")) for row in rows)
    return bases(records, current, group_ids)


def save(db, record, status, version):
    original = record.get("supplement", {}).get("original")
    check(original, 400, "请先登记原单")
    check(isinstance(status, str) and status in LABELS, 400, "请选择整组考核状态")
    current = record.get("groupProgress")
    check(type(version) is int and version == (current["version"] if current else 0),
          409, "整组进度已变更，请刷新后核对")
    check(not current or current["status"] != status, 400, "请选择不同的整组进度")
    sid, month = record["stationId"], record["month"]
    key, at = group_id(record, original), now()
    if current:
        result = db.execute("""
            UPDATE assessments_progress SET status=?, version=version+1, at=?
            WHERE stationId=? AND id=? AND version=?""", (status, at, sid, key, version))
    else:
        result = db.execute("""
            INSERT INTO assessments_progress(stationId, id, month, status, version, at)
            VALUES (?, ?, ?, ?, 1, ?) ON CONFLICT(stationId, id) DO NOTHING""", (sid, key, month, status, at))
    check(result.rowcount == 1, 409, "整组进度已变更，请刷新后核对")
    return dict(id=key, status=status, version=version + 1, at=at)
