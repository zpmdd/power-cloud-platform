"""按实际检查日、隐患发现日和东八区动作时间汇总。"""
import calendar
import json
import re
from datetime import date, timedelta

from domain import Problem, check


def period(filters):
    check(not ("month" in filters and "week" in filters), 400, "请选择一个月或一个周")
    try:
        if "week" in filters:
            kind, value = "week", filters["week"]
            check(re.fullmatch(r"[1-9][0-9]{3}-W[0-9]{2}", value), 400, "周格式无效")
            start = date.fromisocalendar(int(value[:4]), int(value[-2:]), 1)
            end = start + timedelta(days=6)
        else:
            kind, value = "month", filters.get("month", "2026-11")
            check(re.fullmatch(r"[1-9][0-9]{3}-[0-9]{2}", value), 400, "月份格式无效")
            start = date.fromisoformat(value + "-01")
            end = start.replace(day=calendar.monthrange(start.year, start.month)[1])
    except (ValueError, OverflowError):
        raise Problem(400, "统计周期无效") from None
    return dict(periodType=kind, period=value, startDate=start.isoformat(), endDate=end.isoformat())


def statistics(db, sid, filters):
    report = period(filters)
    start, end = report["startDate"], report["endDate"]
    report.update(stationId=sid, inspectionCount=0, hazardCount=0, submissionCount=0,
                  returnCount=0, closedCount=0, openAtStart=0)
    events = {"submit": "submissionCount", "return": "returnCount", "archive": "closedCount"}
    rows = db.execute("SELECT kind, data FROM safety_records WHERE station=?", (sid,))
    for kind, data in rows:
        entry = json.loads(data)
        if "project" in filters and entry["project"] != filters["project"]:
            continue
        if kind == "inspections":
            if entry["checkedDate"] and start <= entry["checkedDate"] <= end:
                report["inspectionCount"] += 1
            continue
        if entry["foundDate"] > end:
            continue
        if entry["foundDate"] >= start:
            report["hazardCount"] += 1
        elif not entry["archivedAt"] or entry["archivedAt"][:10] >= start:
            report["openAtStart"] += 1
        # 本期可能处理了更早发现的隐患。重提计入提交次数，不重复计入发现数。
        for event in entry["history"]:
            key = events.get(event["action"])
            if key and start <= event["at"][:10] <= end:
                report[key] += 1
    report["openAtEnd"] = report["openAtStart"] + report["hazardCount"] - report["closedCount"]
    return report
