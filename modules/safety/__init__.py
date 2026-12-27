"""电力云平台 · 安全生产检查、隐患治理与复查。种子数据均为虚构。"""
import json
import re
from datetime import date, datetime
from uuid import uuid4

from domain import Problem, station_allowed, check, now
from . import inspection_plans
from .export import export_report
from .overview import _business_day, overview
from .reports import details, period, statistics


TRANSITIONS = {
    "inspections": {
        "execute": ("operator", {"planned"}, "executed"),
        "archive": ("reviewer", {"executed"}, "archived"),
    },
    "hazards": {
        "submit": ("operator", {"registered", "returned"}, "submitted"),
        "return": ("reviewer", {"submitted"}, "returned"),
        "archive": ("reviewer", {"submitted"}, "archived"),
    },
}
PLAN_FIELDS = ("project", "unit", "content", "plannedDate", "inspector")
ASSIGNMENT_FIELDS = ("owner", "dueDate")
LABELS = {
    "unit": "检查单位", "project": "项目部", "content": "检查内容", "plannedDate": "计划日期",
    "inspector": "检查人", "reason": "变更原因",
    "inspectionId": "检查编号", "checkedDate": "检查日期", "location": "隐患位置",
    "description": "隐患内容", "owner": "负责人", "foundDate": "发现日期",
    "dueDate": "整改期限", "action": "动作", "note": "说明",
    "from": "开始日期", "to": "结束日期",
    "foundFrom": "发现起始日期", "foundTo": "发现结束日期",
    "closedFrom": "复查销号起始日期", "closedTo": "复查销号结束日期",
}


def _text(body, key, required=True):
    value = body.get(key, "")
    check(isinstance(value, str) and len(value) <= 1000, 400, f"{LABELS[key]}格式无效")
    check(not required or value.strip(), 400, f"请填写{LABELS[key]}")
    return value.strip()


def _valid_day(value):
    if not isinstance(value, str) or not re.fullmatch(r"[1-9][0-9]{3}-[0-9]{2}-[0-9]{2}", value):
        return False
    try:
        date.fromisoformat(value)
    except ValueError:
        return False
    return True


def _day(body, key):
    value = _text(body, key)
    check(_valid_day(value), 400, f"{LABELS[key]}无效")
    return value


def _record(entry, action, role, at, note, status, **details):
    entry["status"] = status
    entry["history"].append(dict(action=action, role=role, at=at, note=note, **details))
    entry["version"] = len(entry["history"])
    if action == "archive":
        entry["archivedAt"] = at


def _plan_fields(body):
    fields = dict(project=_text(body, "project", False), unit=_text(body, "unit"),
                  content=_text(body, "content"), plannedDate=_day(body, "plannedDate"))
    if "inspector" in body:
        fields["inspector"] = _text(body, "inspector", False)
    return fields


def _plan(sid, ident, body, at):
    check(body.keys() <= set(PLAN_FIELDS))
    entry = dict(id=ident, stationId=sid, checkedDate=None, result="", archivedAt=None,
                 history=[], **_plan_fields(body))
    _record(entry, "plan", "operator", at, entry["content"], "planned")
    return entry


def _assignment_fields(body, found):
    due = _day(body, "dueDate")
    check(found <= due, 400, "整改期限不能早于发现日期")
    return dict(owner=_text(body, "owner"), dueDate=due)


def _register(sid, ident, body, at, inspection=None):
    check(body.keys() <= {"inspectionId", "project", "location", "description",
                          "owner", "foundDate", "dueDate"})
    project = _text(body, "project", False)
    if inspection:
        check(inspection["status"] == "executed", 409, "只能关联已执行且未归档的检查")
        check(not project or project == inspection["project"], 400, "项目部与检查不一致")
        project = inspection["project"]
        found = inspection["checkedDate"]
        check(body.get("foundDate", found) == found, 400, "发现日期与检查日期不一致")
    else:
        found = _day(body, "foundDate")
    check(found <= at[:10], 400, "发现日期不能晚于今天")
    entry = dict(id=ident, stationId=sid, project=project,
                 inspectionId=inspection["id"] if inspection else None,
                 location=_text(body, "location"), description=_text(body, "description"),
                 foundDate=found, rectification="", archivedAt=None, history=[],
                 **_assignment_fields(body, found))
    _record(entry, "register", "operator", at, entry["description"], "registered")
    return entry


def _insert(db, kind, entry):
    cursor = db.execute("INSERT INTO safety_records (station, kind, id, inspectionId, data) "
                        "VALUES (?, ?, ?, ?, ?) ON CONFLICT(station, kind, id) DO NOTHING",
                        (entry["stationId"], kind, entry["id"], entry.get("inspectionId"),
                         json.dumps(entry, ensure_ascii=False)))
    return cursor.rowcount == 1


def initialize(db):
    db.execute("""CREATE TABLE IF NOT EXISTS safety_records (
        station TEXT NOT NULL, kind TEXT NOT NULL, id TEXT NOT NULL,
        inspectionId TEXT, data TEXT NOT NULL, PRIMARY KEY (station, kind, id))""")
    db.execute("CREATE INDEX IF NOT EXISTS safety_links "
               "ON safety_records(station, kind, inspectionId)")
    db.execute("""CREATE TABLE IF NOT EXISTS safety_hazard_imports (
        station TEXT NOT NULL, requestId TEXT NOT NULL, digest TEXT NOT NULL,
        response TEXT NOT NULL, PRIMARY KEY (station, requestId))""")
    for sid, project in (("S1", "示例一部（虚构）"), ("S2", "示例二部（虚构）")):
        inspection = _plan(sid, f"{sid}-I1", dict(
            project=project, unit="检查组（虚构）", content="标识清晰度检查（虚构）",
            plannedDate="2026-11-03"), "2026-11-02T09:00:00+08:00")
        inspection.update(checkedDate="2026-11-03", result="标识需更新（虚构）")
        _record(inspection, "execute", "operator", "2026-11-03T09:30:00+08:00",
                inspection["result"], "executed")
        hazard = _register(sid, f"{sid}-H1", dict(
            location="示例区域（虚构）", description="标识字迹模糊（虚构）",
            owner="值班组（虚构）", dueDate="2026-11-06"),
            "2026-11-03T09:35:00+08:00", inspection)
        if sid == "S2":
            hazard["rectification"] = "已更新标识（虚构）"
            _record(hazard, "submit", "operator", "2026-11-04T10:00:00+08:00",
                    hazard["rectification"], "submitted")
            _record(hazard, "archive", "reviewer", "2026-11-04T15:00:00+08:00",
                    "复查通过（虚构）", "archived")
            _record(inspection, "archive", "reviewer", "2026-11-04T15:10:00+08:00",
                    "检查完成（虚构）", "archived")
        _insert(db, "inspections", inspection)
        _insert(db, "hazards", hazard)


def _get(db, sid, kind, ident, *, active=False):
    row = db.execute("SELECT data FROM safety_records WHERE station=? AND kind=? AND id=?",
                     (sid, kind, ident)).fetchone()
    check(row, 404, "检查或隐患不存在")
    entry = json.loads(row[0])
    if active and kind == "inspections":
        check(not inspection_plans.cancelled(entry), 409, "检查计划已撤销，仅可查阅")
    return entry


def _linked(db, sid, inspection_id):
    rows = db.execute("SELECT data FROM safety_records "
                      "WHERE station=? AND kind='hazards' AND inspectionId=? ORDER BY pc_order DESC",
                      (sid, inspection_id))
    return (json.loads(row[0]) for row in rows)


def _save(db, sid, kind, ident, entry):
    db.execute("UPDATE safety_records SET data=? WHERE station=? AND kind=? AND id=?",
               (json.dumps(entry, ensure_ascii=False), sid, kind, ident))
    return entry


def _revise(db, sid, kind, ident, role, body):
    check(role == "operator", 403, "仅运行员可以修订计划或调整整改安排")
    entry = _get(db, sid, kind, ident, active=True)
    check(type(body.get("version")) is int and body["version"] > 0, 400, "版本无效")
    check(body["version"] == entry["version"], 409, "记录已变更，请刷新")
    if kind == "inspections":
        check(entry["status"] == "planned", 409, "检查已执行，不能修订计划")
        action, fields = "revise", PLAN_FIELDS
    else:
        check(entry["status"] in {"registered", "returned"}, 409, "仅待整改或已退回的隐患可改派")
        action, fields = "reassign", ASSIGNMENT_FIELDS
    check(body.keys() <= {"version", "reason", *fields}, 400, "包含不可修改的字段")
    reason = _text(body, "reason")
    # 旧计划可能没有检查人。首次修订在快照中标为空，不回填已有历史。
    before = {key: entry.get(key, "") for key in fields}
    values = {**before, **body}
    after = (_plan_fields(values) if kind == "inspections"
             else _assignment_fields(values, entry["foundDate"]))
    check(before != after, 400, "请至少修改一项内容")
    entry.update(after)
    _record(entry, action, role, now(), reason, entry["status"],
            version=entry["version"] + 1, before=before, after=after)
    return _save(db, sid, kind, ident, entry)


def _completion(value, found, at):
    check(isinstance(value, str) and re.fullmatch(
        r"[1-9][0-9]{3}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2})?(\+08:00)?", value),
        400, "请填写北京时间的实际完成时刻")
    try:
        stamp = datetime.fromisoformat(value.removesuffix("+08:00")).isoformat(timespec="seconds") + "+08:00"
    except ValueError:
        raise Problem(400, "实际完成时间无效") from None
    check(found <= stamp[:10] and stamp <= at, 400, "实际完成时间不能早于发现日或晚于当前时间")
    return stamp


def _record_action(entry, action, role, status, body, at):
    fields = {"action", "version", "note"}
    if action == "execute":
        fields.update(("checkedDate", "problemCount", "rectifiedCount"))
    elif action == "submit":
        fields.add("completedAt")
    check(body.keys() <= fields)
    note = _text(body, "note", required=action != "archive")
    reported = {}
    if action == "execute":
        checked = _day(body, "checkedDate")
        check(checked <= at[:10], 400, "检查日期不能晚于今天")
        for key, label in (("problemCount", "发现问题数量"), ("rectifiedCount", "整改数量")):
            value = body.get(key)
            if value is not None:
                check(type(value) is int and 0 <= value < 2 ** 53, 400, f"{label}须为可准确表示的非负整数")
                reported[key] = value
        entry.update(checkedDate=checked, result=note)
    elif action == "submit":
        if body.get("completedAt") is not None:
            reported["completedAt"] = _completion(body["completedAt"], entry["foundDate"], at)
        # 每次整改单独自述。重提未填时只保留上次提交的历史值。
        entry.pop("completedAt", None)
        entry["rectification"] = note
    entry.update(reported)
    _record(entry, action, role, at, note, status, **reported)


def _cancel_plan(db, sid, ident, role, body):
    check(role == "operator", 403, "仅运行员可以撤销检查计划")
    fields = {"action", "stationId", "id", "version", "reason", "confirmed"}
    check(body.keys() == fields and body["confirmed"] is True, 400, "请明确确认撤销单份误排检查计划")
    check(body["stationId"] == sid and body["id"] == ident, 409, "请核对原站和检查编号")
    version = body["version"]
    check(type(version) is int and version > 0, 400, "版本无效")
    reason = _text(body, "reason")
    entry, basis = inspection_plans.original_plan(db, sid, ident, version)
    _record(entry, "cancel", role, now(), reason, entry["status"], version=version + 1, confirmed=True, **basis)
    _save(db, sid, "inspections", ident, entry)
    saved = next(inspection_plans.read(db, sid, role, {}, ident), None)
    check(saved == dict(entry, cancelled=True, readOnly=True), 409, "撤销记录与原计划不符，请重新核对")
    return saved


def _change(db, sid, kind, ident, role, body):
    action = _text(body, "action")
    if kind == "inspections" and action == "cancel":
        return _cancel_plan(db, sid, ident, role, body)
    check(action in TRANSITIONS[kind], 400, "动作无效")
    actor, allowed, status = TRANSITIONS[kind][action]
    check(role == actor, 403, "无操作权限")
    entry = _get(db, sid, kind, ident, active=True)
    check(type(body.get("version")) is int, 400, "版本无效")
    check(body["version"] == entry["version"], 409, "记录已变更，请刷新")
    check(entry["status"] in allowed, 409, "当前状态不允许此操作")
    if kind == "inspections" and action == "archive":
        check(all(h["status"] == "archived" for h in _linked(db, sid, ident)),
              409, "检查仍有关联隐患未销号")
    _record_action(entry, action, role, status, body, now())
    return _save(db, sid, kind, ident, entry)


def _create(db, sid, kind, role, body):
    check(role == "operator", 403, "无登记权限")
    ident = uuid4().hex
    if kind == "inspections":
        entry = _plan(sid, ident, body, now())
    else:
        inspection = None
        if "inspectionId" in body:
            inspection = _get(db, sid, "inspections", _text(body, "inspectionId"), active=True)
        entry = _register(sid, ident, body, now(), inspection)
    check(_insert(db, kind, entry), 409, "编号重复，请重试")
    return entry


def _filters(query, allowed):
    check(query.keys() <= allowed, 400, "查询条件无效")
    values = {}
    for key, items in query.items():
        check(len(items) == 1 and items[0].strip(), 400, "查询条件为空或重复")
        values[key] = items[0].strip()
    return values


def _report_filters(query, allowed):
    filters = query.copy()
    option = filters.pop("includeTicketDetails", ["0"])
    check(option in (["0"], ["1"]), 400, "票据详情选项须为单个 0 或 1")
    return _filters(filters, allowed), option == ["1"]


def _date_bounds(filters, first, last):
    if first not in filters and last not in filters:
        return None
    start = _day(filters, first) if first in filters else "1000-01-01"
    end = _day(filters, last) if last in filters else "9999-12-31"
    check(start <= end, 400, f"{LABELS[first]}不能晚于结束日期")
    return start, end


def _closed_day(entry):
    # 旧记录缺值时不借用期限或最后动作。无偏移的历史时间按东八区读取。
    stamp = entry.get("archivedAt")
    if entry.get("status") != "archived" or not isinstance(stamp, str) or not _valid_day(stamp[:10]):
        return ""
    if len(stamp) == 10:
        return stamp
    if stamp[10] not in "T ":
        return ""
    # 兼容旧版 Python 未识别的 +0800 等紧凑偏移。
    return _business_day(re.sub(r"([+-][0-9]{2})([0-9]{2})$", r"\1:\2", stamp))


def _contains(value, keyword):
    return isinstance(value, str) and keyword in value.casefold()


def _list(db, sid, kind, query, role):
    allowed = {"status", "q", "project", "month", "week"}
    if kind == "inspections":
        allowed.update({"scope", "includeCancellation"})
    else:
        allowed.update({"inspectionId", "location", "owner",
                        "foundFrom", "foundTo", "closedFrom", "closedTo"})
    filters = _filters(query, allowed)
    status = filters.get("status")
    statuses = ({"planned", "executed", "archived"} if kind == "inspections" else
                {"registered", "submitted", "returned", "archived"})
    check(not status or status in statuses, 400, "状态无效")
    keyword = filters.get("q", "").casefold()
    project = filters.get("project")
    fields = ("id", "project", "unit", "inspector", "content", "result", "location",
              "description", "owner", "rectification")
    dates = period(filters) if "week" in filters or "month" in filters else None
    found = _date_bounds(filters, "foundFrom", "foundTo")
    closed = _date_bounds(filters, "closedFrom", "closedTo")
    owner = _text(filters, "owner", False)
    location = _text(filters, "location", False).casefold()
    if kind == "inspections":
        entries = inspection_plans.read(db, sid, role, filters)
    elif "inspectionId" in filters:
        _get(db, sid, "inspections", filters["inspectionId"])
        entries = _linked(db, sid, filters["inspectionId"])
    else:
        rows = db.execute("SELECT data FROM safety_records "
                          "WHERE station=? AND kind=? ORDER BY pc_order DESC", (sid, kind))
        entries = (json.loads(row[0]) for row in rows)
    result = []
    for entry in entries:
        if status and status != entry.get("status"):
            continue
        if project and project != entry.get("project"):
            continue
        if owner and owner != entry.get("owner"):
            continue
        if location and not _contains(entry.get("location"), location):
            continue
        if dates or found:
            day = (entry.get("foundDate") if kind == "hazards"
                   else entry.get("checkedDate") or entry.get("plannedDate"))
            if not _valid_day(day):
                continue
            if dates and not dates["startDate"] <= day <= dates["endDate"]:
                continue
            if found and not found[0] <= day <= found[1]:
                continue
        if closed and not closed[0] <= _closed_day(entry) <= closed[1]:
            continue
        if keyword and not any(_contains(entry.get(key), keyword) for key in fields):
            continue
        result.append(entry)
    return result


def handle(db, method, sid, tail, query, role, body):
    """调用方已校验站点范围，并在写操作前开启写事务。"""
    check(station_allowed(db, role, sid), 403, "无该站权限")
    if tail == ["hazards", "import"]:
        from .imports import handle_import
        return handle_import(db, method, sid, query, role, body, now())
    if tail == ["overview"]:
        check(method == "GET", 403, "本站概览仅供查询")
        filters, ticket_details = _report_filters(query, {"from", "to"})
        start, end = _day(filters, "from"), _day(filters, "to")
        check(start <= end, 400, "开始日期不能晚于结束日期")
        return overview(db, sid, start, end, include_ticket_details=ticket_details)
    allowed = {"month", "week", "project"}
    if tail in (["project-report"], ["project-report", "export"]):
        from .project_report import project_report
        check(method == "GET", 403, "项目报表仅供查询")
        export = len(tail) == 2
        filters = _filters(query, allowed | {"productionDepartment"} | ({"snapshot", "unassigned"} if export else set()))
        return project_report(db, sid, role, filters, export=export)
    if method == "GET" and (not tail or tail == ["stats"]):
        filters = query.copy()
        option = filters.pop("includeSnapshot", ["0"]) if tail else ["0"]
        check(option in (["0"], ["1"]), 400, "报表快照选项须为单个 0 或 1")
        return statistics(db, sid, _filters(filters, allowed), include_snapshot=option == ["1"])
    if tail in (["stats", "details"], ["export"]):
        check(method == "GET", 403, "安全报表仅供查询")
        if tail == ["stats", "details"]:
            return details(db, sid, _filters(query, allowed | {"metric"}))
        filters = query.copy()
        requested = filters.pop("snapshot", None)
        filters, ticket_details = _report_filters(filters, allowed)
        return export_report(db, sid, filters, include_ticket_details=ticket_details, requested=requested)
    check(tail and tail[0] in TRANSITIONS, 404, "资源不存在")
    kind = tail[0]
    if method == "GET":
        if len(tail) == 1:
            return _list(db, sid, kind, query, role)
        if len(tail) == 2:
            if kind == "inspections":
                filters = _filters(query, {"includeCancellation"})
                entry = next(inspection_plans.read(db, sid, role, filters, tail[1]), None)
                check(entry, 404, "检查或隐患不存在")
                return entry
            check(not query)
            return _get(db, sid, kind, tail[1])
    if method == "PUT" and len(tail) == 2:
        check(isinstance(body, dict) and not query)
        return _revise(db, sid, kind, tail[1], role, body)
    if method == "POST":
        check(role in {"operator", "reviewer"}, 403, "无操作权限")
        check(isinstance(body, dict) and not query)
        if len(tail) == 1:
            return _create(db, sid, kind, role, body)
        if len(tail) == 3 and tail[2] == "actions":
            return _change(db, sid, kind, tail[1], role, body)
    raise Problem(404, "资源不存在")
