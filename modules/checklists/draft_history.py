"""按原号回看撤前和首次重填的完整草稿。普通续填未保留的版本不补写。"""
import json
import re

from domain import Problem, check, report_snapshot, verify_version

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


def _withdrawn(event):
    return dict(event["draft"], status="withdrawn", version=event["version"], updatedAt=event["at"])


def timeline(current, project_id, rows, role=None):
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
        check(current == _withdrawn(last), 409, _MISMATCH)
    else:
        check(current["status"] in ("draft", "submitted"), 409, _MISMATCH)
        if last:
            check(current["version"] > last["version"] or current == last["draft"], 409, _MISMATCH)
    result = dict(projectId=project_id, current=current, history=history)
    if current["status"] != "submitted":
        check(current["submittedAt"] is None, 409, _MISMATCH)
        result["sourceDigest"] = report_snapshot(result)
        if role == "operator":
            result["draftAction"] = "withdraw" if current["status"] == "draft" else "refill"
    return result


def read(db, current, role=None):
    project_id = department.registered_project(db, current)
    key = current["stationId"], current["id"]
    if current["status"] == "submitted":
        reviews.describe(db, current)
    else:
        check(not db.execute("SELECT 1 FROM checklists_reviews WHERE stationId=? AND reportId=?",
                             key).fetchone(), 409, _MISMATCH)
    rows = db.execute("""SELECT projectId,version,requestId,action,role,at,reason,snapshot
                         FROM checklists_draft_events WHERE stationId=? AND reportId=? ORDER BY version""", key)
    return timeline(current, project_id, rows, role)


def validate(view, body):
    action = body.get("action")
    check(action in ("withdraw", "refill"), 400, "请选择撤回草稿或首次保存重填")
    fields = {"action", "stationId", "projectId", "reportId", "month", "templateVersion",
              "version", "sourceDigest", "requestId"}
    fields.update(("reason", "confirmWithdraw") if action == "withdraw" else ("answers",))
    check(body.keys() == fields, 400, "请核对月检草稿操作字段")
    check(type(body["version"]) is int and body["version"] > 0
          and type(body["templateVersion"]) is int, 400, "报告或模板版本无效")
    for key, length in (("requestId", 32), ("sourceDigest", 64)):
        value = body[key]
        check(isinstance(value, str) and len(value) == length and re.fullmatch("[0-9a-f]+", value),
              400, "请求标识或整表摘要无效")
    current = view["current"]
    check(body["projectId"] == view["projectId"] and body["reportId"] == current["id"]
          and all(body[k] == current[k] for k in ("stationId", "month", "templateVersion")),
          409, "原月检报告、项目部或模板已变化，请重新核对")
    if action == "withdraw":
        check(body["confirmWithdraw"] is True, 400, "请确认撤回整份草稿并保留原月登记")
        reason = body["reason"]
        check(isinstance(reason, str) and reason.strip() and len(reason) <= 500
              and not re.search(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\ud800-\udfff]", reason),
              400, "请填写不超过 500 字的有效撤回原因")
        return reason.strip()
    return None


def prior_digest(view, index):
    """重读回执时用该次操作前的整表和履历，避免将后续续填当成原请求。"""
    history = view["history"]
    event = history[index]
    before = event["draft"] if event["action"] == "withdraw" else _withdrawn(history[index - 1])
    return report_snapshot(dict(projectId=view["projectId"], current=before, history=history[:index]))


def already_saved(view, body, reason, answers):
    for index, event in enumerate(view["history"]):
        if event["requestId"] != body["requestId"]:
            continue
        check(event["action"] == body["action"] and event["version"] == body["version"] + 1
              and event["reason"] == reason and prior_digest(view, index) == body["sourceDigest"],
              409, "此请求标识已用于其他月检草稿操作")
        if answers is not None:
            for item in event["draft"]["items"]:
                check(answers.get(item["id"], {"result": "", "note": ""})
                      == {"result": item["result"], "note": item["note"]},
                      409, "此请求标识已用于其他重填内容")
        return True
    verify_version(body, view["current"]["version"])
    check(view.get("draftAction") == body["action"] and view.get("sourceDigest") == body["sourceDigest"],
          409, "草稿状态或原件已变化，请重新核对整表")
    return False


def append(db, view, body, role, at, reason, draft):
    current = view["current"]
    db.execute("""
        INSERT INTO checklists_draft_events
        (stationId,reportId,version,projectId,requestId,action,role,at,reason,snapshot)
        VALUES(?,?,?,?,?,?,?,?,?,?)""",
        (current["stationId"], current["id"], current["version"] + 1, view["projectId"], body["requestId"],
         body["action"], role, at, reason, json.dumps(draft, ensure_ascii=False)))
