"""月检复核记录只追加。原月检报告、检查结果和填报统计保持不变。"""
import re

from domain import check, now, report_snapshot, verify_version


# 操作角色、操作前状态、操作后状态
_RULES = {
    "return": ("reviewer", "pending", "returned"),
    "supplement": ("operator", "returned", "pending"),
    "confirm": ("reviewer", "pending", "confirmed"),
}


def initialize(db):
    db.execute("""
        CREATE TABLE IF NOT EXISTS checklists_reviews(
            stationId TEXT NOT NULL, reportId TEXT NOT NULL, version INTEGER NOT NULL,
            reportVersion INTEGER NOT NULL, sourceDigest TEXT NOT NULL, requestId TEXT NOT NULL,
            action TEXT NOT NULL, role TEXT NOT NULL, note TEXT NOT NULL, at TEXT NOT NULL,
            PRIMARY KEY(stationId,reportId,version), UNIQUE(stationId,reportId,requestId),
            FOREIGN KEY(stationId,reportId) REFERENCES checklists_reports(stationId,id))""")


def latest(db, sid):
    """列表只取每份月检的末次操作，不逐份读取历史或意见。"""
    rows = db.execute("""
        SELECT r.reportId,r.version,r.action,r.role,r.reportVersion,r.sourceDigest
        FROM checklists_reviews AS r JOIN (
            SELECT stationId,reportId,MAX(version) AS version FROM checklists_reviews
            WHERE stationId=? GROUP BY stationId,reportId
        ) latest ON latest.stationId=r.stationId AND latest.reportId=r.reportId AND latest.version=r.version""", (sid,))
    return {row["reportId"]: row for row in rows}


def describe(db, report, last_by_id=None):
    if report["status"] != "submitted":
        return report
    if last_by_id is not None:
        last = last_by_id.get(report["id"])
    else:
        last = db.execute("""
            SELECT version,action,role,reportVersion,sourceDigest FROM checklists_reviews
            WHERE stationId=? AND reportId=? ORDER BY version DESC LIMIT 1""",
            (report["stationId"], report["id"])).fetchone()
    digest = report_snapshot(report)
    if not last:
        report["review"] = dict(version=0, status="pending", sourceDigest=digest)
    elif (last["reportVersion"] == report["version"] and last["sourceDigest"] == digest
          and type(last["version"]) is int and last["version"] > 0
          and last["action"] in _RULES and last["role"] == _RULES[last["action"]][0]
          and (last["version"] % 2 == 0) == (last["action"] == "supplement")):
        report["review"] = dict(version=last["version"], status=_RULES[last["action"]][2],
                                sourceDigest=digest)
    else:
        # 原件或末次操作异常时不推断阶段。原表仍可独立查看、导出。
        report["review"] = None
    return report


def _timeline(db, report):
    check(report["status"] == "submitted", 409, "请先提交月检报告")
    sid, key = report["stationId"], report["id"]
    digest = report_snapshot(report)
    rows = db.execute("""SELECT * FROM checklists_reviews
                         WHERE stationId=? AND reportId=? ORDER BY version""", (sid, key))
    history = []
    status = "pending"
    for row in rows:
        rule = _RULES.get(row["action"])
        check(rule and rule[:2] == (row["role"], status) and row["version"] == len(history) + 1
              and row["reportVersion"] == report["version"] and row["sourceDigest"] == digest,
              409, "月检复核记录与原报告或前序操作不一致，请核对")
        status = rule[2]
        entry = {field: row[field] for field in ("requestId", "version", "action", "role", "note", "at")}
        history.append(dict(entry, status=status))
    return dict(stationId=sid, reportId=key, reportVersion=report["version"], project=report["project"],
                month=report["month"], sourceDigest=digest, status=status, version=len(history), history=history)


def _validate(body, role):
    check(role in ("reviewer", "operator"), 403, "无月检复核写入权限")
    check(isinstance(body, dict) and body.keys() == {
        "reportVersion", "sourceDigest", "version", "requestId", "action", "note"
    }, 400, "月检复核字段无效")
    action = body["action"]
    check(isinstance(action, str) and action in _RULES, 400, "月检复核动作无效")
    check(role == _RULES[action][0], 403, "无权执行此月检复核操作")
    check(type(body["reportVersion"]) is int and body["reportVersion"] > 0
          and type(body["version"]) is int and body["version"] >= 0, 400, "月检版本无效")
    for field, size in (("requestId", 32), ("sourceDigest", 64)):
        value = body[field]
        check(isinstance(value, str) and len(value) == size and re.fullmatch("[0-9a-f]+", value),
              400, "请求标识或原报告摘要无效")
    note = body["note"]
    check(isinstance(note, str) and len(note) <= 500
          and not re.search(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\ud800-\udfff]", note),
          400, "请填写不超过 500 字的有效说明")
    note = note.strip()
    check(action == "confirm" or note, 400, "请填写退回原因或补充说明")
    return dict(requestId=body["requestId"], version=body["version"] + 1, action=action,
                role=role, note=note)


def review(db, report, role, body=None):
    entry = _validate(body, role) if body is not None else None
    current = _timeline(db, report)
    if entry is None:
        return current
    check(all(body[k] == current[k] for k in ("reportVersion", "sourceDigest")),
          409, "月检原报告已变化，请重新核对")
    # 同一次操作的回执可能在下一轮补充之后才被请求。核对原操作，返回完整的最新记录。
    for saved in current["history"]:
        if saved["requestId"] == entry["requestId"]:
            check(all(saved[k] == v for k, v in entry.items()), 409, "该请求标识已用于其他复核内容")
            return current
    verify_version(body, current["version"])
    _, required, status = _RULES[entry["action"]]
    check(current["status"] == required, 409, "当前月检复核阶段无法执行此操作，请刷新后核对")
    entry.update(at=now(), status=status)
    db.execute("""
        INSERT INTO checklists_reviews
        (stationId,reportId,version,reportVersion,sourceDigest,requestId,action,role,note,at)
        VALUES(:stationId,:reportId,:version,:reportVersion,:sourceDigest,:requestId,:action,:role,:note,:at)
        """, {**current, **entry})
    current["history"].append(entry)
    current.update(version=entry["version"], status=status)
    return current
