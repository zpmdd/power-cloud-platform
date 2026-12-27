"""已限定本站与查询期间的巡检原单，按首次派单日归属。"""

from datetime import datetime, timedelta, timezone

from domain import Problem, check, imported_forms, task_history_view, valid_task_items


def local_day(at):
    stamp = datetime.fromisoformat(at.replace("Z", "+00:00"))
    if stamp.tzinfo:
        stamp = stamp.astimezone(timezone(timedelta(hours=8)))
    return stamp.date().isoformat()


def assigned_day(task):
    history = task.get("history")
    first = history[0] if isinstance(history, list) and history else None
    if isinstance(first, dict) and first.get("action") == "assign" and first.get("role") == "operator":
        at = first.get("at")
        if isinstance(at, str) and len(at) >= 16:
            try:
                return local_day(at)
            except (ValueError, OverflowError):
                pass
    raise Problem(409, "巡检工单流转资料不完整，无法确认派单日期，请核实后重试")


def dispatch_counts(issued, withdrawn):
    # 没有撤派时保留原报表和快照的字段集合。
    if not withdrawn:
        return {}
    return dict(issuedCount=issued, effectiveCount=issued - withdrawn, withdrawnCount=withdrawn)


def withdrawal_check(db, sid):
    """只核对留存依据，不生成办理候选。首次遇到范围内撤派时才读本站原件。"""
    forms = available = plans = None
    receipts, versions = {}, {}
    message = "巡检撤派流转或首派依据不完整，无法确认本期有效单，请核实后重试"

    def retained(key, task):
        nonlocal forms, available, plans
        check(task.get("stationId") == sid and task.get("id") == key, 409, "巡检任务与本站原号不一致，请核对")
        view = task_history_view(task)
        check(view, 409, "巡检工单流转资料不完整或与当前版本不符，请核实后重试")
        if not view.get("withdrawn"):
            return False
        # 概览没有办理岗位。复用原单核对函数和派单时绑定版，不代入其他岗位或当前方案。
        from inspection import _first_assignment
        from modules import evidence, standards

        if forms is None:
            check({"task_item_snapshots", "evidence_photos", "standards_versions", "inspection_plan_names"}
                  <= db.tables(), 409, message)
            forms = imported_forms(db, sid, receipts=receipts)
            available = evidence.list_verifier(db, sid)
            plans = {p["id"]: p for p in standards._plans(db, sid, removed=None)}
        task = {k: v for k, v in task.items() if k not in (
            "taskRevision", "readOnly", "withdrawn", "withdrawalUnverified", "originalSchedule")}
        check(forms.get(key) and not task.get("historyIncomplete") and not task.get("itemsIncomplete")
              and valid_task_items(task, forms[key]) and available(key, task), 409, message)
        ref = task["planId"], task["planVersion"]
        try:
            if ref not in versions:
                versions[ref] = standards._detail(db, sid, plans[ref[0]], ref[1])
            original = _first_assignment(task, versions[ref], receipts.get(key, ()))
        except Problem as exc:
            if exc.status not in (400, 404, 409):
                raise
            raise Problem(409, message) from None
        except (KeyError, TypeError, ValueError, AttributeError):
            raise Problem(409, message) from None
        check(original is not None, 409, message)
        return True

    return retained
