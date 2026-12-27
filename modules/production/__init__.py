"""电力云平台 · 非巡检生产任务。方案和执行项均为虚构样例。"""
import json
import math
import re
from contextlib import contextmanager
from datetime import date, datetime
from uuid import uuid4

from domain import Problem, _snapshot_digest, station_allowed, check, now
from modules import sites

from . import approvals, csv_io, photos, templates


_ACTIONS = {
    "submit": ("operator", {"assigned", "returned"}, "submitted"),
    "return": ("reviewer", {"submitted"}, "returned"),
    "archive": ("reviewer", {"submitted"}, "archived"),
}


def initialize(db):
    db.execute("""
        CREATE TABLE IF NOT EXISTS production_plans(
            stationId TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL,
            title TEXT NOT NULL, category TEXT NOT NULL, cycle TEXT NOT NULL,
            months TEXT NOT NULL, items TEXT NOT NULL,
            PRIMARY KEY(stationId,id), UNIQUE(stationId,name))""")
    db.execute("""
        CREATE TABLE IF NOT EXISTS production_tasks(
            stationId TEXT NOT NULL, id TEXT NOT NULL, planId TEXT NOT NULL,
            planName TEXT NOT NULL, title TEXT NOT NULL, category TEXT NOT NULL,
            cycle TEXT NOT NULL, items TEXT NOT NULL,
            startDate TEXT NOT NULL, endDate TEXT NOT NULL,
            status TEXT NOT NULL, result TEXT NOT NULL, itemResults TEXT NOT NULL,
            version INTEGER NOT NULL, history TEXT NOT NULL,
            PRIMARY KEY(stationId,id),
            FOREIGN KEY(stationId,planId) REFERENCES production_plans(stationId,id))""")
    db.execute("""
        CREATE TABLE IF NOT EXISTS production_dispatch_requests(
            stationId TEXT NOT NULL, requestId TEXT NOT NULL, payload TEXT NOT NULL,
            response TEXT NOT NULL, PRIMARY KEY(stationId,requestId))""")
    templates.initialize(db)
    seed_plans(db, ("S1", "S2"))
    approvals.initialize(db)
    photos.initialize(db)


def seed_plans(db, stations):
    for sid in stations:
        db.executemany("INSERT INTO production_plans VALUES(?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING", [
            (sid, sid + "-PP1", "月度生产资料计划（虚构）", "汇总当月生产记录",
             "资料整理", "逐月", json.dumps(list(range(1, 13))),
             json.dumps([dict(id="summary", label="整理结果", type="text")])),
            (sid, sid + "-PP2", "季度培训计划（虚构）", "整理班组培训记录",
             "培训", "季度", json.dumps([2, 5, 8, 11]),
             json.dumps([dict(id="attendees", label="实到人数", type="integer", min=0, max=10000),
                         dict(id="record", label="培训记录", type="choice", options=["已整理", "待补齐"])])),
        ])
    templates.seed_revisions(db)


def _finite_number(value):
    number = float(value)
    return number if math.isfinite(number) else None


def _decode_task(row):
    data = dict(row)
    for key in ("items", "itemResults", "history"):
        try:
            data[key] = json.loads(data[key], parse_float=_finite_number, parse_constant=_finite_number)
        except (TypeError, ValueError, RecursionError):
            # 只将出错的字段标为缺失，不补写原记录，也不让单张坏单打断本站清单。
            data[key] = None
    if not isinstance(data["result"], str):
        data["result"] = None
    history = data["history"]
    # 只还原首次下达的快照，旧工单不从当前档案或方案补写。
    if (isinstance(history, list) and history and isinstance(history[0], dict)
            and history[0].get("action") == "assign"):
        assigned = history[0]
        for key in ("planVersion", "approvalRequestId", "description", "project",
                    "workYear", "dispatchRemark", "workTaskId"):
            if key in assigned:
                data[key] = assigned[key]
    return data


def _task_view(task, *, original=None):
    # 办理依据仅随可办工单返回。残缺提示和删减过的照片组不能代替原记录。
    task.pop("taskRevision", None)
    if _has_withdrawal(task):
        task["readOnly"] = True
        if original is not None:
            task["withdrawn"] = True
            task["originalSchedule"] = {k: original[k] for k in ("startDate", "endDate")}
        else:
            task["withdrawalUnverified"] = True
        return task
    if not valid_task_history(task):
        return task
    if not valid_task_items(task):
        task["itemsIncomplete"] = True
    elif task["status"] != "archived" and not task.get("photosUnavailable"):
        task["taskRevision"] = _snapshot_digest(task)
    return task


def _task(db, sid, key):
    row = db.execute("SELECT * FROM production_tasks WHERE stationId=? AND id=?",
                     (sid, key)).fetchone()
    check(row, 404, "生产任务不存在")
    return _decode_task(row)


def _tasks(db, sid, query, *, scope="effective"):
    filters = dict(category="category=?", planId="planId=?", status="status=?",
                   year="substr(startDate,1,4)=?", month="substr(startDate,1,7)=?",
                   q="instr(planName,?)>0 OR instr(title,?)>0")
    where, params = ["stationId=?"], [sid]
    project = None
    for key, values in query.items():
        check((key in filters or key == "project") and len(values) == 1 and values[0].strip(),
              400, "查询条件无效")
        value = values[0].strip()
        if key == "project":
            project = value
            continue
        if key == "year":
            check(re.fullmatch(r"[1-9][0-9]{3}", value), 400, "年度无效")
        if key == "month":
            check(re.fullmatch(r"[1-9][0-9]{3}-(0[1-9]|1[0-2])", value), 400, "月份无效")
        if key == "status":
            check(value in {"assigned", "submitted", "returned", "archived"}, 400, "任务状态无效")
        where.append("(" + filters[key] + ")")
        params.extend([value, value] if key == "q" else [value])
    sql = f"SELECT * FROM production_tasks WHERE {' AND '.join(where)} ORDER BY pc_order DESC"
    tasks = (_decode_task(row) for row in db.execute(sql, params))
    selected = [task for task in tasks if project is None or task.get("project") == project]
    retained = [task for task in selected if _has_withdrawal(task)]
    tasks = photos.inspect_list(db, sid, retained if scope == "withdrawn" else selected)
    originals = _direct_originals(db, sid, retained)
    rows = [_task_view(task, original=originals.get(task["id"])) for task in tasks]
    return _task_scope(rows, scope)


def _task_scope(rows, scope):
    if scope == "history":
        return rows
    if scope == "withdrawn":
        return [row for row in rows if row.get("withdrawn")]
    # 未核实的记录沿用旧清单的资料不全读法，统计仍由流转核对阻止，不能静默减数。
    return [row for row in rows if not row.get("withdrawn")]


def _plan_counts(rows):
    if not all(valid_task_history(row) and valid_task_items(row) and not row.get("photosUnavailable")
               for row in rows):
        return None
    withdrawn = sum(1 for row in rows if row.get("withdrawn"))
    executed = sum(any(event["action"] == "submit" for event in row["history"]) for row in rows)
    return dict(issued=len(rows), effective=len(rows) - withdrawn, withdrawn=withdrawn, executed=executed)


def _pending_references(rows, plan_id, *, include_dates=False):
    # 重提可能已改用其他方案。以现行待审申请最后一次提请为准，旧引用版照列。
    pending = []
    for row in rows:
        try:
            request = approvals._decode(row)
            if not isinstance(request["planId"], str) or not request["planId"].strip():
                return None
            if request["planId"] != plan_id:
                continue
            last = request["history"][-1]
            if (last["action"] not in ("submit", "resubmit") or last["status"] != "pending"
                    or last["version"] != request["version"] or request["version"] != len(request["history"])
                    or not isinstance(request["id"], str) or not request["id"].strip()
                    or not all(type(request[k]) is int and request[k] > 0 for k in ("version", "planVersion"))):
                return None
            reference = {key: request[key] for key in ("id", "version", "planVersion")}
            if include_dates:
                # 复用申请原计划范围，不用当前工作台月份重算旧申请。
                _dates(request)
                reference.update(startDate=request["startDate"], endDate=request["endDate"])
            pending.append(reference)
        except (KeyError, TypeError, ValueError, StopIteration, Problem):
            return None
    return pending


def _stop_view(plan, tasks, pending, *, work_id=None):
    counts = _plan_counts(tasks)
    work = plan.get("workTasks", [])
    view = dict(plan=plan, workTaskCount=1 + len(work),
                itemCount=len(plan["items"]) + sum(len(row["items"]) for row in work),
                counts=counts, inProgressCount=None, pending=pending,
                pendingCount=len(pending) if pending is not None else None)
    if work_id is not None:
        # 计数仍属整份方案，确认依据另绑定本版唯一追加号。
        templates._work_index(plan, work_id)
        view["workTaskId"] = work_id
    if counts is not None:
        view["inProgressCount"] = sum(not row.get("withdrawn") and row["status"] != "archived" for row in tasks)
    # 数量相同也可能已有原单流转，确认须对应刚核过的整份范围。
    snapshot = None
    if counts is not None and pending is not None:
        snapshot = _snapshot_digest([view, [(row["id"], row["version"]) for row in tasks]])
    return dict(view, impactSnapshot=snapshot)


def _stop_impact(db, plan, *, work_id=None):
    sid, key = plan["stationId"], plan["id"]
    saved = templates.stop_source(plan, templates.at_version(db, sid, key, plan["version"]))
    tasks = _tasks(db, sid, {"planId": [key]}, scope="history")
    rows = db.execute("""SELECT * FROM production_approval_requests
        WHERE stationId=? AND status='pending' ORDER BY pc_order DESC""", (sid,))
    pending = _pending_references(rows, key, include_dates=work_id is not None)
    return _stop_view(saved, tasks, pending, work_id=work_id)


def _date(value):
    check(isinstance(value, str) and re.fullmatch(r"[1-9][0-9]{3}-[0-9]{2}-[0-9]{2}", value),
          400, "请填写 YYYY-MM-DD 格式的计划日期")
    try:
        return date.fromisoformat(value)
    except ValueError:
        raise Problem(400, "计划日期无效") from None


def _dates(body):
    start = _date(body.get("startDate"))
    end = _date(body.get("endDate"))
    check(start <= end, 400, "计划结束日期不能早于开始日期")
    return start, end


def _check_project(body, project):
    check(body.get("project", project) == project, 400, "项目部与本站档案不符，请刷新后核对")


def _snapshot(plan, body, project, *, work_id=None):
    version = plan["version"]
    if "planVersion" in body:
        check(type(body["planVersion"]) is int, 400, "方案版本须为整数")
        check(body["planVersion"] == version, 409, "方案已变更，请刷新后核对最新方案")
    if work_id is not None:
        plan = templates.select_work_task(plan, work_id)
    check(templates.valid_items(plan["items"]), 400, "生产方案缺少执行项或执行项定义无效")
    start, end = _dates(body)
    check(start.month in plan["months"], 400, "计划开始日期不在方案执行月份内")
    snapshot = dict(planId=plan["id"], planName=plan["name"], description=plan["description"],
                    project=project, planVersion=version, title=plan["title"], category=plan["category"],
                    cycle=plan["cycle"], items=plan["items"], startDate=start.isoformat(), endDate=end.isoformat())
    if work_id is not None:
        snapshot["workTaskId"] = work_id
    return snapshot


def _plan_snapshot(db, sid, body, project=None, *, work_id=None):
    check(isinstance(body, dict) and body.keys() <= {"planId", "planVersion", "startDate", "endDate", "project"},
          400, "下达字段无效")
    plan_id = body.get("planId")
    check(isinstance(plan_id, str) and plan_id.strip(), 400, "请选择生产方案")
    if project is None:
        project = sites.assigned_project(db, sid)
    _check_project(body, project)
    plan = templates.current(db, sid, plan_id)
    templates.require_available(plan)
    return _snapshot(plan, body, project, work_id=work_id)


def _draft(sid, snapshot, index):
    return dict(snapshot, stationId=sid, id=f"preview-{index}",
                status="assigned", result="", itemResults={}, version=0, history=[])


def _issue(db, role, task, *, approval_id=None):
    task["id"] = "prod-" + uuid4().hex
    task["version"] = 1
    event = dict(action="assign", role=role, at=now(), note=task["planName"],
                 planVersion=task["planVersion"])
    if "description" in task:
        event["description"] = task["description"]
    if approval_id is not None:
        # 预审提交和实际派发分属两个时点，旧申请也只给新工单记入派发项目部。
        task["project"] = sites.assigned_project(db, task["stationId"])
        event["approvalRequestId"] = approval_id
    event["project"] = task["project"]
    if "workYear" in task:
        event.update(workYear=task["workYear"], dispatchRemark=task["dispatchRemark"])
    if "workTaskId" in task:
        event["workTaskId"] = task["workTaskId"]
    task["history"].append(event)
    check(valid_task_items(task), 409, "下达时的生产执行项不完整，请核实方案")
    # 下达时保存工作内容及执行项，后续查询不依赖模板现值。
    db.execute("""
        INSERT INTO production_tasks(
            stationId,id,planId,planName,title,category,cycle,items,startDate,endDate,
            status,result,itemResults,version,history)
        VALUES(:stationId,:id,:planId,:planName,:title,:category,:cycle,:items,:startDate,:endDate,
               :status,:result,:itemResults,:version,:history)""",
        dict(task, items=json.dumps(task["items"]), itemResults="{}", history=json.dumps(task["history"])))


def _batch(items, operation):
    check(isinstance(items, list) and items, 400, "请至少选择一条记录")
    result = []
    for index, row in enumerate(items, 1):
        try:
            result.append(operation(row, index))
        except Problem as exc:
            raise Problem(exc.status, f"第 {index} 项，{exc}") from None
    return result


def _dispatch(db, sid, role, body, *, batch, from_csv=False):
    check(role == "operator", 403, "无下达权限")
    data = body.copy()
    request_id = data.pop("requestId", None)
    if "requestId" in body:
        check(isinstance(request_id, str) and request_id.strip() and len(request_id) <= 128,
              400, "请求标识不能为空且最多 128 字")
    if from_csv:
        rows, preview_id = csv_io.read(sid, body)
        preview = body["preview"]
    elif batch:
        check(data.keys() - {"project"} == {"items", "preview"} and type(data["preview"]) is bool,
              400, "请提供下达明细及预览标记")
        rows, preview = data["items"], data["preview"]
    else:
        if "startDate" not in data and "endDate" not in data:
            data.update(startDate="2026-11-01", endDate="2026-11-30")
        rows, preview = [data], False

    # 先查原响应，再校验现行方案。重试不受后续调期、归档或模板修订影响。
    if request_id and not preview:
        # 仅将显式提交的项目部计入请求内容，保留旧签名。导入只保存文件摘要。
        signature = ["csv", preview_id] if from_csv else [batch, rows]
        if batch and "project" in body:
            signature.append(body["project"])
        payload = json.dumps(signature, sort_keys=True, separators=(",", ":"))
        saved = db.execute("""
            SELECT payload,response FROM production_dispatch_requests
            WHERE stationId=? AND requestId=?""", (sid, request_id)).fetchone()
        if saved:
            check(saved["payload"] == payload, 409, "同一请求标识已用于其他下达内容")
            return json.loads(saved["response"])

    # 仅对新派单读取一次本站档案，整批工单共用同一个项目部快照。
    project = sites.assigned_project(db, sid)
    if batch:
        _check_project(body, project)
    seen = set()

    def prepare(row, index):
        snapshot = _plan_snapshot(db, sid, row, project)
        key = (snapshot["planId"], snapshot["startDate"], snapshot["endDate"])
        check(key not in seen, 400, "本批已包含相同方案及计划日期")
        seen.add(key)
        return snapshot

    if from_csv:
        report, snapshots = csv_io.inspect(sid, rows, preview_id,
                                           lambda key: templates.current(db, sid, key),
                                           lambda plan, row: _snapshot(plan, row, project))
        if preview:
            return dict(report, project=project)
        for row in report["rows"]:
            if row["errors"]:
                raise Problem(409, f"第 {row['line']} 行，{row['errors'][0]}，请重新预检")
    elif not batch and "work" in data:
        check("planVersion" in data and "project" in data, 400, "请核对方案版本和本站项目部")
        work = data.pop("work")
        work_id = data.pop("workTaskId", None)
        if "workTaskId" in body:
            check(isinstance(work_id, str) and work_id.strip(), 400, "请选择方案内工作任务")
        base = _plan_snapshot(db, sid, data, project, work_id=work_id)
        snapshots = [templates.dispatch_work(base, work)]
    else:
        snapshots = _batch(rows, prepare) if batch else [_plan_snapshot(db, sid, data, project)]
    tasks = [_draft(sid, snapshot, i) for i, snapshot in enumerate(snapshots, 1)]
    if preview:
        return dict(tasks=tasks)
    for task in tasks:
        _issue(db, role, task)
    result = dict(tasks=tasks) if batch else tasks[0]
    if request_id:
        db.execute("INSERT INTO production_dispatch_requests VALUES(?,?,?,?)",
                   (sid, request_id, payload, json.dumps(result)))
    return result


def _text(value, required=True):
    check(isinstance(value, str) and len(value) <= 1000, 400, "说明须为不超过 1000 字的文本")
    check(not required or value.strip(), 400, "请填写说明")
    return value.strip()


def _results(items, body, note):
    if len(items) == 1 and items[0]["type"] == "text" and "itemResults" not in body:
        return {items[0]["id"]: note}
    return _item_values(items, body.get("itemResults"))


def _item_values(items, values):
    check(items and isinstance(values, dict) and values.keys() == {item["id"] for item in items},
          400, "请按方案逐项填报")
    results = {}
    for item in items:
        key = item["id"]
        value = values[key]
        if item["type"] == "text":
            value = _text(value)
        elif item["type"] == "integer":
            check(type(value) is int and item["min"] <= value <= item["max"],
                  400, f"{item['label']}须为指定范围内的整数")
        elif item["type"] == "choice":
            check(value in item["options"], 400, "请选择有效选项")
        else:
            raise Problem(400, "执行项类型无效")
        results[key] = value
    return results


def valid_task_items(task):
    """仅核对工单冻结项及填报值，不查当前方案，不替代流转或原件核对。"""
    if not isinstance(task, dict) or not templates.valid_items(task.get("items")):
        return False
    items, history = task["items"], task.get("history")
    if not isinstance(history, list) or not history:
        return False
    current, last = task.get("itemResults"), None
    try:
        for event in history:
            if not isinstance(event, dict):
                return False
            if event.get("action") != "submit":
                if "itemResults" in event:
                    return False
                continue
            # 旧单单文本项只在接收请求时可省略答案，实际提交记录一直保存逐项值。
            note, values = event.get("note"), event.get("itemResults")
            if _text(note) != note or _item_values(items, values) != values:
                return False
            last = event
        if last is None:
            return task.get("result") == "" and current == {}
        # 顶层另验类型，避免 Python 把布尔值或浮点数当作同值整数。
        return (task.get("result") == last["note"]
                and _item_values(items, current) == current == last["itemResults"])
    except Problem:
        return False


def _has_withdrawal(task):
    history = task.get("history")
    return isinstance(history, list) and any(
        isinstance(event, dict) and event.get("action") == "withdraw" for event in history)


def _unstarted(task):
    # 仅用于撤派核对。旧单缺少派发快照时仍走原有四态校验。
    if task.get("status") != "assigned" or task.get("photosUnavailable") or not valid_task_items(task):
        return False
    first = task["history"][0]
    if (first.keys() != {"action", "role", "at", "note", "planVersion", "project", "description"}
            or first["role"] != "operator" or first["note"] != task.get("planName")
            or type(first["planVersion"]) is not int or first["planVersion"] < 1
            or not isinstance(first["description"], str)
            or not isinstance(first["project"], str) or not first["project"].strip()):
        return False
    try:
        _dates(task)
        previous = datetime.fromisoformat(first["at"])
        for event in task["history"][1:]:
            fields = {"action", "role", "at", "note", "before"}
            if event["action"] == "reschedule":
                fields.add("after")
            elif event["action"] != "withdraw":
                return False
            at = datetime.fromisoformat(event["at"])
            if (event.keys() != fields or at < previous or _text(event["note"]) != event["note"]
                    or event["before"].keys() != {"startDate", "endDate"}
                    or ("after" in event and event["after"].keys() != {"startDate", "endDate"})):
                return False
            previous = at
    except (Problem, TypeError, ValueError):
        return False
    return True


def valid_task_history(task):
    """核对生产工单字典的流转记录，供变更和执行统计共用，不补写缺失字段。"""
    # 从首版起，每个工单版本对应一次流转。方案版本、说明和项目部是后加的快照字段。
    history = task.get("history")
    version = task.get("version")
    if (not isinstance(history, list) or not history or type(version) is not int or len(history) != version
            or task.get("withdrawalUnverified")):
        return False
    status = None
    schedule = None
    for index, event in enumerate(history, 1):
        if not isinstance(event, dict):
            return False
        at = event.get("at")
        if not isinstance(at, str) or len(at) <= 10:
            return False
        try:
            datetime.fromisoformat(at)
        except ValueError:
            return False
        action, role = event.get("action"), event.get("role")
        if status is None:
            # 直接下达由运行员发起，执行前预审通过时由审核员下达。
            if action != "assign" or role not in ("operator", "reviewer"):
                return False
            status = "assigned"
        elif action == "reschedule":
            if status != "assigned" or role != "operator":
                return False
            before, after = event.get("before"), event.get("after")
            if not isinstance(before, dict) or not isinstance(after, dict):
                return False
            try:
                previous, changed = _dates(before), _dates(after)
            except Problem:
                return False
            if previous == changed or (schedule is not None and previous != schedule):
                return False
            schedule = changed
        elif action == "withdraw":
            # 撤派终止办理，不增加第五种办理状态，也不进入可提交的动作表。
            if (index != version or status != "assigned" or role != "operator"
                    or event.get("before") != dict(startDate=task.get("startDate"), endDate=task.get("endDate"))
                    or not _unstarted(task)):
                return False
        else:
            if not isinstance(action, str) or action not in _ACTIONS:
                return False
            actor, states, dest = _ACTIONS[action]
            if role != actor or status not in states:
                return False
            status = dest
    if schedule is not None:
        start, end = schedule
        if start.isoformat() != task.get("startDate") or end.isoformat() != task.get("endDate"):
            return False
    return status == task.get("status")


def _original_assignment(task, plan):
    """用首个调期前的日期和当时的方案版本反核首版工单。"""
    history = task["history"]
    dates = history[1]["before"] if len(history) > 1 else task
    original = dict(task, version=1, history=history[:1], startDate=dates["startDate"], endDate=dates["endDate"])
    fields = ("id", "name", "title", "category", "cycle")
    if (plan["stationId"] != task["stationId"] or type(plan["version"]) is not int
            or not all(isinstance(plan[k], str) and plan[k].strip() for k in fields)):
        return None
    expected = _snapshot(plan, original, history[0]["project"])
    return original if all(original[k] == value for k, value in expected.items()) else None


def _direct_receipts(originals, receipts):
    # 批量、文件和普通下达可有完全相同的首事件，须同时核对单笔请求和冻结回执。
    matched, seen = {}, set()
    for request_id, payload, response in receipts:
        try:
            saved = json.loads(response)
            key = saved.get("id") if isinstance(saved, dict) else None
            if not isinstance(key, str) or key not in originals:
                continue
            if key in seen:
                matched.pop(key, None)
                continue
            seen.add(key)
            original = originals[key]
            batch, rows = json.loads(payload)
            if (not isinstance(request_id, str) or not request_id.strip() or len(request_id) > 128
                    or batch is not False or not isinstance(rows, list) or len(rows) != 1):
                continue
            row = rows[0]
            if (isinstance(row, dict) and {"planId", "startDate", "endDate"} <= row.keys()
                    <= {"planId", "startDate", "endDate", "planVersion", "project"}
                    and _snapshot_digest(row) == _snapshot_digest({k: original[k] for k in row})
                    and _snapshot_digest(saved) == _snapshot_digest(original)):
                matched[key] = original
        except (TypeError, ValueError, RecursionError):
            continue
    return matched


def _direct_originals(db, sid, tasks):
    originals, plans = {}, {}
    for task in tasks:
        if (task["stationId"] != sid or not task["id"].startswith("prod-")
                or not valid_task_history(task)):
            continue
        # 末次撤派已在流转核对中检查过执行情况。
        if task["history"][-1]["action"] != "withdraw":
            if not _unstarted(task) or db.execute(
                    "SELECT 1 FROM production_approval_requests WHERE stationId=? AND taskId=?",
                    (sid, task["id"])).fetchone():
                continue
        try:
            key = task["planId"], task["planVersion"]
            if key not in plans:
                plans[key] = templates.at_version(db, sid, *key)
            original = _original_assignment(task, plans[key]) if plans[key] else None
            if original:
                originals[task["id"]] = original
        except (Problem, KeyError, TypeError, ValueError, AttributeError, RecursionError):
            continue
    if not originals:
        return {}
    sql = """SELECT requestId,payload,response FROM production_dispatch_requests
        WHERE stationId=? AND instr(payload,'[false,')=1"""
    params = [sid]
    if len(originals) == 1:
        sql += " AND instr(response,?)>0"
        params.append(next(iter(originals)))
    return _direct_receipts(originals, db.execute(sql, params))


def _withdrawal_view(task, original, role):
    view = _task_view(task, original=original)
    candidate = role == "operator" and original is not None and "taskRevision" in view
    return dict(task=view, original=original, candidate=candidate)


def _current_task(db, sid, task_id, body):
    task = _task(db, sid, task_id)
    check(type(body.get("version")) is int, 400, "任务版本须为整数")
    check(body["version"] == task["version"], 409, "记录已变更，请刷新")
    check(valid_task_history(task), 409, "工单流转资料不完整或与当前版本不符，仅可查看，请核实")
    check(not _has_withdrawal(task), 409, "该工单已有撤派记录，仅可查看")
    check(valid_task_items(task), 409, "生产工单执行项或历次填报结果不完整或不一致，仅可查看，请核实")
    if "taskRevision" in body:
        revision = body["taskRevision"]
        check(isinstance(revision, str) and re.fullmatch("[0-9a-f]{64}", revision),
              400, "请提供有效的生产工单核对依据")
        check(revision == _snapshot_digest(task), 409, "生产工单内容已变更，请刷新后重新核对")
    photos.require_available(db, task)
    return task


def _save_task(db, task, event):
    task["history"].append(event)
    changed = db.execute("""
        UPDATE production_tasks SET status=?,result=?,itemResults=?,history=?,startDate=?,endDate=?,
            version=version+1 WHERE stationId=? AND id=? AND version=?""",
        (task["status"], task["result"], json.dumps(task["itemResults"]), json.dumps(task["history"]),
         task["startDate"], task["endDate"], task["stationId"], task["id"], task["version"]))
    check(changed.rowcount == 1, 409, "记录已变更，请刷新")
    task["version"] += 1
    return _task_view(task)


def _withdraw(db, sid, task_id, role, body):
    check(role == "operator", 403, "仅运行员可撤派生产任务")
    fields = {"version", "taskRevision", "reason", "confirmedNotStarted", "confirmedOfflineDrafts"}
    check(body.keys() == fields, 400, "请提交当前工单版本、核对值、撤派原因和两项确认")
    check(body["confirmedNotStarted"] is True and body["confirmedOfflineDrafts"] is True,
          400, "请分别确认现场尚未开工和已协调离线端草稿")
    reason = templates.text(body["reason"], "撤派原因")
    task = _current_task(db, sid, task_id, body)
    original = _direct_originals(db, sid, [task]).get(task_id)
    check(original is not None, 409, "仅可撤派原方案、请求与首版回执均能核实的本站未执行普通直派单")

    # 原计划和已保存的业务字段保持原值，仅在原号追加末次履历。
    before = dict(startDate=task["startDate"], endDate=task["endDate"])
    event = dict(action="withdraw", role=role, at=now(), note=reason, before=before)
    retained = dict(task, history=[*task["history"], event], version=task["version"] + 1)
    check(valid_task_history(retained), 409, "撤派时间或计划与原单履历不符，请核对")
    changed = db.execute("""
        UPDATE production_tasks SET history=?,version=version+1
        WHERE stationId=? AND id=? AND version=? AND status='assigned'""",
        (json.dumps(retained["history"]), sid, task_id, task["version"]))
    check(changed.rowcount == 1, 409, "工单已变更，请刷新后重新核对")
    return _task_view(retained, original=original)


def _reschedule(db, sid, task_id, role, body):
    check(role == "operator", 403, "无调整计划权限")
    check(body.keys() - {"taskRevision"} == {"startDate", "endDate", "version", "reason"},
          400, "请填写计划起止日期、版本及调整原因")
    task = _current_task(db, sid, task_id, body)
    check(task["status"] == "assigned", 409, "仅未执行的任务可调整计划")
    reason = templates.text(body["reason"], "调整原因")
    start, end = _dates(body)
    before = dict(startDate=task["startDate"], endDate=task["endDate"])
    after = dict(startDate=start.isoformat(), endDate=end.isoformat())
    check(before != after, 400, "计划起止日期未发生变化")
    task.update(after)
    event = dict(action="reschedule", role=role, at=now(), note=reason, before=before, after=after)
    return _save_task(db, task, event)


def _prepare_action(db, sid, task_id, role, body, *, with_photos=False):
    action = body.get("action")
    check(isinstance(action, str) and action in _ACTIONS, 400, "生产任务动作无效")
    check(not with_photos or action == "submit", 400, "带图提交仅支持填报生产结果")
    actor, states, dest = _ACTIONS[action]
    check(role == actor, 403, "无操作权限")
    fields = {"action", "version", "note", "itemResults", "taskRevision"}
    if with_photos:
        fields.add("photos")
    check(body.keys() <= fields, 400, "生产任务操作字段无效，带图提交请使用专用入口")
    check(action == "submit" or "itemResults" not in body, 400, "审核不可修改执行结果")
    task = _current_task(db, sid, task_id, body)
    check(task["status"] in states, 409, "当前状态不允许此操作")
    note = _text(body.get("note", ""), required=action != "archive")
    event = dict(action=action, role=role, at=now(), note=note)
    if action == "submit":
        task["result"] = note
        task["itemResults"] = _results(task["items"], body, note)
        event["itemResults"] = task["itemResults"]
        if with_photos:
            event["photos"] = photos.save(db, task, body.get("photos"))
    task["status"] = dest
    return task, event


def _review(db, sid, role, body):
    check(role == "reviewer", 403, "无批量审核权限")
    action = body.get("action")
    check(body.keys() <= {"items", "action", "note"} and action in ("archive", "return"),
          400, "请选择归档或退回，不可改写填报项")
    note = _text(body.get("note", ""), required=action == "return")
    seen = set()

    def review(row, index):
        check(isinstance(row, dict) and row.keys() - {"taskRevision"} == {"id", "version"},
              400, "请提供任务编号及版本")
        task_id = row["id"]
        check(isinstance(task_id, str) and task_id.strip(), 400, "任务编号无效")
        check(task_id not in seen, 400, "不可重复审核同一任务")
        seen.add(task_id)
        fields = dict(row, action=action, note=note)
        del fields["id"]
        return _prepare_action(db, sid, task_id, role, fields)

    # 所有行均通过原单核对后才开始写，后续写失败仍由外层保存点回滚。
    pending = _batch(body.get("items"), review)
    return dict(tasks=[_save_task(db, task, event) for task, event in pending])


@contextmanager
def _atomic(db):
    # 服务持有外层事务。即使调用方在事务内部捕获错误，也不能留下半批数据。
    if not db.in_transaction:
        db.begin_write()
    db.execute("SAVEPOINT production_write")
    try:
        yield
    except Exception:
        db.execute("ROLLBACK TO production_write")
        raise
    finally:
        db.execute("RELEASE production_write")


def handle(db, method, sid, tail, query, role, body):
    """调用方负责站点鉴权和写事务，生产任务与巡检任务分别存储。"""
    check(station_allowed(db, role, sid), 403, "无该站权限")
    if tail == ["dispatch", "import"]:
        check(role == "operator", 403, "仅本站运行员可导入生产任务")
        check(not query, 400, "生产任务导入不接受查询参数")
        if method == "GET":
            return csv_io.sample(sid, templates.plans(db, sid, {}))
        check(method == "POST", 405, "请下载样表或提交生产任务 CSV")
    if tail == ["plans", "export"]:
        check(method == "GET", 405, "生产方案清单仅供下载")
        scope, filters = templates.plan_scope(query)
        rows = templates.export_plans(db, sid, filters, include_stopped=scope != "available")
        return csv_io.export(sid, rows, show_availability=scope is not None)
    if method == "GET":
        if not tail:
            check(not query)
            return dict(templates.catalog(db, sid), tasks=_tasks(db, sid, {}),
                        newPlanApproval=True, batchApproval=True, workTaskSupport=True)
        if len(tail) == 3 and tail[0] == "plans" and tail[2] == "history":
            check(not query)
            return templates.history(db, sid, tail[1])
        if len(tail) == 3 and tail[0] == "plans" and tail[2] == "stop-impact":
            check(not query, 400, "停止新派须核对整份生产方案")
            return _stop_impact(db, templates.current(db, sid, tail[1]))
        if len(tail) == 3 and tail[0] == "plans" and tail[2] == "retire-impact":
            check(query.keys() == {"workTaskId"} and len(query["workTaskId"]) == 1
                  and query["workTaskId"][0].strip(), 400, "请按原号核对一条追加工作任务")
            return _stop_impact(db, templates.current(db, sid, tail[1]), work_id=query["workTaskId"][0])
        if len(tail) == 3 and tail[0] == "plans" and tail[2] == "tasks":
            check("planId" not in query, 400, "方案编号请使用路径中的原号")
            templates.version(db, sid, tail[1])
            rows = _tasks(db, sid, dict(query, planId=[tail[1]]), scope="history")
            return dict(stationId=sid, planId=tail[1], tasks=rows, counts=_plan_counts(rows))
        if tail == ["withdrawals"]:
            return _tasks(db, sid, query, scope="withdrawn")
        if len(tail) == 3 and tail[:2] == ["requests", "review"]:
            check(not query, 400, "预审回执查询不接受筛选参数")
            return approvals.receipt(db, sid, role, tail[2])
        if tail[0] == "requests" and len(tail) <= 2:
            check(not query, 400, "预审查询不接受筛选参数")
            return approvals.read(db, sid, tail[1] if len(tail) == 2 else None)
        if tail[0] == "plans":
            if len(tail) == 1:
                scope, filters = templates.plan_scope(query)
                return templates.plans(db, sid, filters, versioned=scope is not None,
                                       include_stopped=scope != "available")
            if len(tail) == 2:
                if not query or query == {"version": ["current"]}:
                    return templates.current(db, sid, tail[1], versioned=bool(query))
                check(query.keys() == {"version"} and len(query["version"]) == 1
                      and re.fullmatch("[1-9][0-9]{0,15}", query["version"][0]), 400, "方案版本无效")
                plan = templates.at_version(db, sid, tail[1], int(query["version"][0]))
                check(plan, 404, "本站没有该版生产方案")
                return plan
        if tail[0] == "tasks":
            if len(tail) == 4 and tail[2] == "photos":
                check(not query, 400, "照片读取不接受查询参数")
                return photos.download(db, _task(db, sid, tail[1]), tail[3])
            if len(tail) == 1:
                return _tasks(db, sid, query)
            if len(tail) == 2 or (len(tail) == 3 and tail[2] == "withdrawal"):
                check(not query)
                task = photos.inspect(db, _task(db, sid, tail[1]))
                original = None
                if len(tail) == 3 or _has_withdrawal(task):
                    original = _direct_originals(db, sid, [task]).get(task["id"])
                if len(tail) == 3:
                    return _withdrawal_view(task, original, role)
                return _task_view(task, original=original)
    if method in ("POST", "PUT"):
        check(not query and isinstance(body, dict))
        with _atomic(db):
            if method == "PUT":
                if len(tail) == 2 and tail[0] == "plans":
                    return templates.save(db, sid, role, body, tail[1], read_impact=_stop_impact)
                if len(tail) == 2 and tail[0] == "tasks":
                    return _reschedule(db, sid, tail[1], role, body)
            elif tail == ["plans"]:
                return templates.save(db, sid, role, body)
            elif tail == ["requests"]:
                return approvals.submit(db, sid, role, body, _plan_snapshot)
            elif tail == ["requests", "with-plan"]:
                return approvals.submit(db, sid, role, body, _plan_snapshot, with_plan=True)
            elif tail == ["requests", "review"]:
                return approvals.review(db, sid, role, body, _plan_snapshot, _issue, _batch)
            elif len(tail) == 3 and tail[0] == "requests" and tail[2] == "actions":
                return approvals.act(db, sid, tail[1], role, body, _plan_snapshot, _issue)
            elif tail in (["tasks"], ["dispatch"], ["dispatch", "import"]):
                batch = tail[0] == "dispatch"
                result = _dispatch(db, sid, role, body, batch=batch, from_csv=len(tail) == 2)
                if not batch:
                    return _task_view(result)
                # 项目部跨站派发以无请求号的站内批次构造原始回执，不能改变其预览摘要。
                if not body["preview"] and "requestId" in body:
                    for task in result["tasks"]:
                        _task_view(task)
                return result
            elif tail == ["review"]:
                return _review(db, sid, role, body)
            elif len(tail) == 3 and tail[0] == "tasks" and tail[2] == "withdraw":
                return _withdraw(db, sid, tail[1], role, body)
            elif len(tail) == 3 and tail[0] == "tasks" and tail[2] in ("actions", "submissions"):
                task, event = _prepare_action(db, sid, tail[1], role, body, with_photos=tail[2] == "submissions")
                return _save_task(db, task, event)
    raise Problem(404, "生产资源不存在")
