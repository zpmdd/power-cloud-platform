"""电力云平台 · 非巡检生产任务。方案和执行项均为虚构样例。"""
import json
import re
from datetime import date
from uuid import uuid4

from domain import Problem, check, now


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
    for sid in ("S1", "S2"):
        db.executemany("INSERT OR IGNORE INTO production_plans VALUES(?,?,?,?,?,?,?,?)", [
            (sid, sid + "-PP1", "月度生产资料计划（虚构）", "汇总当月生产记录",
             "资料整理", "逐月", json.dumps(list(range(1, 13))),
             json.dumps([dict(id="summary", label="整理结果", type="text")])),
            (sid, sid + "-PP2", "季度培训计划（虚构）", "整理班组培训记录",
             "培训", "季度", json.dumps([2, 5, 8, 11]),
             json.dumps([dict(id="attendees", label="实到人数", type="integer", min=0, max=10000),
                         dict(id="record", label="培训记录", type="choice", options=["已整理", "待补齐"])])),
        ])


def _decode(row):
    data = dict(row)
    for key in ("items", "months", "itemResults", "history"):
        if key in data:
            data[key] = json.loads(data[key])
    return data


def _get(db, sid, resource, key):
    row = db.execute(f"SELECT * FROM production_{resource} WHERE stationId=? AND id=?",
                     (sid, key)).fetchone()
    check(row, 404, "生产方案不存在" if resource == "plans" else "生产任务不存在")
    return _decode(row)


def _list(db, sid, resource, query):
    # 表名和筛选表达式仅来自模块内的固定选项。
    filters = {"category": "category=?", "q": "instr(name,?) OR instr(title,?)"}
    if resource == "tasks":
        filters.update(planId="planId=?", status="status=?", year="substr(startDate,1,4)=?",
                       month="substr(startDate,1,7)=?", q="instr(planName,?) OR instr(title,?)")
    where, params = ["stationId=?"], [sid]
    for key, values in query.items():
        check(key in filters and len(values) == 1 and values[0].strip(), 400, "查询条件无效")
        value = values[0].strip()
        if key == "year":
            check(re.fullmatch(r"[1-9][0-9]{3}", value), 400, "年度无效")
        if key == "month":
            check(re.fullmatch(r"[1-9][0-9]{3}-(0[1-9]|1[0-2])", value), 400, "月份无效")
        if key == "status":
            check(value in {"assigned", "submitted", "returned", "archived"}, 400, "任务状态无效")
        where.append("(" + filters[key] + ")")
        params.extend([value, value] if key == "q" else [value])
    order = "id" if resource == "plans" else "rowid DESC"
    sql = f"SELECT * FROM production_{resource} WHERE {' AND '.join(where)} ORDER BY {order}"
    return [_decode(row) for row in db.execute(sql, params)]


def _date(value):
    check(isinstance(value, str) and re.fullmatch(r"[1-9][0-9]{3}-[0-9]{2}-[0-9]{2}", value),
          400, "请填写 YYYY-MM-DD 格式的计划日期")
    try:
        return date.fromisoformat(value)
    except ValueError:
        raise Problem(400, "计划日期无效") from None


def _assign(db, sid, role, body):
    check(role == "operator", 403, "无下达权限")
    check(body.keys() <= {"planId", "startDate", "endDate"})
    plan_id = body.get("planId")
    check(isinstance(plan_id, str) and plan_id.strip(), 400, "请选择生产方案")
    plan = _get(db, sid, "plans", plan_id)
    check(plan["items"], 400, "生产方案缺少执行项")
    check(("startDate" in body) == ("endDate" in body), 400, "请同时填写计划起止日期")
    start = _date(body.get("startDate", "2026-11-01"))
    end = _date(body.get("endDate", "2026-11-30"))
    check(start <= end and start.month in plan["months"], 400, "计划日期顺序或执行月份无效")
    task_id = "prod-" + uuid4().hex
    history = [dict(action="assign", role=role, at=now(), note=plan["name"])]
    # 下达时保存工作内容及执行项，后续查询不依赖模板现值。
    db.execute("""
        INSERT INTO production_tasks(
            stationId,id,planId,planName,title,category,cycle,items,startDate,endDate,
            status,result,itemResults,version,history)
        VALUES(?,?,?,?,?,?,?,?,?,?,'assigned','','{}',1,?)""",
        (sid, task_id, plan_id, plan["name"], plan["title"], plan["category"], plan["cycle"],
         json.dumps(plan["items"]), start.isoformat(), end.isoformat(), json.dumps(history)))
    return _get(db, sid, "tasks", task_id)


def _text(value, required=True):
    check(isinstance(value, str) and len(value) <= 1000, 400, "说明须为不超过 1000 字的文本")
    check(not required or value.strip(), 400, "请填写说明")
    return value.strip()


def _results(items, body, note):
    if len(items) == 1 and items[0]["type"] == "text" and "itemResults" not in body:
        return {items[0]["id"]: note}
    values = body.get("itemResults")
    check(items and isinstance(values, dict) and values.keys() == {item["id"] for item in items},
          400, "请按方案逐项填报")
    results = {}
    for item in items:
        key = item["id"]
        value = values[key]
        if item["type"] == "text":
            value = _text(value)
        elif item["type"] == "integer":
            check(type(value) is int and item["min"] <= value <= item["max"], 400, "人数无效")
        elif item["type"] == "choice":
            check(value in item["options"], 400, "请选择有效选项")
        else:
            raise Problem(400, "执行项类型无效")
        results[key] = value
    return results


def _act(db, sid, task_id, role, body):
    action = body.get("action")
    check(isinstance(action, str) and action in _ACTIONS, 400, "生产任务动作无效")
    actor, states, dest = _ACTIONS[action]
    check(role == actor, 403, "无操作权限")
    check(body.keys() <= {"action", "version", "note", "itemResults"})
    check(action == "submit" or "itemResults" not in body, 400, "审核不可修改执行结果")
    task = _get(db, sid, "tasks", task_id)
    check(type(body.get("version")) is int)
    check(body["version"] == task["version"], 409, "记录已变更，请刷新")
    check(task["status"] in states, 409, "当前状态不允许此操作")
    note = _text(body.get("note", ""), required=action != "archive")
    event = dict(action=action, role=role, at=now(), note=note)
    if action == "submit":
        task["result"] = note
        task["itemResults"] = _results(task["items"], body, note)
        event["itemResults"] = task["itemResults"]
    task["history"].append(event)
    changed = db.execute("""
        UPDATE production_tasks SET status=?,result=?,itemResults=?,history=?,version=version+1
        WHERE stationId=? AND id=? AND version=?""",
        (dest, task["result"], json.dumps(task["itemResults"]), json.dumps(task["history"]),
         sid, task_id, task["version"]))
    check(changed.rowcount == 1, 409, "记录已变更，请刷新")
    return _get(db, sid, "tasks", task_id)


def handle(db, method, sid, tail, query, role, body):
    """调用方负责站点鉴权和写事务，生产任务与巡检任务分别存储。"""
    if method == "GET":
        if not tail:
            check(not query)
            return dict(stationId=sid, plans=_list(db, sid, "plans", {}),
                        tasks=_list(db, sid, "tasks", {}))
        if tail[0] in ("plans", "tasks"):
            if len(tail) == 1:
                return _list(db, sid, tail[0], query)
            if len(tail) == 2:
                check(not query)
                return _get(db, sid, tail[0], tail[1])
    if method == "POST":
        check(not query and isinstance(body, dict))
        if tail == ["tasks"]:
            return _assign(db, sid, role, body)
        if len(tail) == 3 and tail[0] == "tasks" and tail[2] == "actions":
            return _act(db, sid, tail[1], role, body)
    raise Problem(404, "生产资源不存在")
