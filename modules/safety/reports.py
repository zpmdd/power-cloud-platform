"""按实际检查日、隐患发现日和东八区动作时间汇总。"""
import calendar
import json
import re
from datetime import date, timedelta

from domain import Problem, check, report_snapshot
from .inspection_plans import cancelled
from .overview import _business_day, overview

METRICS = {
    "inspectionCount": ("安全生产检查", "实际检查日"),
    "hazardCount": ("发现隐患", "发现日"),
    "submissionCount": ("提交整改", "提交日，重提另计"),
    "returnCount": ("复查退回", "退回日"),
    "closedCount": ("复查销号", "销号日"),
    "openAtStart": ("期初未销号", "发现日，上期结转"),
    "openAtEnd": ("期末未销号", "发现日，截至期末仍未销号"),
}
ACTIONS = {"submit": "submissionCount", "return": "returnCount", "archive": "closedCount"}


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


def _matches(kind, entry, start, end, *, with_links=False):
    if kind == "inspections":
        if cancelled(entry):
            return
        checked = entry["checkedDate"]
        if checked and start <= checked <= end:
            yield "inspectionCount", checked, entry["version"]
        return

    if with_links:
        day = _business_day(entry.get("completedAt"))
        if start <= day <= end:
            yield "hazardCompletion", day, entry["version"]
    found = entry["foundDate"]
    if found > end:
        return
    closed = (entry.get("archivedAt") or "")[:10]
    if found >= start:
        yield "hazardCount", found, entry["version"]
    elif not closed or closed >= start:
        yield "openAtStart", found, entry["version"]
    if not closed or closed > end:
        yield "openAtEnd", found, entry["version"]
    # 先前发现的隐患也可能在本期提交。同日多次重提按动作版本区分。
    for version, event in enumerate(entry["history"], 1):
        metric = ACTIONS.get(event["action"])
        day = event["at"][:10]
        if metric and start <= day <= end:
            yield metric, day, version


def report_rows(db, sid, dates, project, *, versions=None, with_links=False):
    """汇总、下钻和导出按相同的逐条记录计数。"""
    rows = db.execute("SELECT kind, data FROM safety_records WHERE station=? ORDER BY pc_order DESC",
                      (sid,))
    yield from _report_items(rows, sid, dates, project, versions=versions, with_links=with_links)


def _report_items(rows, sid, dates, project, *, versions=None, with_links=False):
    for kind, data in rows:
        entry = json.loads(data)
        name = entry.get("project") or ""
        if project and name != project:
            continue
        for metric, day, version in _matches(kind, entry, dates["startDate"], dates["endDate"], with_links=with_links):
            if versions is not None:
                # 整改等明细使用动作发生时的版本，另保留来源单据的当前版本。
                versions.setdefault(kind, {})[entry["id"]] = entry.get("version")
            row = dict(kind=kind, id=entry["id"], date=day, version=version,
                       title=entry["content" if kind == "inspections" else "description"],
                       status=entry["status"], project=name)
            if with_links:
                check(entry.get("stationId") == sid, 409, "检查或隐患的站点与报表不符")
                row.update(inspector=entry.get("inspector"), inspectionId=entry.get("inspectionId"),
                           sourceVersion=entry.get("version"))
                if metric == "inspectionCount":
                    row.update(problemCount=entry.get("problemCount"), rectifiedCount=entry.get("rectifiedCount"))
                elif metric == "hazardCompletion":
                    row["completedAt"] = entry["completedAt"]
            yield metric, row


def report_data(db, sid, filters, *, include_ticket_details, with_snapshot):
    """在调用方的读事务内只取一次明细，统计和导出共用相同的来源与范围。"""
    dates = period(filters)
    project = filters.get("project")
    versions = {} if with_snapshot else None
    groups = {key: [] for key in METRICS}
    for key, row in report_rows(db, sid, dates, project, versions=versions):
        groups[key].append(row)

    station = None
    if not project:
        station = overview(db, sid, dates["startDate"], dates["endDate"], include_project=True,
                           include_ticket_details=include_ticket_details, versions=versions)
    report = dict(dates, stationId=sid)
    report.update({key: len(rows) for key, rows in groups.items()})
    if with_snapshot:
        report["snapshot"] = report_snapshot(dict(stationId=sid, dates=dates, project=project,
                                                  includeTicketDetails=include_ticket_details,
                                                  rows=groups, overview=station, versions=versions))
    return report, groups, station


def statistics(db, sid, filters, *, include_snapshot=False):
    if include_snapshot:
        report, _, station = report_data(db, sid, filters, include_ticket_details=not filters.get("project"),
                                         with_snapshot=True)
        if station is not None:
            # 事件项目部用于 CSV 和快照，原概览接口只公开事件的四个字段。
            for event in station["events"]:
                del event["project"]
            report["overview"] = station
        return report

    # 旧统计只累计七项，不依赖概览来源或保留全部明细。
    report = period(filters)
    report["stationId"] = sid
    report.update(dict.fromkeys(METRICS, 0))
    for metric, _ in report_rows(db, sid, report, filters.get("project")):
        report[metric] += 1
    return report


def details(db, sid, filters):
    metric = filters.get("metric")
    check(metric in METRICS, 400, "请选择安全检查或隐患统计指标")
    rows = report_rows(db, sid, period(filters), filters.get("project"))
    return sorted((row for key, row in rows if key == metric),
                  key=lambda row: (row["date"], row["version"]), reverse=True)
