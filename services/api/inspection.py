"""巡检派单快照、未执行工单调期与单张撤派。"""
import json
import re
from datetime import date

from changes import inspection_actions_match
from domain import (Problem, check, has_task_withdrawal, imported_forms, note, now, plans,
                    task_history_view, task_receipt, task_revision, task_summary, unstarted_assignment,
                    valid_task_history, valid_task_items, verify_version)
from modules import evidence, standards
from modules.exchange.snapshots import can_retain_inspection


def valid_day(value):
    """单笔和 CSV 使用相同的日历校验。只接收 YYYY-MM-DD。"""
    try:
        return isinstance(value, str) and date.fromisoformat(value).isoformat() == value
    except ValueError:
        return False


def _plan_items(plan):
    items = []
    for standard in plan["standards"]:
        scope = {key: standard[key] for key in ("inspectionType", "deviceType", "inspectionAreas") if key in standard}
        for index, item in enumerate(standard["items"], 1):
            items.append(dict(item, id=f"{standard['id']}:{standard['version']}:{index}",
                              standardId=standard["id"], standardVersion=standard["version"],
                              standardName=standard["name"], **scope))
    check(items, 409, "巡检方案没有可用项目，请先配置标准")
    return items


def assignment(db, sid, role, body):
    # 读取配置与创建工单使用同一写事务，防止预览后方案已经变更。
    check(role == "operator", 403, "无派单权限")
    key = body.get("planId")
    check(any(p["id"] == key for p in plans(sid, db)), 400, "方案无效")
    plan = standards.handle(db, "GET", sid, ["plans", key], {}, role, {})
    check(not plan.get("removed"), 409, "巡检方案已移出目录，请刷新后选择其他方案")
    check(plan["enabled"], 409, "巡检方案已停用，请刷新后选择其他方案")
    check(body.keys() <= {"planId", "planVersion", "plannedDate", "plannedEndDate", "workYear", "occurrence"},
          400, "派单仅接受方案编号、方案版本、计划起止日期、年度和巡检次数，请核对字段名")
    check("plannedEndDate" not in body or "plannedDate" in body, 400, "指定结束日期时须填写计划开始日期")
    if "planVersion" not in body:
        check("plannedDate" not in body, 400, "指定计划日期时需传入方案版本")
        check("workYear" not in body and "occurrence" not in body, 400, "指定年度或巡检次数时需传入方案版本")
        return {}  # 保留旧客户端的文字工单格式。
    version = body["planVersion"]
    check(type(version) is int and version > 0, 400, "方案版本无效")
    check(plan["version"] == version, 409, "方案已变更，请刷新并重新核对巡检项目")
    day = body.get("plannedDate", now()[:10])
    end = body.get("plannedEndDate", day)
    check(valid_day(day) and valid_day(end), 400, "计划日期无效")
    check(end >= day, 400, "计划结束日期不能早于开始日期")
    snapshot = dict(planVersion=version, plannedDate=day, workPlan=plan["workPlan"],
                    cycle=plan["cycle"], inspectionItems=_plan_items(plan), answers=[])
    if end != day:
        snapshot["plannedEndDate"] = end
    if "workYear" in body:
        year = body["workYear"]
        check(isinstance(year, str) and re.fullmatch(r"[1-9][0-9]{3}", year), 400, "请填写四位年度")
        snapshot["workYear"] = year
    if "occurrence" in body:
        occurrence = body["occurrence"]
        check(type(occurrence) is int and 0 < occurrence <= 9_007_199_254_740_991,
              400, "巡检次数须为正整数，最大为 9007199254740991")
        snapshot["occurrence"] = occurrence
    return snapshot


def _pending_period(task, original):
    """只接收首派后尚无办理痕迹、能核对原项目和计划的工单。"""
    check(valid_task_history(task), 409, "巡检工单流转记录不完整，请核对原单")
    check(not has_task_withdrawal(task), 409, "巡检任务已有撤派记录，仅可查看")
    check(task["status"] == "assigned" and task.get("result") == "" and task.get("answers", []) == []
          and task.get("photos", []) == [] and "inspectionRecord" not in task
          and all(event["action"] in ("assign", "reschedule")
                  and event.keys().isdisjoint({"result", "answers", "photos", "inspectionRecord"})
                  for event in task["history"]), 409, "仅未执行且没有办理记录的巡检任务可调整计划")
    check(isinstance(task.get("planId"), str) and task["planId"].strip()
          and type(task.get("planVersion")) is int and task["planVersion"] > 0
          and (original is not None or "inspectionSnapshot" in task)
          and valid_task_items(task, original), 409, "无法核实派单时的巡检项目，不能调整计划")
    start = task.get("plannedDate")
    end = task.get("plannedEndDate", start)
    check(valid_day(start) and valid_day(end) and start <= end, 409, "原计划日期不完整，请核对原单")
    return dict(plannedDate=start, plannedEndDate=end)


def _check_original_plan(task, plan):
    check(plan.get("stationId") == task["stationId"] and plan.get("id") == task["planId"]
          and plan.get("version") == task["planVersion"] and plan.get("enabled") is True
          and isinstance(plan.get("workPlan"), str) and plan["workPlan"].strip()
          and isinstance(plan.get("cycle"), str) and plan["cycle"].strip()
          and plan["workPlan"] == task.get("workPlan") and plan["cycle"] == task.get("cycle")
          and all(row.get("stationId") == task["stationId"] for row in plan["standards"])
          and _plan_items(plan) == task["inspectionItems"], 409, "原工作计划或巡检标准与工单不符，请核对")


def _first_assignment(task, plan, receipts):
    """按首派绑定版和第一次调期前的时间还原原单，批派还要逐份对齐留存回执。"""
    _check_original_plan(task, plan)
    if (plan.get("removed") or plan["name"] != task["title"]
            or plan["bindings"] != [dict(id=s["id"], version=s["version"]) for s in plan["standards"]]):
        return None
    first = task_history_view(task, 1)
    if not first or not valid_day(first.get("plannedDate")):
        return None
    issued = dict(task, history=task["history"][:1])
    issued.pop("plannedEndDate", None)
    issued.update(first)
    return issued if all(record == issued for record in receipts) else None


def _withdrawal_view(task, role, original, source=None):
    if has_task_withdrawal(task):
        task = task_receipt(task)
        if original is None:
            task["withdrawalUnverified"] = True
        else:
            start = original["plannedDate"]
            task.update(withdrawn=True, originalSchedule=dict(
                plannedDate=start, plannedEndDate=original.get("plannedEndDate", start)))
    elif original is not None and role == "operator" and source:
        return dict(task=task_receipt(task), original=original, candidate=True, source=source)
    return dict(task=task, original=original, candidate=False)


def _assignment_source(original, receipts):
    # 导入只接收方案、版本及起止日期。缺少回执本身不能证明是单张派发。
    direct = "workYear" in original or "occurrence" in original
    if direct and not receipts:
        return "single"
    if not direct and len(receipts) == 1 and receipts[0] == original:
        return "import"
    return None


def _withdrawal_source(db, sid, task, original, receipts):
    source = _assignment_source(original, receipts)
    if not source or not task.get("inspectionSnapshot") or not {
            "task_imports", "activity_records", "exchange_messages", "exchange_events"} <= db.tables():
        return None
    # imported_forms 也能从导入回执重算项目摘要。办理时须另有独立留存的原件。
    row = db.execute("SELECT digest FROM task_item_snapshots WHERE station=? AND task=?",
                     (sid, task["id"])).fetchone()
    if (row and row[0] == task["inspectionSnapshot"] and inspection_actions_match(db, task)
            and can_retain_inspection(db, sid, task)):
        return source
    return None


def withdrawal_reader(db, sid, role, tid=None):
    """清单与原号回查共用。只读本站已有的派单依据，不复用现行方案。"""
    receipts, versions = {}, {}
    forms = imported_forms(db, sid, tid, receipts=receipts)
    available = evidence.list_verifier(db, sid)

    def read(key, task):
        check(isinstance(task, dict) and task.get("stationId") == sid and task.get("id") == key,
              409, "巡检任务与本站原号不一致，请核对")
        stored = task
        task = {k: v for k, v in task.items() if k not in (
            "taskRevision", "readOnly", "withdrawn", "withdrawalUnverified", "originalSchedule")}
        summary = task_summary(task, forms.get(key))
        original = None
        if (forms.get(key) and not summary.get("historyIncomplete") and not summary.get("itemsIncomplete")
                and unstarted_assignment(task) and available(key, task)):
            try:
                if not has_task_withdrawal(task):
                    _pending_period(task, forms[key])
                ref = task["planId"], task["planVersion"]
                if ref not in versions:
                    versions[ref] = standards.handle(db, "GET", sid, ["plans", ref[0]],
                                                     {"version": [str(ref[1])]}, role, {})
                original = _first_assignment(task, versions[ref], receipts.get(key, ()))
            except Problem as exc:
                if exc.status not in (400, 404, 409):
                    raise
            except (KeyError, TypeError, ValueError, AttributeError):
                pass  # 旧原件字段不全时只读，不能据此认定撤派。
        source = None
        if original is not None and role == "operator" and stored == task and not has_task_withdrawal(task):
            source = _withdrawal_source(db, sid, task, original, receipts.get(key, ()))
        return _withdrawal_view(summary, role, original, source)

    return read


def _requested_period(body, before, work_year):
    start = body["plannedDate"]
    end = body.get("plannedEndDate", start)
    check(valid_day(start) and valid_day(end) and start <= end, 400, "请填写有效且先后有序的计划起止日期")
    # 原业务年度可能与首派计划的开始年不同，结束日允许跨年。
    year = work_year if work_year is not None else before["plannedDate"][:4]
    check(start[:4] == year, 400, "计划开始日须在原任务年度内")
    after = dict(plannedDate=start, plannedEndDate=end)
    check(before != after, 400, "计划起止日期未发生变化")
    return after


def _confirmed_task(db, sid, tid, body):
    check(body["confirmedNotStarted"] is True and body["confirmedOfflineDrafts"] is True,
          400, "请确认尚未开工并已协调离线草稿")
    check(type(body["version"]) is int and body["version"] > 0, 400, "请提供当前巡检工单版本")
    revision = body["taskRevision"]
    check(isinstance(revision, str) and re.fullmatch(r"[0-9a-f]{64}", revision),
          400, "请提供最新的巡检任务核对值")
    reason = note(body, "reason")
    row = db.execute("SELECT data FROM tasks WHERE station=? AND id=?", (sid, tid)).fetchone()
    check(row, 404, "巡检任务不存在")
    task = json.loads(row[0])
    check(isinstance(task, dict) and task.get("stationId") == sid and task.get("id") == tid,
          409, "巡检工单与当前站点或编号不符，请刷新")
    verify_version(body, task.get("version"))
    check(revision == task_revision(task), 409, "巡检任务内容已变更，请刷新后重新核对")
    return task, reason


def withdraw(db, sid, tid, role, body):
    check(role == "operator", 403, "仅运行员可撤派巡检任务")
    fields = {"version", "taskRevision", "reason", "confirmedNotStarted", "confirmedOfflineDrafts"}
    check(isinstance(body, dict) and body.keys() == fields, 400, "请提交工单版本、核对值、撤派原因和两项确认")
    task, reason = _confirmed_task(db, sid, tid, body)
    read = withdrawal_reader(db, sid, role, tid)
    current = read(tid, task)
    check(current["candidate"] and current["task"]["taskRevision"] == body["taskRevision"],
          409, "仅能撤派来源、首派原件和关联均可核实的未执行巡检任务，请重新核对原号")

    start = task["plannedDate"]
    before = dict(plannedDate=start, plannedEndDate=task.get("plannedEndDate", start))
    event = dict(action="withdraw", role=role, at=now(), note=reason, before=before)
    retained = dict(task, version=task["version"] + 1, history=[*task["history"], event])
    # 按原号回查的同一规则核对末版，只保存原单业务字段及新履历。
    result = read(tid, retained)
    check(result["task"].get("withdrawn") and result["original"] == current["original"],
          409, "无法核对撤派履历与首派计划，请刷新后核实")
    changed = db.execute("UPDATE tasks SET data=? WHERE station=? AND id=?", (json.dumps(retained), sid, tid))
    check(changed.rowcount == 1, 409, "巡检工单已变更，请刷新后核对")
    return result["task"]


def reschedule(db, sid, tid, role, body):
    check(role == "operator", 403, "仅运行员可调整巡检计划")
    fields = {"version", "taskRevision", "plannedDate", "reason", "confirmedNotStarted", "confirmedOfflineDrafts"}
    check(isinstance(body, dict) and body.keys() - {"plannedEndDate"} == fields,
          400, "请提交工单版本、核对值、新计划日期、调整原因和两项确认")
    task, reason = _confirmed_task(db, sid, tid, body)
    task.pop("taskRevision", None)
    before = _pending_period(task, imported_forms(db, sid, tid).get(tid))
    evidence.require_available(db, sid, tid, task)
    # 只查首派引用的方案和标准版本，后续模板修订不改变原工单。
    try:
        plan = standards.handle(db, "GET", sid, ["plans", task["planId"]],
                                {"version": [str(task["planVersion"])]}, role, {})
        _check_original_plan(task, plan)
    except Problem as exc:
        if exc.status not in (400, 404):
            raise
        raise Problem(409, "无法核实原工作计划或巡检标准，请核对原单") from exc

    after = _requested_period(body, before, task.get("workYear"))
    task.update(after)
    if after["plannedDate"] == after["plannedEndDate"]:
        del task["plannedEndDate"]
    task["version"] += 1
    task["history"].append(dict(action="reschedule", role=role, at=now(), note=reason, before=before, after=after))
    changed = db.execute("UPDATE tasks SET data=? WHERE station=? AND id=?", (json.dumps(task), sid, tid))
    check(changed.rowcount == 1, 409, "巡检工单已变更，请刷新后核对")
    return task
