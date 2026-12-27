"""本站周月报按项目列示。只读取台账，未知的业务判定不从其他统计推算。"""
import csv
import io

from domain import check, check_snapshot, report_snapshot
from modules import equipment
from .export import _cell
from .overview import _business_day
from .reports import METRICS, period, report_rows


EVENTS = {"person": "人身", "equipment": "设备", "fire": "火灾"}
MISSING = "未采集"


def project_rows(sid, dates, records, events):
    groups = {}
    versions = {}

    def group(name):
        if name not in groups:
            versions[name] = {}
            groups[name] = dict(project=name, inspectors=set(), missingInspector=False,
                                eventCounts=None if events is None else dict.fromkeys(EVENTS, 0),
                                checks=set(), linked={}, closed=set(), **dict.fromkeys(METRICS, 0))
        return groups[name]

    for metric, item in records:
        name = item["project"]
        row = group(name)
        row[metric] += 1
        ident = item["id"]
        versions[name].setdefault(item["kind"], {})[ident] = item.get("sourceVersion", item["version"])
        if metric == "inspectionCount":
            row["checks"].add(ident)
            if item.get("inspector"):
                row["inspectors"].add(item["inspector"])
            else:
                row["missingInspector"] = True
        elif metric == "hazardCount" and item.get("inspectionId"):
            row["linked"][ident] = item["inspectionId"]
        elif metric == "closedCount":
            row["closed"].add(ident)

    for event in events or ():
        check(event.get("stationId") == sid, 409, "事件站点与报表不符")
        day = _business_day(event.get("occurredAt"))
        if not dates["startDate"] <= day <= dates["endDate"]:
            continue
        name = event.get("project") or ""
        row = group(name)
        versions[name].setdefault("events", {})[event["id"]] = event.get("version")
        kind = event.get("type")
        if kind not in equipment.EVENT_TYPES:
            row["eventCounts"] = None
        elif kind in EVENTS and row["eventCounts"] is not None:
            row["eventCounts"][kind] += 1

    rows = []
    for name, row in sorted(groups.items()):
        checks = row.pop("checks")
        linked = {key for key, parent in row.pop("linked").items() if parent in checks}
        row["linkedCount"] = len(linked)
        row["linkedClosed"] = len(linked & row.pop("closed"))
        row["inspectors"] = sorted(row["inspectors"])
        row["snapshot"] = report_snapshot([sid, dates, row, versions[name]])
        rows.append(row)
    return rows


def project_report(db, sid, role, filters, *, export):
    check("week" in filters or "month" in filters, 400, "请选择统计周期")
    dates = period(filters)
    project = filters.get("project")
    if "unassigned" in filters:
        check(not project and filters["unassigned"] == "1", 400, "请选择单个项目范围")
        project = ""
    # 只用事件模块的公开查询。历史库缺该来源时不建表、不以零代替未知。
    events = None
    if "equipment_records" in db.tables():
        result = equipment.handle(db, "GET", sid, ["events"], {}, role, None)
        check(result["stationId"] == sid, 409, "事件台账与报表站点不符")
        events = result["items"]
    records = report_rows(db, sid, dates, project, with_links=True)
    rows = project_rows(sid, dates, records, events)
    if project is not None:
        rows = [row for row in rows if row["project"] == project]
    snapshot = (rows[0]["snapshot"] if project is not None and rows else
                report_snapshot([sid, dates, project, [row["snapshot"] for row in rows]]))
    if not export:
        return dict(stationId=sid, **dates, rows=rows, snapshot=snapshot)
    check("snapshot" in filters, 400, "请先查询项目报表")
    check_snapshot([filters["snapshot"]], snapshot)
    return project_csv(sid, dates, rows)


def project_csv(sid, dates, rows):
    output = io.StringIO(newline="")
    writer = csv.writer(output, quoting=csv.QUOTE_ALL)
    tickets = ("电气第一种工作票", "电气第二种工作票", "风机工作票")
    writer.writerow(["站点（虚构）", "周期", "开始日期", "结束日期", "生产部", "项目部",
                     "人身事故（次）", "设备事故（次）", "交通事故（次）", "火灾事故（次）",
                     "检查人员", "发现问题数量", "整改数量",
                     *(f"{ticket} · {column}" for ticket in tickets for column in ("数量（份）", "合格率（%）")),
                     *(f"按发生日 · {name}事件（起）" for name in EVENTS.values()),
                     "本期实检关联隐患（项）", "其中本期复查销号（项）",
                     *(f"{label}（{basis}）" for label, basis in METRICS.values())])
    for row in rows:
        inspectors = "、".join(row["inspectors"])
        if inspectors and row["missingInspector"]:
            inspectors += "（部分未采集）"
        counts = row["eventCounts"]
        writer.writerow([sid, dates["period"], dates["startDate"], dates["endDate"], MISSING,
                         _cell(row["project"]) if row["project"] else "未填项目部",
                         *([MISSING] * 4), _cell(inspectors or MISSING), *([MISSING] * 8),
                         *(counts[key] if counts is not None else MISSING for key in EVENTS),
                         row["linkedCount"], row["linkedClosed"], *(row[key] for key in METRICS)])
    return f"{sid}-safety-projects-{dates['period']}.csv", "text/csv", "\ufeff" + output.getvalue()
