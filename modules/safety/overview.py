"""按业务日期只读本站的不安全事件、两票档案和巡检派发记录。"""
import json
from datetime import datetime, timedelta, timezone

from domain import Problem, check, valid_task_history
from modules import tickets as ticket_archive


LOCAL = timezone(timedelta(hours=8))
UNKNOWN_DISPATCH = "巡检工单流转资料不完整，无法确认派发日期，请核实后重试"


def _business_day(value):
    """带时区的历史时间转为东八区。未记业务时间时不以其他日期代替。"""
    if not isinstance(value, str):
        return ""
    try:
        stamp = datetime.fromisoformat(value.replace("Z", "+00:00"))
        if stamp.tzinfo:
            stamp = stamp.astimezone(LOCAL)
        return stamp.date().isoformat()
    except (ValueError, OverflowError):
        return ""


def _dispatch_day(task):
    # 仅凭首条派发确定所属期间，不能用计划日或残留的提交、归档时间替代。
    history = task.get("history")
    first = history[0] if isinstance(history, list) and history else None
    if isinstance(first, dict) and first.get("action") == "assign" and first.get("role") == "operator":
        day = _business_day(first.get("at"))
        if day:
            return day
    raise Problem(409, UNKNOWN_DISPATCH)


def overview(db, sid, start, end, *, include_project=False, include_ticket_details=False, versions=None):
    # 历史库可只含部分台账。读取时不建表、不补种子。
    tables = {row[0] for row in db.execute(
        "SELECT name FROM sqlite_master WHERE type='table' "
        "AND name IN ('equipment_records','tickets_archive','tasks')")}
    events, tickets, inspections = [], [], []
    if "equipment_records" in tables:
        rows = db.execute("SELECT id, data FROM equipment_records "
                          "WHERE station=? AND kind='events' ORDER BY id", (sid,))
        for ident, data in rows:
            event = json.loads(data)
            day = _business_day(event.get("occurredAt"))
            if event.get("stationId", sid) == sid and start <= day <= end:
                item = dict(id=ident, title=event["description"], date=day, status=event["status"])
                if include_project:
                    item["project"] = event.get("project") or ""
                if versions is not None:
                    versions.setdefault("events", {})[ident] = event.get("version")
                events.append(item)
        events.sort(key=lambda item: item["date"], reverse=True)
    if "tickets_archive" in tables:
        # 两种响应均按归档日取同一批记录。完成时间仅用于对照，不改变所属周月。
        for row in ticket_archive.archived_between(db, sid, start, end):
            if row["type"] not in ("work", "operation"):
                continue
            item = dict(id=row["id"], title=row["title"], date=row["archivedOn"], type=row["type"])
            if include_ticket_details:
                item.update(project=row["project"], status=row["status"], completedAt=row["completedAt"])
            if versions is not None and "version" in row:
                versions.setdefault("tickets", {})[row["id"]] = row["version"]
            tickets.append(item)
    if "tasks" in tables:
        rows = db.execute("SELECT id, data FROM tasks WHERE station=? ORDER BY id", (sid,))
        for ident, data in rows:
            try:
                task = json.loads(data)
            except (ValueError, TypeError, RecursionError):
                raise Problem(409, UNKNOWN_DISPATCH) from None
            check(isinstance(task, dict), 409, UNKNOWN_DISPATCH)
            if task.get("stationId", sid) != sid:
                continue
            day = _dispatch_day(task)
            if start <= day <= end:
                check(valid_task_history(task), 409,
                      "巡检工单流转资料不完整或与当前版本不符，无法统计本期巡检派发，请核实后重试")
                if versions is not None:
                    versions.setdefault("patrols", {})[ident] = task["version"]
                inspections.append(dict(id=ident, title=task["title"], date=day, status=task["status"]))
        inspections.sort(key=lambda item: item["date"], reverse=True)
    return {"stationId": sid, "from": start, "to": end, "events": events,
            "tickets": tickets, "inspections": inspections}
