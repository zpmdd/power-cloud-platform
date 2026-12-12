"""电力云平台巡检查询。任务及动作历史均由站点 tasks 接口维护。"""
import json
import re
from collections import Counter, defaultdict
from datetime import date
from decimal import Decimal, ROUND_HALF_UP
from hashlib import sha256

from domain import Problem, SCOPES, check, plans
from modules import production

from .execution import export_csv, selection


STATUSES = ("assigned", "submitted", "returned", "archived")


def initialize(db):
    """只读已有任务，无需创建表或添加示例任务。"""


def _valid_day(value):
    try:
        return isinstance(value, str) and date.fromisoformat(value).isoformat() == value
    except ValueError:
        return False


def _range(start, end, label):
    check(all(day is None or _valid_day(day) for day in (start, end)), 400, f"{label}日期无效")
    check(not (start and end) or start <= end, 400, f"{label}起始日不能晚于结束日")


def _filters(query, plan_ids):
    fields = {"planId", "status", "year", "month", "startDate", "endDate",
              "plannedStartDate", "plannedEndDate", "workPlan"}
    check(query.keys() <= fields, 400, "查询参数无效")
    for values in query.values():
        check(len(values) == 1 and values[0].strip(), 400, "参数须为单个非空值")
    filters = {key: values[0] for key, values in query.items()}
    if "planId" in filters:
        check(filters["planId"] in plan_ids, 400, "方案无效")
    if "status" in filters:
        check(filters["status"] in STATUSES, 400, "任务状态无效")
    if "workPlan" in filters:
        name = filters["workPlan"]
        check(len(name) <= 80 and not re.search(r"[\x00-\x1f\ud800-\udfff]", name),
              400, "工作计划须为单行文本，最多 80 字")

    start, end = filters.get("startDate"), filters.get("endDate")
    check(sum(("year" in filters, "month" in filters, bool(start or end))) <= 1,
          400, "派单年度、派单月份和派单日期范围只能选一种")
    if "year" in filters:
        check(re.fullmatch(r"[1-9][0-9]{3}", filters["year"]), 400, "年度无效")
    if "month" in filters:
        check(re.fullmatch(r"[1-9][0-9]{3}-(0[1-9]|1[0-2])", filters["month"]),
              400, "月份无效")
    _range(start, end, "派单")
    _range(filters.get("plannedStartDate"), filters.get("plannedEndDate"), "计划")
    return filters


def _metrics(history):
    actions = Counter(event["action"] for event in history)
    return dict(assignedAt=history[0]["at"], updatedAt=history[-1]["at"],
                submitCount=actions["submit"], returnCount=actions["return"])


def _items(db, sid, filters, work_plans=None):
    period = filters.get("year") or filters.get("month", "")
    start, end = filters.get("startDate"), filters.get("endDate")
    planned_start, planned_end = filters.get("plannedStartDate"), filters.get("plannedEndDate")
    for row in db.execute("SELECT data FROM tasks WHERE station=? ORDER BY rowid DESC", (sid,)):
        task = json.loads(row["data"])
        check(task["stationId"] == sid, 403, "任务不属于当前站点")
        # 只从本站已派任务收集工作计划。切换筛选时，历史方案中使用过的旧名称仍可选择。
        name = task.get("workPlan")
        if work_plans is not None and isinstance(name, str) and name.strip():
            work_plans.add(name)
        if any(key in filters and task.get(key) != filters[key] for key in ("planId", "status", "workPlan")):
            continue
        if planned_start or planned_end:
            planned = task.get("plannedDate")
            if not _valid_day(planned):
                continue
            if (planned_start and planned < planned_start) or (planned_end and planned > planned_end):
                continue
        history = task.pop("history")
        # 派单时间由 domain.now() 按东八区写入。后续动作不改变任务所属日期。
        day = history[0]["at"][:10]
        if not day.startswith(period) or (start and day < start) or (end and day > end):
            continue
        yield {**task, **_metrics(history)}


def _summary(items):
    total = len(items)

    def rate(count):
        if not total:
            return None
        percent = Decimal(count) * 100 / total
        return float(percent.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))

    by_status = dict.fromkeys(STATUSES, 0)
    for item in items:
        by_status[item["status"]] += 1
    executed = sum(item["submitCount"] > 0 for item in items)
    return dict(total=total, byStatus=by_status, executedCount=executed,
                returnedTaskCount=sum(item["returnCount"] > 0 for item in items),
                returnCount=sum(item["returnCount"] for item in items),
                executionRate=rate(executed), archiveRate=rate(by_status["archived"]))


def _execution_summary(items):
    result = _summary(items)
    status = result["byStatus"]
    result["inProgressCount"] = status["assigned"] + status["returned"]
    return result


def _execution(db, sid, role, query, export):
    year, start, end, kind, snapshot = selection(query, export)
    months = [f"{year}-{n:02d}" for n in range(start, end + 1)]
    groups = []
    for task_type in ("production", "inspection"):
        if kind not in ("all", task_type):
            continue
        by_month = {month: [] for month in months}
        if task_type == "production":
            tasks = production.handle(db, "GET", sid, ["tasks"], {"year": [year]}, role, {})
            date_field = "startDate"
        else:
            tasks = _items(db, sid, {"year": year})
            date_field = "assignedAt"
        for task in tasks:
            check(task["stationId"] == sid, 403, "任务不属于当前站点")
            month = task[date_field][:7]
            if month in by_month:
                counts = _metrics(task["history"]) if task_type == "production" else task
                by_month[month].append(dict(status=task["status"], submitCount=counts["submitCount"],
                                            returnCount=counts["returnCount"]))

        # 区间比例由区间内全部任务计算，避免平均各月比例造成偏差。
        selected = [row for rows in by_month.values() for row in rows]
        groups.append(dict(taskType=task_type, dateField=date_field, summary=_execution_summary(selected),
                           byMonth=[dict(month=m, **_execution_summary(rows)) for m, rows in by_month.items()]))

    report = dict(stationId=sid, year=year, startMonth=start, endMonth=end, taskType=kind, groups=groups)
    # 仅校验本次筛选的汇总结果。导出时仍须重新鉴权并读取当前业务数据。
    report["snapshot"] = sha256(json.dumps(report, sort_keys=True).encode()).hexdigest()
    if export:
        check(snapshot is None or snapshot == report["snapshot"], 409, "任务统计已更新，请重新查询后导出")
        return export_csv(report)
    return report


def handle(db, method, sid, tail, query, role, body):
    check(sid in SCOPES.get(role, ()), 403, "无该站权限")
    check(method == "GET", 403, "巡检统计仅供查询")
    if tail in (["execution"], ["execution", "export"]):
        return _execution(db, sid, role, query, len(tail) == 2)
    if len(tail) == 2 and tail[1] == "history":
        check(not query, 400, "单条任务历史不接受筛选参数")
        row = db.execute("SELECT data FROM tasks WHERE station=? AND id=?",
                         (sid, tail[0])).fetchone()
        check(row, 404, "任务不存在")
        task = json.loads(row["data"])
        check(task["stationId"] == sid and task["id"] == tail[0], 404, "任务不存在")
        return {**task, **_metrics(task["history"])}

    check(tail in ([], ["report"]), 404, "资源不存在")
    names = {p["id"]: p["name"] for p in plans(sid, db)}
    filters = _filters(query, names)
    work_plans = set()
    items = list(_items(db, sid, filters, work_plans))
    result = dict(stationId=sid, summary=_summary(items), workPlans=sorted(work_plans))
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
