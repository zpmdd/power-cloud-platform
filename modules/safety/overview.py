"""按业务日期只读本站的不安全事件、两票档案和巡检派发记录。"""
import json
from datetime import datetime, timedelta, timezone


LOCAL = timezone(timedelta(hours=8))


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


def overview(db, sid, start, end, *, include_project=False):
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
                events.append(item)
        events.sort(key=lambda item: item["date"], reverse=True)
    if "tickets_archive" in tables:
        rows = db.execute("SELECT id, title, archivedOn, type FROM tickets_archive "
                          "WHERE stationId=? AND archivedOn BETWEEN ? AND ? "
                          "AND type IN ('work','operation') ORDER BY archivedOn DESC, id",
                          (sid, start, end))
        tickets = [dict(id=ident, title=title, date=day, type=kind)
                   for ident, title, day, kind in rows]
    if "tasks" in tables:
        rows = db.execute("SELECT id, data FROM tasks WHERE station=? ORDER BY id", (sid,))
        for ident, data in rows:
            task = json.loads(data)
            assigned = next((h.get("at") for h in task.get("history", [])
                             if h.get("action") == "assign"), None)
            day = _business_day(assigned)
            if task.get("stationId", sid) == sid and start <= day <= end:
                inspections.append(dict(id=ident, title=task["title"], date=day,
                                        status=task["status"]))
        inspections.sort(key=lambda item: item["date"], reverse=True)
    return {"stationId": sid, "from": start, "to": end, "events": events,
            "tickets": tickets, "inspections": inspections}
