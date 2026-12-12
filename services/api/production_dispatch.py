"""按项目部勾选启用站派发。使用服务入口的一次读快照或写事务及现有站内派单规则。"""
import json
import re

from domain import Problem, check, report_snapshot, station_by_id
from modules import production, sites
from modules.production import templates


def initialize(db):
    db.execute("""
        CREATE TABLE IF NOT EXISTS production_project_batches(
            actor TEXT NOT NULL, requestId TEXT NOT NULL, signature TEXT NOT NULL,
            receipt TEXT NOT NULL, PRIMARY KEY(actor,requestId))
    """)


def _station(db, sid):
    return dict(stationId=sid, name=station_by_id(db, sid)["name"],
                projectId=sites.project_code(db, sid), project=sites.assigned_project(db, sid),
                plans=templates.plans(db, sid, {}))


def _lookup(db, actor, request_id, scope, signature=None):
    check(isinstance(request_id, str) and re.fullmatch(r"[a-zA-Z0-9_-]{16,80}", request_id),
          400, "请提供有效的下达请求号")
    row = db.execute("SELECT signature,receipt FROM production_project_batches WHERE actor=? AND requestId=?",
                     (actor, request_id)).fetchone()
    if not row:
        return None
    receipt = read_receipt(db, request_id, row["signature"], row["receipt"], scope)
    check(signature is None or row["signature"] == signature, 409, "请求号已用于其他下达内容")
    return receipt


def _plan_version(value):
    return type(value) is int and value > 0


def read_receipt(db, request_id, signature, raw, scope=None):
    """回查和封存按下达时的冻结内容核对。已派发但回执异常时不可回到新建。"""
    message = "派发回执与下达记录不符，请保留原请求号，核实后再办理"

    def require(ok):
        check(ok, 503, message)

    try:
        receipt = json.loads(raw)
        tasks, project = receipt["tasks"], receipt["projectId"]
        require(receipt["requestId"] == request_id and receipt["preview"] is False
                and isinstance(tasks, list) and 1 <= len(tasks) <= 20)
        stations = {task["stationId"] for task in tasks}
        if scope is not None:
            check(stations.issubset(scope), 403, "派发范围已变化，请核实站点")
        require(len(stations) == len(tasks))
        drafts, items = [], []
        for index, task in enumerate(tasks, 1):
            sid, key = task["stationId"], task["id"]
            require(isinstance(sid, str) and isinstance(key, str) and re.fullmatch("prod-[a-f0-9]{32}", key))
            saved = db.execute("SELECT * FROM production_tasks WHERE stationId=? AND id=?", (sid, key)).fetchone()
            require(saved and sites.project_code(db, sid) == project and task["version"] == 1
                    and task["status"] == "assigned" and task["result"] == "" and task["itemResults"] == {}
                    and all(task[k] == saved[k] for k in ("planId", "planName", "title", "category", "cycle"))
                    and task["items"] == json.loads(saved["items"]) and production.valid_task_history(task))
            history = json.loads(saved["history"])
            # 调期后按第一次调期之前的日期核对，后续提交的照片不属于下达事件。
            dates = next((e["before"] for e in history if e["action"] == "reschedule"), saved)
            first = dict(action="assign", role="operator", note=task["planName"], at=history[0]["at"],
                         project=task["project"], planVersion=task["planVersion"], description=task["description"])
            # JSON 的 true、1.0 和 1 在 Python 中相等，不能只比较容器。
            require(_plan_version(task["planVersion"]) and _plan_version(task["history"][0]["planVersion"])
                    and _plan_version(history[0]["planVersion"])
                    and task["history"] == history[:1] == [first]
                    and all(task[k] == dates[k] for k in ("startDate", "endDate")))
            drafts.append(dict(task, id=f"preview-{index}", version=0, history=[]))
            items.append({k: task[k] for k in ("stationId", "planId", "planVersion", "startDate", "endDate")})
        digest = report_snapshot([project, drafts])
        request = dict(preview=False, projectId=project, items=items, snapshot=digest, requestId=request_id)
        require(receipt["snapshot"] == digest and signature == report_snapshot(request))
        return receipt
    except Problem as exc:
        if exc.status == 403:
            raise
        raise Problem(503, message) from None
    except (ValueError, TypeError, KeyError, IndexError, AttributeError, RecursionError):
        raise Problem(503, message) from None


def _validate(body, scope):
    preview = body.get("preview")
    fields = {"preview", "projectId", "items"}
    check(type(preview) is bool and body.keys() == (fields if preview else fields | {"requestId", "snapshot"}),
          400, "请按预览或确认要求提交下达明细")
    check(isinstance(body["projectId"], str) and body["projectId"], 400, "请先选择项目部")
    if not preview:
        check(isinstance(body["snapshot"], str) and re.fullmatch("[a-f0-9]{64}", body["snapshot"]),
              400, "请先预览本批次")
    items = body["items"]
    check(isinstance(items, list) and 1 <= len(items) <= 20, 400, "请选择 1 至 20 个电站")
    seen = set()
    for row in items:
        check(isinstance(row, dict) and row.keys() == {"stationId", "planId", "planVersion", "startDate", "endDate"}
              and _plan_version(row["planVersion"])
              and all(isinstance(row[k], str) for k in ("stationId", "planId", "startDate", "endDate")),
              400, "请逐站指定方案、版本和日期")
        sid = row["stationId"]
        check(sid in scope, 403, "包含未授权或停用的电站，请重新选择")
        check(sid not in seen, 400, "同一电站只能选择一次")
        seen.add(sid)


def _dispatch(db, role, body, preview):
    tasks = []
    for index, row in enumerate(body["items"], 1):
        sid = row["stationId"]
        check(sites.project_code(db, sid) == body["projectId"], 409, "项目部与所选站不符，请重新选择")
        plan = {key: value for key, value in row.items() if key != "stationId"}
        try:
            result = production.handle(db, "POST", sid, ["dispatch"], {}, role,
                                       dict(preview=preview, items=[plan]))
        except Problem as exc:
            raise Problem(exc.status, f"第 {index} 站：{exc}") from None
        task = result["tasks"][0]
        if preview:
            task["id"] = f"preview-{index}"
        tasks.append(task)
    return tasks


def handle(db, method, tail, body, role, actor_id, scope):
    check(role == "operator", 403, "仅运行员可按项目部下达")
    actor = actor_id or "demo"
    if method == "GET" and not tail:
        return dict(stations=[_station(db, sid) for sid in sorted(scope)])
    if method == "GET" and len(tail) == 1:
        receipt = _lookup(db, actor, tail[0], scope)
        check(receipt, 404, "未找到此下达回执")
        return receipt
    check(not tail, 404, "下达路径不存在")
    check(method == "POST", 405, "请查询或提交下达明细")
    _validate(body, scope)
    if not body["preview"]:
        signature = report_snapshot(body)
        saved = _lookup(db, actor, body["requestId"], scope, signature)
        if saved:
            return saved

    drafts = _dispatch(db, role, body, True)
    snapshot = report_snapshot([body["projectId"], drafts])
    result = dict(preview=body["preview"], projectId=body["projectId"], snapshot=snapshot, tasks=drafts)
    if body["preview"]:
        return result
    check(body["snapshot"] == snapshot, 409, "勾选范围、方案或日期已变化，请重新预览")
    result.update(requestId=body["requestId"], tasks=_dispatch(db, role, body, False))
    db.execute("INSERT INTO production_project_batches VALUES(?,?,?,?)",
               (actor, body["requestId"], signature, json.dumps(result, ensure_ascii=False)))
    return result
