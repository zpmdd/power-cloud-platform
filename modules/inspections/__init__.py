"""电力云平台巡检查询。任务及动作历史均由站点 tasks 接口维护。"""
import json
import re
from collections import Counter, defaultdict
from datetime import date
from decimal import Decimal, ROUND_HALF_UP
from hashlib import sha256

from domain import station_allowed, check, has_task_withdrawal, plans, valid_task_history
from modules import production, sites

from .dispatch import assigned_day as _assigned_day, dispatch_counts, local_day, withdrawal_check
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


def _filters(query):
    fields = {"planId", "status", "year", "month", "startDate", "endDate",
              "plannedYear", "plannedStartDate", "plannedEndDate", "workPlan"}
    check(query.keys() <= fields, 400, "查询参数无效")
    for values in query.values():
        check(len(values) == 1 and values[0].strip(), 400, "参数须为单个非空值")
    filters = {key: values[0] for key, values in query.items()}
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
    if "plannedYear" in filters:
        check(re.fullmatch(r"[1-9][0-9]{3}", filters["plannedYear"]), 400, "计划开始年度无效")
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


def _inspection_metrics(task):
    check(valid_task_history(task), 409, "巡检工单流转资料不完整或与当前版本不符，请核实后重试")
    return _metrics(task["history"])


def _matches_period(task, year, lower, upper):
    start = task.get("plannedDate")
    end = task.get("plannedEndDate", start)
    if not _valid_day(start) or not _valid_day(end) or end < start:
        return False
    # 年度按计划开始日归属，日期范围按闭区间相交筛选，不展开成多张工单。
    return ((not year or start[:4] == year) and (not lower or end >= lower)
            and (not upper or start <= upper))


def _items(db, sid, filters, work_plans=None, plan_ids=None, *, months=None):
    period = filters.get("year") or filters.get("month", "")
    start, end = filters.get("startDate"), filters.get("endDate")
    planned_start, planned_end = filters.get("plannedStartDate"), filters.get("plannedEndDate")
    planned_year = filters.get("plannedYear")
    retained = withdrawal_check(db, sid)
    for key, raw in db.execute("SELECT id,data FROM tasks WHERE station=? ORDER BY pc_order DESC", (sid,)):
        task = json.loads(raw)
        check(task["stationId"] == sid, 403, "任务不属于当前站点")
        # 只从本站已派任务收集工作计划。切换筛选时，历史方案中使用过的旧名称仍可选择。
        name = task.get("workPlan")
        if work_plans is not None and isinstance(name, str) and name.strip():
            work_plans.add(name)
        if plan_ids is not None:
            plan_ids.add(task["planId"])
        if any(key in filters and task.get(key) != filters[key] for key in ("planId", "status", "workPlan")):
            continue
        if planned_year or planned_start or planned_end:
            if not _matches_period(task, planned_year, planned_start, planned_end):
                continue
        day = _assigned_day(task)
        if not day.startswith(period) or (start and day < start) or (end and day > end):
            continue
        if months is not None and day[:7] not in months:
            continue
        withdrawn = retained(key, task)
        metrics = _metrics(task.pop("history"))
        task.pop("withdrawn", None)
        if withdrawn:
            task.pop("taskRevision", None)
            task.update(withdrawn=True, readOnly=True)
        yield {**task, **metrics}


def _summary(items):
    issued = len(items)
    items = [item for item in items if not item.get("withdrawn")]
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
                executionRate=rate(executed), archiveRate=rate(by_status["archived"]),
                **dispatch_counts(issued, issued - total))


def _execution_summary(items):
    result = _summary(items)
    status = result["byStatus"]
    result["inProgressCount"] = status["assigned"] + status["returned"]
    return result


def _execution(db, sid, role, query, export):
    year, start, end, kind, snapshot = selection(query, export)
    months = [f"{year}-{n:02d}" for n in range(start, end + 1)]
    organization = None
    if "organization" in query:
        project = sites.assigned_project(db, sid)
        project_id = sites.project_code(db, sid)
        check(project and project_id, 409, "本站项目部归属不完整，请核对站点档案")
        organization = dict(productionDepartment=sites.production_department(sid),
                            owner=sites.station_attributes(sid, db)["owner"],
                            project=project, projectId=project_id, excludedProductionCount=0)
    groups = []
    for task_type in ("production", "inspection"):
        if kind not in ("all", task_type):
            continue
        by_month = {month: [] for month in months}
        if task_type == "production":
            tasks = production.handle(db, "GET", sid, ["tasks"], {"year": [year]}, role, {})
            date_field = "startDate"
        else:
            tasks = _items(db, sid, {}, months=months)
            date_field = "assignedAt"
        for task in tasks:
            check(task["stationId"] == sid, 403, "任务不属于当前站点")
            month = (local_day(task["assignedAt"]) if task_type == "inspection" else task["startDate"])[:7]
            if month in by_month:
                counts = task
                if task_type == "production":
                    check(production.valid_task_history(task), 409, "生产工单流转资料不完整或与当前版本不符，请核实后重试")
                    # 旧单没有派发项目或与当前档案不符时，只计入原站点统计。
                    if organization and task.get("project") != organization["project"]:
                        organization["excludedProductionCount"] += 1
                        continue
                    counts = _metrics(task["history"])
                by_month[month].append(dict(status=task["status"], submitCount=counts["submitCount"],
                                            returnCount=counts["returnCount"],
                                            withdrawn=task_type == "inspection" and task.get("withdrawn", False)))

        # 区间比例由区间内全部任务计算，避免平均各月比例造成偏差。
        selected = [row for rows in by_month.values() for row in rows]
        groups.append(dict(taskType=task_type, dateField=date_field, summary=_execution_summary(selected),
                           byMonth=[dict(month=m, **_execution_summary(rows)) for m, rows in by_month.items()]))

    report = dict(stationId=sid, year=year, startMonth=start, endMonth=end, taskType=kind, groups=groups)
    if organization:
        report["organization"] = organization
    # 组织横表下载前逐站重读，沿用本站权限与结果快照。
    report["snapshot"] = sha256(json.dumps(report, sort_keys=True).encode()).hexdigest()
    check(snapshot is None or snapshot == report["snapshot"], 409, "任务统计已更新，请重新查询后导出")
    if export:
        return export_csv(report)
    return report


def handle(db, method, sid, tail, query, role, body):
    check(station_allowed(db, role, sid), 403, "无该站权限")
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
        metrics = _inspection_metrics(task)
        if has_task_withdrawal(task):
            from inspection import withdrawal_reader
            read = withdrawal_reader(db, sid, role, tail[0])
            task = read(tail[0], task)["task"]
        return {**task, **metrics}

    check(tail in ([], ["report"]), 404, "资源不存在")
    filters = _filters(query)
    # 未建方案目录时，历史编号只用于查询，不向派单目录补写任何条目。
    catalog = "inspection_plan_names" in db.tables()
    names = {p["id"]: p["name"] for p in plans(sid, db if catalog else None)}
    work_plans, plan_ids = set(), set()
    items = list(_items(db, sid, filters, work_plans, plan_ids))
    selected = filters.get("planId")
    check(not selected or selected in names or selected in plan_ids, 400, "方案无效")
    historical = sorted(plan_ids.difference(names))
    result = dict(stationId=sid, summary=_summary(items), workPlans=sorted(work_plans))
    if historical:
        result["historicalPlanIds"] = historical
    if not tail:
        if result["summary"].get("withdrawnCount"):
            result["withdrawnItems"] = [item for item in items if item.get("withdrawn")]
            items = [item for item in items if not item.get("withdrawn")]
        return dict(result, items=items)

    by_plan, by_month = defaultdict(list), defaultdict(list)
    for item in items:
        by_plan[item["planId"]].append(item)
        by_month[local_day(item["assignedAt"])[:7]].append(item)
    for pid in historical:
        if pid in by_plan or pid == selected:
            names[pid] = f"历史编号 {pid}（目录缺失）"
    result["byPlan"] = [
        dict(planId=pid, planName=name, **_summary(by_plan[pid]))
        for pid, name in names.items() if not selected or pid == selected
    ]
    result["byMonth"] = [
        dict(month=month, **_summary(by_month[month])) for month in sorted(by_month)
    ]
    return result
