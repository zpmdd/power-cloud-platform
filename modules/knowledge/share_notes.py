"""仅供本站共享管理查阅的案例说明，与共享状态及原单分开留存。"""

from domain import check, note, now, verify_version


_TARGET = ("stationId", "id", "source", "sourceVersion", "version", "shared", "categoryVersion")


def initialize(db):
    db.execute("""
        CREATE TABLE IF NOT EXISTS knowledge_note_revisions (
            stationId TEXT NOT NULL, caseId TEXT NOT NULL, source TEXT NOT NULL,
            sourceVersion INTEGER NOT NULL, noteVersion INTEGER NOT NULL,
            shareVersion INTEGER NOT NULL, categoryVersion INTEGER,
            note TEXT NOT NULL, reason TEXT NOT NULL, role TEXT NOT NULL, changedAt TEXT NOT NULL,
            PRIMARY KEY (stationId, caseId, source, sourceVersion, noteVersion))""")


def _read(db, key):
    rows = [dict(row) for row in db.execute("""
        SELECT noteVersion, shareVersion, categoryVersion, note, reason, role, changedAt
        FROM knowledge_note_revisions
        WHERE stationId=? AND caseId=? AND source=? AND sourceVersion=? ORDER BY noteVersion DESC""", key)]
    # 旧版只追加不覆盖。每次的原文即上一版实存的说明。
    for index, row in enumerate(rows):
        check(row["noteVersion"] == len(rows) - index, 409, "共享说明修订记录不完整，请核对")
        row["previousNote"] = rows[index + 1]["note"] if index + 1 < len(rows) else None
    return rows


def _revision(target, history, role, body):
    check(body.keys() == {*_TARGET, "noteVersion", "note", "reason", "confirmed"}
          and body["confirmed"] is True, 400, "请核对案例并确认修改共享说明")
    verify_version(body, target["version"])
    check(all(type(body[k]) is type(target[k]) and body[k] == target[k] for k in _TARGET),
          409, "案例来源、共享状态或类别已变化，请刷新列表后重新选择")
    check(type(body["noteVersion"]) is int and body["noteVersion"] == len(history),
          409, "共享说明已变更，请重新打开核对")
    text, reason = note(body), note(body, "reason")
    previous = history[0]["note"] if history else None
    check(text != previous, 400, "共享说明未改变")
    return dict(noteVersion=len(history) + 1, shareVersion=target["version"],
                categoryVersion=target["categoryVersion"], previousNote=previous,
                note=text, reason=reason, role=role, changedAt=now())


def handle(db, case, role, body):
    target = {k: case[k] for k in _TARGET}
    source = case["sourceVersion"]
    check((case["source"] == "defect" and type(source) is int and source >= 3)
          or (case["source"] == "example" and source is None), 409, "案例来源版本不完整，请核对")
    check(type(case["version"]) is int and case["version"] >= 0, 409, "共享版本不完整，请核对")
    # 独立案例没有来源工单。仅在复合主键中用 0，接口仍保留 null。
    key = (case["stationId"], case["id"], case["source"], source or 0)
    history = _read(db, key)
    if body is not None:
        revision = _revision(target, history, role, body)
        change = db.execute("""
            INSERT INTO knowledge_note_revisions
                (stationId, caseId, source, sourceVersion, noteVersion, shareVersion,
                 categoryVersion, note, reason, role, changedAt)
            VALUES (?,?,?,?,?,?,?,?,?,?,?)
            ON CONFLICT(stationId,caseId,source,sourceVersion,noteVersion) DO NOTHING""",
            (*key, revision["noteVersion"], revision["shareVersion"], revision["categoryVersion"],
             revision["note"], revision["reason"], role, revision["changedAt"]))
        check(change.rowcount == 1, 409, "共享说明已变更，请重新打开核对")
        history = _read(db, key)
        check(history and history[0] == revision, 409, "共享说明回读不一致，请重新核对")
    return dict(target, noteVersion=len(history), note=history[0]["note"] if history else None, revisions=history)
