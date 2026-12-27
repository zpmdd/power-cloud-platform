"""可选的执行前预审。预审通过才生成生产任务，执行结果仍按原流程复核。"""
import json
import re
from uuid import uuid4

from domain import check, now

from . import templates


_PLAN_FIELDS = {"planId", "planVersion", "startDate", "endDate"}
_SNAPSHOT = ("planId", "planVersion", "planName", "title", "category", "cycle", "items",
             "startDate", "endDate")


def initialize(db):
    db.execute("""
        CREATE TABLE IF NOT EXISTS production_approval_requests(
            stationId TEXT NOT NULL, id TEXT NOT NULL, requestId TEXT NOT NULL,
            version INTEGER NOT NULL, status TEXT NOT NULL, taskId TEXT, history TEXT NOT NULL,
            PRIMARY KEY(stationId,id), UNIQUE(stationId,requestId), UNIQUE(stationId,taskId),
            FOREIGN KEY(stationId,taskId) REFERENCES production_tasks(stationId,id),
            CHECK ((status='approved' AND taskId IS NOT NULL) OR
                   (status IN ('pending','returned') AND taskId IS NULL)))""")
    db.execute("""
        CREATE TABLE IF NOT EXISTS production_approval_batches(
            stationId TEXT NOT NULL, requestId TEXT NOT NULL, payload TEXT NOT NULL,
            response TEXT NOT NULL, PRIMARY KEY(stationId,requestId))""")


def _snapshot(source):
    fields = {key: source[key] for key in _SNAPSHOT}
    for key in ("description", "project"):
        if key in source:
            fields[key] = source[key]
    return fields


def _decode(row):
    request = dict(row)
    events = json.loads(request["history"])
    latest = next(e for e in reversed(events) if e["action"] in ("submit", "resubmit"))
    return dict(request, **_snapshot(latest), note=latest["note"], history=events)


def read(db, sid, key=None):
    if key is None:
        rows = db.execute("""
            SELECT * FROM production_approval_requests WHERE stationId=? ORDER BY pc_order DESC""", (sid,))
        return [_decode(row) for row in rows]
    row = db.execute("SELECT * FROM production_approval_requests WHERE stationId=? AND id=?",
                     (sid, key)).fetchone()
    check(row, 404, "本站没有该预审申请")
    return _decode(row)


def _event(plan, version, action, status, role, note, task_id=None):
    return dict(_snapshot(plan), version=version, action=action, status=status, role=role,
                note=note, at=now(), taskId=task_id)


def _proposal(body):
    check(type(body["planVersion"]) is int and body["planVersion"] > 0, 400, "预审方案版本无效")
    fields = {key: body[key] for key in _PLAN_FIELDS}
    if "project" in body:
        fields["project"] = body["project"]
    return fields


def submit(db, sid, role, body, plan_snapshot, *, with_plan=False):
    check(role == "operator", 403, "仅运行员可提请执行前预审")
    if with_plan:
        check(body.keys() == {"project", "plan", "startDate", "endDate", "note", "requestId"},
              400, "请完整填写本站项目部、新方案、计划日期、说明和请求标识")
        fields = {key: body[key] for key in ("project", "startDate", "endDate")}
    else:
        check(body.keys() - {"project"} == _PLAN_FIELDS | {"note", "requestId"},
              400, "请完整填写预审计划、说明和请求标识")
        fields = _proposal(body)
    request_id = body["requestId"]
    check(isinstance(request_id, str) and request_id.strip() and len(request_id) <= 128,
          400, "预审请求标识不能为空且最多 128 字")
    note = templates.text(body["note"], "预审申请说明")
    row = db.execute("SELECT * FROM production_approval_requests WHERE stationId=? AND requestId=?",
                     (sid, request_id)).fetchone()
    if row:
        request = _decode(row)
        # 申请可能已退回重提。重试比对首次提交的内容，返回这份申请的最新状态。
        first = request["history"][0]
        check(first.get("createdPlan", False) == with_plan
              and all(key in first and first[key] == value for key, value in fields.items())
              and first["note"] == note, 409, "预审请求标识已用于其他申请内容")
        if with_plan:
            initial = templates.initial_for_retry(db, sid, first["planId"], body["plan"])
            return dict(plan=initial, request=request)
        return request

    if with_plan:
        initial = templates.save(db, sid, role, body["plan"])
        fields.update(planId=initial["id"], planVersion=initial["version"])
    plan = plan_snapshot(db, sid, fields)
    key = "approval-" + uuid4().hex
    first = _event(plan, 1, "submit", "pending", role, note)
    if with_plan:
        first["createdPlan"] = True
    db.execute("""
        INSERT INTO production_approval_requests(stationId,id,requestId,version,status,history)
        VALUES(?,?,?,1,'pending',?)""", (sid, key, request_id, json.dumps([first])))
    request = read(db, sid, key)
    return dict(plan=initial, request=request) if with_plan else request


def act(db, sid, key, role, body, plan_snapshot, issue, *, single=True):
    action = body.get("action")
    check(action in ("approve", "return", "resubmit"), 400, "执行前预审动作无效")
    resending = action == "resubmit"
    check(role == ("operator" if resending else "reviewer"), 403, "无权执行该预审操作")
    fields = {"action", "version", "note"}
    if resending:
        fields |= _PLAN_FIELDS
        if "project" in body:
            fields.add("project")
    check(body.keys() == fields, 400, "请检查预审操作字段和版本")
    version = body["version"]
    check(type(version) is int and version > 0, 400, "预审申请版本无效")
    if action == "approve":
        check(isinstance(body["note"], str) and len(body["note"]) <= 1000, 400, "预审意见最多 1000 字")
        note = body["note"].strip()
    else:
        note = templates.text(body["note"], "重提说明" if resending else "预审退回意见")

    request = read(db, sid, key)
    if single and action == "approve" and request["status"] == "approved":
        last = request["history"][-1]
        check(version == request["version"] - 1 and note == last["note"],
              409, "预审已通过并生成工单，请刷新")
        return request
    check(version == request["version"], 409, "预审申请已变更，请刷新")
    check(request["status"] == ("returned" if resending else "pending"),
          409, "当前预审状态不允许此操作")

    plan, task_id = request, None
    if resending:
        plan = plan_snapshot(db, sid, _proposal(body))
        status = "pending"
    elif action == "return":
        # 模板变更后仍可退回，以便运行员核对最新方案后重提。
        status = "returned"
    else:
        current = templates.current(db, sid, request["planId"])
        check(current["version"] == request["planVersion"],
              409, "预审方案已变更，请退回后按最新方案重新提请预审")
        templates.require_available(current)
        task = dict(_snapshot(request), stationId=sid, status="assigned", result="", itemResults={}, history=[])
        issue(db, role, task, approval_id=key)
        status, task_id = "approved", task["id"]

    request["history"].append(_event(plan, version + 1, action, status, role, note, task_id))
    changed = db.execute("""
        UPDATE production_approval_requests SET version=version+1,status=?,taskId=?,history=?
        WHERE stationId=? AND id=? AND version=? AND status=?""",
        (status, task_id, json.dumps(request["history"]), sid, key, version, request["status"]))
    check(changed.rowcount == 1, 409, "预审申请已变更，请刷新")
    return read(db, sid, key)


def _receipt(db, sid, role, request_id):
    check(role == "reviewer", 403, "仅审核员可批量预审或核对预审回执")
    check(isinstance(request_id, str) and re.fullmatch(r"[A-Za-z0-9_-]{1,128}", request_id),
          400, "批量预审请求标识无效")
    return db.execute("""
        SELECT payload,response FROM production_approval_batches
        WHERE stationId=? AND requestId=?""", (sid, request_id)).fetchone()


def receipt(db, sid, role, request_id):
    row = _receipt(db, sid, role, request_id)
    check(row, 404, "本站未找到这次批量预审的回执")
    return json.loads(row["response"])


def review(db, sid, role, body, plan_snapshot, issue, batch):
    """在生产写入事务内按顺序办理。同批重放只读原回执，不能借单笔重放接纳已批的项。"""
    request_id = body.get("requestId")
    previous = _receipt(db, sid, role, request_id)
    check(body.keys() == {"requestId", "action", "items", "note"}
          and body["action"] in ("approve", "return"), 400, "请提供批量预审标识、动作、意见与申请列表")
    payload = json.dumps(body, sort_keys=True, separators=(",", ":"))
    if previous:
        check(previous["payload"] == payload, 409, "该标识已用于另一批预审内容，请核对原回执")
        return json.loads(previous["response"])

    seen = set()

    def apply(row, _index):
        check(isinstance(row, dict) and row.keys() == {"id", "version"}, 400, "请提供申请编号和版本")
        key = row["id"]
        check(isinstance(key, str) and key.strip() and key == key.strip(), 400, "预审申请编号无效")
        check(key not in seen, 400, "同一预审申请不可重复选择")
        seen.add(key)
        operation = dict(action=body["action"], version=row["version"], note=body["note"])
        return act(db, sid, key, role, operation, plan_snapshot, issue, single=False)

    requests = batch(body["items"], apply)
    result = dict(stationId=sid, requestId=request_id, action=body["action"],
                  note=requests[0]["history"][-1]["note"], requests=requests)
    db.execute("""INSERT INTO production_approval_batches(stationId,requestId,payload,response)
                  VALUES(?,?,?,?)""", (sid, request_id, payload, json.dumps(result)))
    return result
