"""电力云平台巡检查询。任务及动作历史均由站点 tasks 接口维护。"""
import json
import re
from collections import Counter, defaultdict
from datetime import date

from domain import Problem, SCOPES, check, plans


STATUSES = ("assigned", "submitted", "returned", "archived")


def initialize(db):
    """只读已有任务，无需创建表或添加示例任务。"""


def _filters(query, plan_ids):
    fields = {"planId", "status", "year", "month", "startDate", "endDate"}
    check(query.keys() <= fields, 400, "查询参数无效")
    for values in query.values():
        check(len(values) == 1 and values[0].strip(), 400, "参数须为单个非空值")
    filters = {key: values[0] for key, values in query.items()}
    if "planId" in filters:
        check(filters["planId"] in plan_ids, 400, "方案无效")
    if "status" in filters:
        check(filters["status"] in STATUSES, 400, "任务状态无效")

    start, end = filters.get("startDate"), filters.get("endDate")
    check(sum(("year" in filters, "month" in filters, bool(start or end))) <= 1,
          400, "年度、月份和日期范围只能选一种")
    if "year" in filters:
        check(re.fullmatch(r"[1-9][0-9]{3}", filters["year"]), 400, "年度无效")
    if "month" in filters:
        check(re.fullmatch(r"[1-9][0-9]{3}-(0[1-9]|1[0-2])", filters["month"]),
              400, "月份无效")
    for day in (start, end):
        if day:
            try:
                check(date.fromisoformat(day).isoformat() == day, 400, "日期无效")
            except ValueError:
                raise Problem(400, "日期无效") from None
    check(not (start and end) or start <= end, 400, "起始日不能晚于结束日")
    return filters


def _metrics(history):
    actions = Counter(event["action"] for event in history)
    return dict(assignedAt=history[0]["at"], updatedAt=history[-1]["at"],
                submitCount=actions["submit"], returnCount=actions["return"])


def _items(db, sid, filters):
    period = filters.get("year") or filters.get("month", "")
    start, end = filters.get("startDate"), filters.get("endDate")
    for row in db.execute("SELECT data FROM tasks WHERE station=? ORDER BY rowid DESC", (sid,)):
        task = json.loads(row["data"])
        if any(key in filters and task[key] != filters[key] for key in ("planId", "status")):
            continue
        history = task.pop("history")
        # 派单时间由 domain.now() 按东八区写入。后续动作不改变任务所属日期。
        day = history[0]["at"][:10]
        if not day.startswith(period) or (start and day < start) or (end and day > end):
            continue
        yield {**task, **_metrics(history)}


def _summary(items):
    total = len(items)
    by_status = dict.fromkeys(STATUSES, 0)
    for item in items:
        by_status[item["status"]] += 1
    executed = sum(item["submitCount"] > 0 for item in items)
    return dict(total=total, byStatus=by_status, executedCount=executed,
                returnedTaskCount=sum(item["returnCount"] > 0 for item in items),
                returnCount=sum(item["returnCount"] for item in items),
                executionRate=round(100 * executed / total, 2) if total else None,
                archiveRate=round(100 * by_status["archived"] / total, 2) if total else None)


def handle(db, method, sid, tail, query, role, body):
    check(sid in SCOPES.get(role, ()), 403, "无该站权限")
    check(method == "GET", 403, "巡检统计仅供查询")
    if len(tail) == 2 and tail[1] == "history":
        check(not query, 400, "单条任务历史不接受筛选参数")
        row = db.execute("SELECT data FROM tasks WHERE station=? AND id=?",
                         (sid, tail[0])).fetchone()
        check(row, 404, "任务不存在")
        task = json.loads(row["data"])
        return {**task, **_metrics(task["history"])}

    check(tail in ([], ["report"]), 404, "资源不存在")
    names = {p["id"]: p["name"] for p in plans(sid)}
    filters = _filters(query, names)
    items = list(_items(db, sid, filters))
    result = dict(stationId=sid, summary=_summary(items))
    if not tail:
        return dict(result, items=items)

    by_plan, by_month = defaultdict(list), defaultdict(list)
    for item in items:
        by_plan[item["planId"]].append(item)
        by_month[item["assignedAt"][:7]].append(item)
    result["byPlan"] = [
        dict(planId=pid, planName=name, **_summary(by_plan[pid]))
        for pid, name in names.items() if "planId" not in filters or pid == filters["planId"]
    ]
    result["byMonth"] = [
        dict(month=month, **_summary(by_month[month])) for month in sorted(by_month)
    ]
    return result
