"""虚构原单的整组进度。单笔确认、金额和原件均不参与判定。"""

from domain import check, now, report_snapshot


LABELS = {"pending": "待处理", "processing": "处理中", "confirmed": "已确认"}


def group_id(row, original):
    ref = original.get("reference")
    return report_snapshot([row["stationId"], row["month"], original["unit"], ref,
                            None if ref else row["id"]])


def include(db, sid, start, end, rows):
    groups = {}
    for row in rows:
        original = row.get("original") or row.get("supplement", {}).get("original")
        if original:
            groups.setdefault(group_id(row, original), []).append(row)
    if not groups:
        return
    for progress in db.execute("""
            SELECT id, status, version, at FROM assessments_progress
            WHERE stationId=? AND month BETWEEN ? AND ?""", (sid, start, end)):
        for row in groups.get(progress["id"], ()):
            row["groupProgress"] = dict(progress)


def matches(row, status):
    return "original" in row and row.get("groupProgress", {}).get("status", "unregistered") == status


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
