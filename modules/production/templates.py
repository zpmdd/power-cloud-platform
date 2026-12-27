"""站内生产方案的维护与版本快照。可选说明随版本保存，兼容原方案表。"""
import json
import re
from uuid import uuid4

from domain import Problem, check, check_snapshot, now, report_snapshot


_FIELDS = {"name", "title", "category", "cycle", "months", "items"}
_REVISION_FIELDS = ("enabled", "workTasks", "retiredWorkTaskIds")


def initialize(db):
    db.execute("""
        CREATE TABLE IF NOT EXISTS production_plan_revisions(
            stationId TEXT NOT NULL, planId TEXT NOT NULL, version INTEGER NOT NULL,
            role TEXT, at TEXT, reason TEXT NOT NULL, snapshot TEXT NOT NULL,
            PRIMARY KEY(stationId,planId,version),
            FOREIGN KEY(stationId,planId) REFERENCES production_plans(stationId,id))""")


def seed_revisions(db):
    # 老库和预置方案没有创建人、时间。只补首版，不推测历史。
    rows = db.execute("""
        SELECT p.* FROM production_plans p WHERE NOT EXISTS (
            SELECT 1 FROM production_plan_revisions r
            WHERE r.stationId=p.stationId AND r.planId=p.id)""")
    columns = [column[0] for column in rows.description]
    for row in rows.fetchall():
        plan = dict(zip(columns, row))
        plan.update(version=1, months=json.loads(plan["months"]), items=json.loads(plan["items"]))
        _record(db, plan, None, "初始方案")


def _record(db, plan, role, reason):
    db.execute("""
        INSERT INTO production_plan_revisions
            (stationId,planId,version,role,at,reason,snapshot) VALUES(?,?,?,?,?,?,?)""",
        (plan["stationId"], plan["id"], plan["version"], role, now() if role else None,
         reason, json.dumps(plan, ensure_ascii=False)))


def _read_snapshot(data):
    plan = json.loads(data)
    plan.setdefault("description", "")
    return plan


def available(plan):
    # 旧版没有启停字段。只判断这一版，不从上一版寻找可派替代。
    return plan.get("enabled", True) is True


def require_available(plan):
    check(available(plan), 409, "生产方案已停止新派，请核对其他可用方案")


def _current_plan(row, versioned):
    """只有当前编排排除已退出的任务，旧版回查直接使用原快照。"""
    plan = dict(row)
    saved = _read_snapshot(plan.pop("snapshot"))
    plan["description"] = saved["description"]
    if versioned:
        plan.update({key: saved[key] for key in _REVISION_FIELDS if key in saved})
        if plan.get("retiredWorkTaskIds"):
            retired = set(plan["retiredWorkTaskIds"])
            plan["workTasks"] = [task for task in plan.get("workTasks", []) if task["id"] not in retired]
    else:
        if "enabled" in saved:
            plan["enabled"] = saved["enabled"]
        del plan["version"]
        if not plan["description"]:
            del plan["description"]
    plan["months"] = json.loads(plan["months"])
    plan["items"] = json.loads(plan["items"])
    return plan


def plan_scope(query):
    filters = query.copy()
    scope = filters.pop("scope", None)
    check(scope is None or scope in (["all"], ["available"]), 400, "方案范围无效")
    return (scope[0] if scope else None), filters


def _filters(query):
    check(query.keys() <= {"q", "category"} and
          all(len(values) == 1 and values[0].strip() for values in query.values()),
          400, "查询条件无效")
    return query.get("q", [""])[0].strip(), query.get("category", [""])[0].strip()


def _matches_keyword(plan, keyword):
    return not keyword or any(keyword in plan.get(k, "") for k in ("name", "title", "description"))


def plans(db, sid, query, *, plan_id=None, versioned=True, include_stopped=False):
    keyword, category = _filters(query)
    # 基础字段仍以原方案表为准，从最新版本取说明及独立工作任务。
    sql = """
        SELECT p.*, r.version, r.snapshot FROM production_plans p
        JOIN production_plan_revisions r ON r.stationId=p.stationId AND r.planId=p.id
            AND r.version=(SELECT MAX(version) FROM production_plan_revisions
                           WHERE stationId=p.stationId AND planId=p.id)
        WHERE p.stationId=?"""
    args = [sid]
    if plan_id is not None:
        sql += " AND p.id=?"
        args.append(plan_id)
    if category:
        sql += " AND p.category=?"
        args.append(category)
    result = []
    for row in db.execute(sql + " ORDER BY p.id", args):
        plan = _current_plan(row, versioned)
        if (include_stopped or available(plan)) and _matches_keyword(plan, keyword):
            result.append(plan)
    return result


def catalog(db, sid):
    return _catalog_view(sid, plans(db, sid, {}, include_stopped=True))


def _catalog_view(sid, rows):
    # 页面从整份本站方案目录筛选。工单及预审流转不改变方案版本。
    data = dict(stationId=sid, plans=rows)
    data["plansSnapshot"] = report_snapshot(data)
    data["availablePlanIds"] = [plan["id"] for plan in rows if available(plan)]
    return data


def export_plans(db, sid, query, *, include_stopped=True):
    if "snapshot" not in query:
        return plans(db, sid, query, include_stopped=include_stopped)
    filters = query.copy()
    requested = filters.pop("snapshot")
    keyword, category = _filters(filters)
    data = catalog(db, sid)
    check_snapshot(requested, data["plansSnapshot"])
    return [p for p in data["plans"] if (include_stopped or available(p))
            and (not category or p["category"] == category)
            and _matches_keyword(p, keyword)]


def current(db, sid, plan_id, *, versioned=True):
    rows = plans(db, sid, {}, plan_id=plan_id, versioned=versioned, include_stopped=True)
    check(rows, 404, "生产方案不存在")
    return rows[0]


def at_version(db, sid, plan_id, number):
    row = db.execute("""SELECT snapshot FROM production_plan_revisions
        WHERE stationId=? AND planId=? AND version=?""", (sid, plan_id, number)).fetchone()
    return _read_snapshot(row[0]) if row else None


def history(db, sid, plan_id):
    rows = db.execute("""
        SELECT version,role,at,reason,snapshot FROM production_plan_revisions
        WHERE stationId=? AND planId=? ORDER BY version""", (sid, plan_id))
    events = [dict(version=v, role=role, at=at, reason=reason, plan=_read_snapshot(data))
              for v, role, at, reason, data in rows]
    check(events, 404, "生产方案不存在")
    return events


def version(db, sid, plan_id):
    current = db.execute("""
        SELECT MAX(version) FROM production_plan_revisions
        WHERE stationId=? AND planId=?""", (sid, plan_id)).fetchone()[0]
    check(current, 404, "生产方案不存在")
    return current


def text(value, label):
    check(isinstance(value, str) and value.strip() and len(value) <= 1000,
          400, f"{label}不能为空且最多 1000 字")
    return value.strip()


def _items(items):
    check(isinstance(items, list) and items, 400, "请至少设置一个执行项")
    seen, result = set(), []
    for index, item in enumerate(items, 1):
        label = f"第 {index} 个执行项"
        check(isinstance(item, dict), 400, label + "格式无效")
        key, kind = item.get("id"), item.get("type")
        check(isinstance(key, str) and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]{0,63}", key),
              400, label + "编号无效")
        check(key not in seen, 400, label + "编号重复")
        seen.add(key)
        field = dict(id=key, label=text(item.get("label"), label + "名称"), type=kind)
        if kind == "integer":
            lo, hi = item.get("min"), item.get("max")
            check(type(lo) is int and type(hi) is int and 0 <= lo <= hi <= 2**53 - 1,
                  400, label + "整数范围无效")
            field.update(min=lo, max=hi)
        elif kind == "choice":
            options = item.get("options")
            check(isinstance(options, list) and options, 400, label + "需要备选值")
            options = [text(option, label + "选项") for option in options]
            check(len(set(options)) == len(options), 400, label + "选项重复")
            field["options"] = options
        else:
            check(kind == "text", 400, label + "填报类型无效")
        check(item.keys() == field.keys(), 400, label + "字段与填报类型不匹配")
        result.append(field)
    return result


def valid_items(items):
    """冻结项须已符合保存时的全部约束，不能靠重新整理名称或选项让异常记录通过。"""
    try:
        return _items(items) == items
    except Problem:
        return False


def _check_fields(body, editing):
    expected = _FIELDS | {"version", "reason"} if editing else _FIELDS
    check(isinstance(body, dict) and body.keys() - {"description"} == expected,
          400, "请检查生产方案字段是否齐全")


def _plan_text(value, label):
    value = text(value, label)
    check(len(value) <= 224, 400, f"{label}最多 224 字（不计首尾空白）")
    return value


def _values(body, previous_description=""):
    description = body.get("description", previous_description)
    check(isinstance(description, str) and len(description) <= 300,
          400, "方案说明须为不超过 300 字的文本")
    return dict(name=_plan_text(body["name"], "方案名称"),
                description=description.strip(), **_work_values(body))


def _work_values(body):
    months = body["months"]
    check(isinstance(months, list) and months and
          all(type(m) is int and 1 <= m <= 12 for m in months)
          and len(months) == len(set(months)), 400, "请填写不重复的 1 至 12 月执行月份")
    return dict(title=text(body["title"], "任务标题"),
                category=_plan_text(body["category"], "任务类别"),
                cycle=_plan_text(body["cycle"], "执行周期"),
                months=sorted(months), items=_items(body["items"]))


def _work_index(plan, work_id):
    check(isinstance(work_id, str) and work_id.strip(), 400, "请选择一条有编号的追加工作任务")
    index = next((i for i, task in enumerate(plan.get("workTasks", [])) if task["id"] == work_id), None)
    check(index is not None and work_id not in plan.get("retiredWorkTaskIds", []),
          409, "所选工作任务已变化，请刷新方案")
    return index


def _retired_work_revision(plan, work_id):
    """只改变下一版编排。退出前的任务和执行项仍按原方案版、原任务号回看。"""
    index = _work_index(plan, work_id)
    tasks = plan["workTasks"]
    return dict(plan, version=plan["version"] + 1, workTasks=tasks[:index] + tasks[index + 1:],
                retiredWorkTaskIds=[*plan.get("retiredWorkTaskIds", []), work_id])


def revise_work_task(plan, change):
    """只追加或完整修订一条任务，主任务及其他任务保留在同版方案中。"""
    check(isinstance(change, dict) and change.keys() - {"id"} == _FIELDS - {"name"},
          400, "请核对方案内工作任务字段")
    fields = _work_values(change)
    tasks = list(plan.get("workTasks", []))
    if "id" in change:
        index = _work_index(plan, change["id"])
        tasks[index] = dict(fields, id=change["id"])
    else:
        key = "work-" + uuid4().hex
        check(key not in plan.get("retiredWorkTaskIds", []) and all(task["id"] != key for task in tasks),
              409, "工作任务编号已使用，请重新追加")
        tasks.append(dict(fields, id=key))
    return dict(plan, version=plan["version"] + 1, workTasks=tasks)


def select_work_task(plan, work_id):
    index = _work_index(plan, work_id)
    task = plan["workTasks"][index]
    # 下达仍引用原方案编号，按所选任务的月份和必填执行项核对。
    return dict(plan, **{key: task[key] for key in _FIELDS - {"name"}})


def dispatch_work(snapshot, work):
    """单次下达可补充执行项，不替换方案中已有的要求。"""
    fields = {"year", "title", "category", "cycle", "remark", "extraItems"}
    check(isinstance(work, dict) and work.keys() == fields, 400, "请核对本次下达的任务字段")
    check(isinstance(work["year"], str) and re.fullmatch(r"[1-9][0-9]{3}", work["year"]),
          400, "请填写四位年度")
    check(isinstance(work["remark"], str) and len(work["remark"]) <= 1000, 400, "备注最多 1000 字")
    check(isinstance(work["extraItems"], list), 400, "请核对新增执行项")
    return dict(snapshot, workYear=work["year"], dispatchRemark=work["remark"].strip(),
                title=text(work["title"], "工作任务"), category=_plan_text(work["category"], "任务类别"),
                cycle=_plan_text(work["cycle"], "执行周期"),
                items=_items(snapshot["items"] + work["extraItems"]))


def initial_for_retry(db, sid, plan_id, body):
    """同一请求只对照创建时的快照。后来改名、修订或重提均不改变首次响应中的方案。"""
    _check_fields(body, False)
    expected = dict(stationId=sid, id=plan_id, version=1, **_values(body))
    check(at_version(db, sid, plan_id, 1) == expected, 409, "无法按相同请求标识核对首次新增方案")
    return expected


def stop_source(plan, saved):
    """停止新派或退出追加任务只沿用完整原版，不用目录投影重建或补齐原件。"""
    require_available(plan)
    message = "方案原版与当前编排不一致或内容不完整，请核对"
    check(saved and report_snapshot(saved) == report_snapshot(plan), 409, message)
    try:
        check(type(saved["version"]) is int and saved["version"] > 0, 409, message)
        check(all(saved[k] == value for k, value in _values(saved).items()), 409, message)
        tasks = saved.get("workTasks", [])
        retired = saved.get("retiredWorkTaskIds", [])
        check(isinstance(tasks, list) and isinstance(retired, list), 409, message)
        ids = [task["id"] for task in tasks] + retired
        check(all(isinstance(key, str) and key.strip() for key in ids) and len(ids) == len(set(ids)),
              409, message)
        for task in tasks:
            check(task == dict(_work_values(task), id=task["id"]), 409, message)
    except (Problem, KeyError, TypeError):
        raise Problem(409, message) from None
    return saved


def _stopped_revision(plan):
    return dict(plan, version=plan["version"] + 1, enabled=False)


def save(db, sid, role, body, plan_id=None, *, read_impact=None):
    check(role == "operator", 403, "无生产方案维护权限")
    editing = plan_id is not None
    work_change = editing and isinstance(body, dict) and "workTask" in body
    scope_change = editing and isinstance(body, dict) and "action" in body
    reason_label = "修改原因"
    if scope_change:
        retiring = body["action"] == "retireWorkTask"
        check(retiring or body["action"] == "stopDispatch", 400, "生产方案修订动作无效")
        reason_label = "退出编排原因" if retiring else "停止新派原因"
        fields = {"action", "stationId", "id", "name", "version", "confirmed", "reason", "impactSnapshot"}
        if retiring:
            fields.add("workTaskId")
        check(body.keys() == fields and body["confirmed"] is True and read_impact is not None,
              400, "请单独确认一条追加工作任务退出编排" if retiring else "请单独确认整份生产方案停止新派")
        if retiring:
            check(isinstance(body["workTaskId"], str) and body["workTaskId"].strip(),
                  400, "请选择一条有编号的追加工作任务")
        check(isinstance(body["impactSnapshot"], str) and re.fullmatch("[a-f0-9]{64}", body["impactSnapshot"]),
              400, "请先核对退出编排的影响范围" if retiring else "请先核对停止新派的影响范围")
    elif work_change:
        check(body.keys() == {"workTask", "version", "reason"}, 400, "请单独修订方案内工作任务")
    else:
        _check_fields(body, editing)
    description = ""
    if editing:
        previous = current(db, sid, plan_id)
        old_version = previous["version"]
        description = previous["description"]
        check(type(body["version"]) is int, 400, "方案版本须为整数")
        check(body["version"] == old_version, 409, "方案已变更，请刷新")
        check(available(previous), 409, "生产方案已停止新派，仅供查阅")
        reason = text(body["reason"], reason_label)
        if scope_change:
            check(body["stationId"] == sid == previous["stationId"] and body["id"] == plan_id == previous["id"]
                  and body["name"] == previous["name"], 409, "所选生产方案与本站原件不符，请刷新核对")
            impact = read_impact(db, previous, work_id=body.get("workTaskId"))
            check(impact["impactSnapshot"] is not None, 409, "方案关联数量尚未核清，请核对原单")
            check(body["impactSnapshot"] == impact["impactSnapshot"], 409, "方案影响范围已变化，请重新核对")
            plan = (_retired_work_revision(impact["plan"], body["workTaskId"]) if retiring
                    else _stopped_revision(impact["plan"]))
        elif work_change:
            plan = revise_work_task(previous, body["workTask"])
        if scope_change or work_change:
            _record(db, plan, role, reason)
            return plan
    else:
        old_version, plan_id, reason = 0, "prod-plan-" + uuid4().hex, "新增方案"
    plan = dict(stationId=sid, id=plan_id, version=old_version + 1, **_values(body, description))
    if editing:
        plan.update({key: previous[key] for key in _REVISION_FIELDS if key in previous})
    other = db.execute("SELECT 1 FROM production_plans WHERE stationId=? AND name=? AND id<>?",
                       (sid, plan["name"], plan_id)).fetchone()
    check(not other, 409, "本站已有同名生产方案")
    params = dict(plan, months=json.dumps(plan["months"]), items=json.dumps(plan["items"]))
    if editing:
        db.execute("""
            UPDATE production_plans SET name=:name,title=:title,category=:category,cycle=:cycle,
                months=:months,items=:items WHERE stationId=:stationId AND id=:id""", params)
    else:
        db.execute("""
            INSERT INTO production_plans(stationId,id,name,title,category,cycle,months,items)
            VALUES(:stationId,:id,:name,:title,:category,:cycle,:months,:items)""", params)
    _record(db, plan, role, reason)
    return plan
