"""本站周月报按项目列示。只读取台账，未知的业务判定不从其他统计推算。"""
import csv
import io

from domain import check, check_snapshot, report_snapshot
from modules import equipment, sites, tickets
from .export import _cell
from .overview import _business_day
from .reports import METRICS, period, report_rows


EVENTS = {"person": "人身", "equipment": "设备", "fire": "火灾"}
WORK_TICKETS = ("电气第一种工作票", "电气第二种工作票", "风机工作票")
OPERATION = tickets.TYPES["operation"]
WEEK_TICKETS = (*WORK_TICKETS, OPERATION)
MISSING = "未采集"
UNPROVIDED = "未提供"


def project_rows(sid, dates, records, events, *, organization=None, archives=()):
    weekly = dates["periodType"] == "week"
    groups = {}
    versions = {}

    def group(name):
        if name not in groups:
            versions[name] = {}
            department = (organization["productionDepartment"]
                          if organization and name and name == organization["project"] else None)
            groups[name] = dict(project=name, productionDepartment=department,
                                inspectors=set(), missingInspector=False, events=[], ticketCounts={},
                                problemCount=None, rectifiedCount=None, problemReports=0, rectifiedReports=0,
                                hazardCompletions=[],
                                eventCounts=None if events is None else dict.fromkeys(EVENTS, 0),
                                checks=set(), linked={}, closed=set(), **dict.fromkeys(METRICS, 0))
        return groups[name]

    for metric, item in records:
        name = item["project"]
        row = group(name)
        ident = item["id"]
        versions[name].setdefault(item["kind"], {})[ident] = item.get("sourceVersion", item["version"])
        if metric == "hazardCompletion":
            row["hazardCompletions"].append(dict(id=ident, completedAt=item["completedAt"]))
            continue
        row[metric] += 1
        if metric == "inspectionCount":
            row["checks"].add(ident)
            for key, reported in (("problemCount", "problemReports"), ("rectifiedCount", "rectifiedReports")):
                value = item.get(key)
                if value is not None:
                    row[key] = (row[key] or 0) + value
                    row[reported] += 1
            if item.get("inspector"):
                row["inspectors"].add(item["inspector"])
            else:
                row["missingInspector"] = True
        elif metric == "hazardCount" and item.get("inspectionId"):
            row["linked"][ident] = item["inspectionId"]
        elif metric == "closedCount":
            row["closed"].add(ident)

    event_ids = set()
    for event in events or ():
        check(event.get("stationId") == sid, 409, "事件站点与报表不符")
        day = _business_day(event.get("occurredAt"))
        if not dates["startDate"] <= day <= dates["endDate"]:
            continue
        name = event.get("project") or ""
        row = group(name)
        versions[name].setdefault("events", {})[event["id"]] = event.get("version")
        if name.strip() and event["id"] not in event_ids:
            event_ids.add(event["id"])
            row["events"].append(event)
        kind = event.get("type")
        if kind not in equipment.EVENT_TYPES:
            row["eventCounts"] = None
        elif kind in EVENTS and row["eventCounts"] is not None:
            row["eventCounts"][kind] += 1

    ticket_ids = set()
    for ticket in archives:
        check(ticket.get("stationId") == sid, 409, "票据站点与报表不符")
        name = ticket.get("project") or ""
        if ticket.get("type") == "work" and ticket.get("subtype") in WORK_TICKETS:
            label = ticket["subtype"]
        elif weekly and ticket.get("type") == "operation":
            label = OPERATION
        else:
            continue
        if (not name.strip()
                or not dates["startDate"] <= ticket["archivedOn"] <= dates["endDate"]
                or ticket["id"] in ticket_ids):
            continue
        ticket_ids.add(ticket["id"])
        row = group(name)
        # 档案按归档日计一次。业务状态、完成时间和备注仅随来源核版，不参与合格判定。
        versions[name].setdefault("tickets", {})[ticket["id"]] = ticket
        counts = row["ticketCounts"].setdefault(label, dict(count=0, judged=0, qualified=0))
        counts["count"] += 1
        if isinstance(ticket.get("qualified"), bool):
            counts["judged"] += 1
            counts["qualified"] += int(ticket["qualified"])

    rows = []
    for name, row in sorted(groups.items()):
        row["hazardCompletions"].sort(key=lambda item: (item["completedAt"], item["id"]))
        row["accidentCounts"] = equipment.accident_counts(row.pop("events"))
        for counts in row["ticketCounts"].values():
            if counts["judged"]:
                counts["rate"] = f'{100 * counts["qualified"] / counts["judged"]:.2f}'
            else:
                counts.update(qualified=None, rate=None)
        if weekly:
            # 旧客户端只接受三种工作票子类，操作票主类单列。无档案时显式留空。
            row["operationTickets"] = row["ticketCounts"].pop(OPERATION, None)
        checks = row.pop("checks")
        linked = {key for key, parent in row.pop("linked").items() if parent in checks}
        row["linkedCount"] = len(linked)
        row["linkedClosed"] = len(linked & row.pop("closed"))
        row["inspectors"] = sorted(row["inspectors"])
        row["snapshot"] = report_snapshot([sid, dates, row, versions[name]])
        rows.append(row)
    return rows


def project_scope(filters, organization):
    project = filters.get("project")
    if "unassigned" in filters:
        check(not project and filters["unassigned"] == "1", 400, "请选择单个项目范围")
        project = ""
    if "productionDepartment" in filters:
        check(organization and filters["productionDepartment"] == organization["productionDepartment"]
              and project in (None, organization["project"]), 409, "生产部与本站项目归属不符，请重新查询")
        project = organization["project"]
    return project


def project_period(filters):
    check("week" in filters or "month" in filters, 400, "请选择统计周期")
    dates = period(filters)
    if dates["periodType"] == "week":
        # 空表也能识别周报列，整表及单行快照同时核对导出列序。
        dates["ticketColumns"] = WEEK_TICKETS
    return dates


def project_report(db, sid, role, filters, *, export):
    dates = project_period(filters)
    organization = None
    department = sites.production_department(sid)
    if department:
        assigned = sites.assigned_project(db, sid)
        if assigned:
            organization = dict(project=assigned, productionDepartment=department)
    project = project_scope(filters, organization)
    # 仅走公开只读接口，缺少来源时不建表、不补值。
    tables = db.tables()
    events = None
    if "equipment_records" in tables:
        result = equipment.handle(db, "GET", sid, ["events"], {}, role, None)
        check(result["stationId"] == sid, 409, "事件台账与报表站点不符")
        events = result["items"]
    records = report_rows(db, sid, dates, project, with_links=True)
    archives = (tickets.archived_between(db, sid, dates["startDate"], dates["endDate"])
                if "tickets_archive" in tables else ())
    rows = project_rows(sid, dates, records, events, organization=organization, archives=archives)
    if project is not None:
        rows = [row for row in rows if row["project"] == project]
    snapshot = (rows[0]["snapshot"] if project is not None and rows else
                report_snapshot([sid, dates, project, [row["snapshot"] for row in rows]]))
    if not export:
        return dict(stationId=sid, **dates, organization=organization, rows=rows, snapshot=snapshot)
    check("snapshot" in filters, 400, "请先查询项目报表")
    check_snapshot([filters["snapshot"]], snapshot)
    return project_csv(sid, dates, rows)


def project_csv(sid, dates, rows):
    weekly = dates["periodType"] == "week"
    columns = WEEK_TICKETS if weekly else WORK_TICKETS
    ticket_basis = ("工作票和操作票按本站明确项目、周内归档日含首尾统计，同票号计一次，含作废留档。"
                    "未采集不补零，未提供判定的票不进分母。" if weekly else "工作票按归档日含作废留档，")
    output = io.StringIO(newline="")
    writer = csv.writer(output, quoting=csv.QUOTE_ALL)
    writer.writerow(["站点（虚构）", "周期", "开始日期", "结束日期", "生产部", "项目部",
                     "人身事故（次）", "设备事故（次）", "交通事故（次）", "火灾事故（次）",
                     "检查人员", "发现问题数量", "整改数量",
                     *(f"{ticket} · {column}" for ticket in columns for column in ("数量（份）", "合格率（%）")),
                     *(f"按发生日 · {name}事件（起）" for name in EVENTS.values()),
                     "本期实检关联隐患（项）", "其中本期复查销号（项）",
                     *(f"{label}（{basis}）" for label, basis in METRICS.values()),
                     *(f"{ticket} · {column}（份）" for ticket in columns
                       for column in ("合格", "已判定", "判定未提供")),
                     "统计口径", "已填发现问题数量的检查（次）", "已填整改数量的检查（次）",
                     "隐患实际完成时间（最近一次自述，东八区，含编号）"])
    for row in rows:
        inspectors = "、".join(row["inspectors"])
        if inspectors and row["missingInspector"]:
            inspectors += "（部分未采集）"
        counts = row["eventCounts"]
        completions = "\n".join(f'{item["completedAt"]} · #{item["id"]}' for item in row["hazardCompletions"])
        totals, judgments = [], []
        for label in columns:
            stat = row["operationTickets"] if label == OPERATION else row["ticketCounts"].get(label)
            if stat:
                totals.extend((stat["count"], stat["rate"] or UNPROVIDED))
                judgments.extend((stat["qualified"] if stat["judged"] else UNPROVIDED,
                                  stat["judged"], stat["count"] - stat["judged"]))
            else:
                totals.extend((MISSING, MISSING))
                judgments.extend((MISSING, MISSING, MISSING))
        writer.writerow([sid, dates["period"], dates["startDate"], dates["endDate"],
                         _cell(row["productionDepartment"] or MISSING),
                         _cell(row["project"]) if row["project"] else "未填项目部",
                         *(row["accidentCounts"].get(key, MISSING) for key in equipment.ACCIDENT_TYPES),
                         _cell(inspectors or MISSING),
                         row["problemCount"] if row["problemReports"] else MISSING,
                         row["rectifiedCount"] if row["rectifiedReports"] else MISSING, *totals,
                         *(counts[key] if counts is not None else MISSING for key in EVENTS),
                         row["linkedCount"], row["linkedClosed"], *(row[key] for key in METRICS),
                         *judgments, f"事故按发生日及登记自述。{ticket_basis}合格率按合格份数除以已判定份数。"
                         "问题和整改各按实际检查日汇总已填自述项数。隐患按最近一次提交自述的完成日列示，与销号分开。",
                         row["problemReports"], row["rectifiedReports"], _cell(completions or MISSING)])
    return f"{sid}-safety-projects-{dates['period']}.csv", "text/csv", "\ufeff" + output.getvalue()
