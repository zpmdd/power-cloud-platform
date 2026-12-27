"""按原号回看撤前和首次重填的完整草稿。普通续填未保留的版本不补写。"""
import json

from domain import Problem, check, report_snapshot

from . import department, reviews


_MISMATCH = "月检草稿履历与原件不一致，请核对原号、版本和整表"


def initialize(db):
    db.execute("""
        CREATE TABLE IF NOT EXISTS checklists_draft_events(
            stationId TEXT NOT NULL, reportId TEXT NOT NULL, version INTEGER NOT NULL,
            projectId TEXT NOT NULL, requestId TEXT NOT NULL, action TEXT NOT NULL,
            role TEXT NOT NULL, at TEXT NOT NULL, reason TEXT, snapshot TEXT NOT NULL,
            PRIMARY KEY(stationId,reportId,version), UNIQUE(stationId,reportId,requestId),
            FOREIGN KEY(stationId,reportId) REFERENCES checklists_reports(stationId,id))""")


def _draft(snapshot, current):
    try:
        draft = json.loads(snapshot)
    except (TypeError, ValueError):
        raise Problem(409, _MISMATCH) from None
    check(isinstance(draft, dict) and draft.keys() == current.keys() - {"review"}
          and draft["status"] == "draft" and draft["submittedAt"] is None
          and type(draft["version"]) is int and draft["version"] > 0 and draft["updatedAt"]
          and all(draft[k] == current[k] for k in (
              "stationId", "id", "project", "month", "templateVersion", "createdAt", "total")),
          409, _MISMATCH)
    items = draft["items"]
    check(isinstance(items, list) and len(items) == len(current["items"]) == current["total"], 409, _MISMATCH)
    for saved, item in zip(items, current["items"]):
        check(isinstance(saved, dict) and saved.get("result") in ("", "ok", "issue")
              and isinstance(saved.get("note"), str)
              and saved == dict(item, result=saved["result"], note=saved["note"]), 409, _MISMATCH)
    check(draft["filled"] == sum(bool(item["result"]) for item in items)
          and draft["issues"] == sum(item["result"] == "issue" for item in items), 409, _MISMATCH)
    return draft


def timeline(current, project_id, rows):
    """事件版本为处理后版本。撤回保存前一版整表，重填保存首次实存的下一版。"""
    check(current["id"] and type(current["version"]) is int and current["version"] > 0, 409, _MISMATCH)
    history = []
    last = None
    for row in rows:
        check(row["projectId"] == project_id and row["role"] == "operator" and row["at"], 409, _MISMATCH)
        draft = _draft(row["snapshot"], current)
        event = {k: row[k] for k in ("version", "requestId", "action", "role", "at", "reason")}
        if last and last["action"] == "withdraw":
            check(event["action"] == "refill" and event["version"] == last["version"] + 1 == draft["version"]
                  and event["at"] == draft["updatedAt"], 409, _MISMATCH)
        else:
            check(event["action"] == "withdraw" and event["version"] == draft["version"] + 1
                  and isinstance(event["reason"], str) and event["reason"].strip(), 409, _MISMATCH)
            # 两次事件之间可能存在普通续填。只在版本相同时核对整表相等。
            if last:
                check(draft["version"] > last["version"] or draft == last["draft"], 409, _MISMATCH)
        last = dict(event, draft=draft)
        history.append(last)

    if last and last["action"] == "withdraw":
        check(current == dict(last["draft"], status="withdrawn", version=last["version"], updatedAt=last["at"]),
              409, _MISMATCH)
    else:
        check(current["status"] in ("draft", "submitted"), 409, _MISMATCH)
        if last:
            check(current["version"] > last["version"] or current == last["draft"], 409, _MISMATCH)
    result = dict(projectId=project_id, current=current, history=history)
    if current["status"] != "submitted":
        check(current["submittedAt"] is None, 409, _MISMATCH)
        result["sourceDigest"] = report_snapshot(result)
    return result


def read(db, current):
    project_id = department.registered_project(db, current)
    key = current["stationId"], current["id"]
    if current["status"] == "submitted":
        reviews.describe(db, current)
    else:
        check(not db.execute("SELECT 1 FROM checklists_reviews WHERE stationId=? AND reportId=?",
                             key).fetchone(), 409, _MISMATCH)
    rows = db.execute("""SELECT projectId,version,requestId,action,role,at,reason,snapshot
                         FROM checklists_draft_events WHERE stationId=? AND reportId=? ORDER BY version""", key)
    return timeline(current, project_id, rows)
