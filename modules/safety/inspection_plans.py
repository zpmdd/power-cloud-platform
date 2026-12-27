"""安全检查误排的只读依据。取消只认原号末次事件，保留原计划及其修订。"""
import json
from collections import Counter
from datetime import datetime

from domain import Problem, check


def cancelled(entry):
    history = entry.get("history")
    return (entry.get("status") == "planned" and isinstance(history, list) and bool(history)
            and isinstance(history[-1], dict) and history[-1].get("action") == "cancel")


def _snapshot(values):
    from . import PLAN_FIELDS, _plan_fields

    if not isinstance(values, dict) or not values.keys() <= set(PLAN_FIELDS):
        return None
    # 旧计划未设检查人。与原修订快照一样，仅在比较时按空值处理。
    fields = {"inspector": "", **values}
    try:
        return fields if _plan_fields(fields) == fields else None
    except Problem:
        return None


def eligible(entry, sid, ident, linked_count):
    """从当前计划逐版回看，只有原排定和衔接完整的正常修订可供核对。"""
    from . import PLAN_FIELDS

    history = entry.get("history")
    if (linked_count != 0 or not ident or entry.get("id") != ident or entry.get("stationId") != sid
            or entry.get("status") != "planned" or entry.get("result") != ""
            or "checkedDate" not in entry or entry["checkedDate"] is not None
            or "archivedAt" not in entry or entry["archivedAt"] is not None
            or "problemCount" in entry or "rectifiedCount" in entry or entry.get("inspectionId")
            or not isinstance(history, list) or not history or type(entry.get("version")) is not int
            or entry["version"] != len(history)):
        return False
    current = _snapshot({key: entry[key] for key in PLAN_FIELDS if key in entry})
    later = None
    for version in range(len(history), 0, -1):
        step = history[version - 1]
        if (not current or not isinstance(step, dict) or step.get("role") != "operator"
                or not isinstance(step.get("note"), str) or not step["note"].strip()
                or len(step["note"]) > 1000):
            return False
        try:
            at = datetime.fromisoformat(step.get("at"))
        except (ValueError, TypeError):
            return False
        if not at.tzinfo or (later is not None and at > later):
            return False
        later = at
        if version == 1:
            return (step.get("action") == "plan" and step["note"] == current["content"]
                    and step.keys() == {"action", "at", "role", "note"})
        if (step.get("action") != "revise" or type(step.get("version")) is not int
                or step["version"] != version or _snapshot(step.get("after")) != current
                or step.keys() != {"action", "at", "role", "note", "version", "before", "after"}):
            return False
        before = _snapshot(step["before"])
        if before == current:
            return False
        current = before


def link_counts(sid, rows):
    """关联按本站全部隐患核对，不以项目、期间或销号状态缩小范围。"""
    counts = Counter()
    for ident, source, data in rows:
        try:
            hazard = json.loads(data)
        except (ValueError, TypeError):
            return None
        if (not isinstance(hazard, dict) or hazard.get("stationId") != sid or hazard.get("id") != ident
                or "inspectionId" not in hazard or hazard["inspectionId"] != source):
            return None
        if source is not None:
            counts[source] += 1
    return counts


def items(rows, sid, role, *, scope=None, include=False, counts=None):
    """清单分开读取。按号回看不限制范围，标记不写回原单。"""
    for ident, source, data in rows:
        entry = json.loads(data)
        retained = cancelled(entry)
        if scope is not None and retained != (scope == "cancelled"):
            continue
        if retained:
            entry.update(cancelled=True, readOnly=True)
        if include:
            linked = counts.get(ident, 0) if counts is not None and source is None else None
            candidate = role == "operator" and not retained and eligible(entry, sid, ident, linked)
            entry.update(cancelled=retained, linkedHazardCount=linked,
                         cancellationCandidate=candidate, supportsCancellation=False)
        yield entry


def read(db, sid, role, filters, ident=None):
    scope = filters.get("scope", "active")
    check(scope in ("active", "cancelled") and (scope == "active" or "status" not in filters),
          400, "请选择有效检查状态或单独查询已撤销计划")
    option = filters.get("includeCancellation", "0")
    check(option in ("0", "1"), 400, "撤销依据选项须为 0 或 1")
    counts = None
    if option == "1":
        counts = link_counts(sid, db.execute(
            "SELECT id, inspectionId, data FROM safety_records WHERE station=? AND kind='hazards'", (sid,)))
    sql = "SELECT id, inspectionId, data FROM safety_records WHERE station=? AND kind='inspections'"
    rows = (db.execute(sql + " AND id=?", (sid, ident)) if ident is not None
            else db.execute(sql + " ORDER BY pc_order DESC", (sid,)))
    return items(rows, sid, role, scope=scope if ident is None else None, include=option == "1", counts=counts)
