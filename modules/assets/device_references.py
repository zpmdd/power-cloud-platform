"""本站接入设备的直接业务引用。只读原号，不据此判断设备能否退役。"""
import json

from domain import Problem, check, devices, has_task_withdrawal, imported_forms, station_allowed, task_summary
from modules import defects, permit_drills, standards
from modules.inspections.dispatch import withdrawal_check


def _counts(groups, partial):
    # 无法归属的记录不摊给每台设备。部分可核时只报已确认的正数。
    return dict(coverage="partial" if partial else "direct",
                **{name: len(ids) if ids or not partial else None for name, ids in groups.items()})


def _device_match(items, did):
    """True 为原号命中，False 为明确无直接引用，None 为缺少归属依据。"""
    result = False
    for item in items:
        obj = item.get("inspectionObject") if isinstance(item, dict) else None
        if not isinstance(obj, dict):
            result = None
        elif obj.get("kind") == "device" and obj.get("id"):
            if obj["id"] == did:
                return True
        elif obj.get("kind") != "area":
            result = None
    return result


def _orders(entries, initial):
    groups = dict(active=set(), archived=set(), withdrawn=set())
    partial = False
    for key, status, withdrawn in entries:
        if withdrawn is None:
            partial = True
        elif withdrawn:
            groups["withdrawn"].add(key)
        elif status == "archived":
            groups["archived"].add(key)
        elif status in (initial, "submitted", "returned"):
            groups["active"].add(key)
        else:
            partial = True
    return _counts(groups, partial)


def _defects(db, sid, did, role):
    current = defects.handle(db, "GET", sid, [], {"deviceId": [did]}, role, None)
    retained = defects.handle(db, "GET", sid, ["withdrawn"], {}, role, None)
    for row in current + retained:
        if row.get("stationId") != sid or not row.get("deviceId"):
            yield None, None, None
        elif row["deviceId"] == did:
            yield row["id"], row["status"], bool(row.get("withdrawal"))


def _tasks(db, sid, did, can_read_plans):
    forms = imported_forms(db, sid)
    retained = withdrawal_check(db, sid)
    for key, raw in db.execute("SELECT id,data FROM tasks WHERE station=?", (sid,)):
        task = json.loads(raw)
        if not isinstance(task, dict) or task.get("stationId") != sid or task.get("id") != key:
            yield key, None, None
            continue
        row = task_summary(task, forms.get(key))
        if not row.get("inspectionItems") or any(row.get(flag) for flag in (
                "itemsIncomplete", "itemsUnverified", "historyIncomplete", "withdrawalUnverified")):
            yield key, None, None
            continue
        matched = _device_match(row["inspectionItems"], did)
        if matched is None:
            yield key, None, None
            continue
        if not matched:
            continue
        withdrawn = False
        if has_task_withdrawal(row):
            # 撤派后原阶段仍为 assigned，只有核回首派绑定版才列为撤派留存。
            withdrawn = None
            try:
                if can_read_plans and retained(key, row):
                    withdrawn = True
            except Problem as exc:
                if exc.status != 409:
                    raise
        yield key, row["status"], withdrawn


def _drills(rows, did):
    groups = dict(active=set(), archived=set(), previousOnly=set())
    for row in rows:
        history = row["history"]
        if history[-1]["deviceId"] == did:
            groups["archived" if row["status"] == "archived" else "active"].add(row["id"])
        elif any(step["deviceId"] == did for step in history):
            groups["previousOnly"].add(row["id"])
    return _counts(groups, False)


def _histories(db, sid, kind, latest):
    field = "items" if kind == "standard" else "bindings"
    for row in latest:
        if kind == "plan" and row["version"] == 0:  # 目录中尚未配置的方案没有绑定版。
            continue
        versions = ([row] if row["version"] == 1 else
                    standards._versions(db, sid, kind, row["id"], history=True))
        check(versions and len(versions) == row["version"] and all(
            entry.get("stationId") == sid and entry.get("id") == row["id"]
            and entry.get("version") == len(versions) - i and isinstance(entry.get(field), list)
            for i, entry in enumerate(versions)), 409, "巡检配置版本未核实")
        yield versions


def _configuration(standard_history, plan_history, did):
    specs = dict(current=set(), stopped=set(), previousOnly=set())
    plans = dict(enabled=set(), paused=set(), removed=set(), previousOnly=set(), usingStopped=set())
    matches, stopped = {}, set()
    incomplete_specs = incomplete_plans = False
    for versions in standard_history:
        latest = versions[0]
        key = latest["id"]
        if not standards._reference_open(latest):
            stopped.add(key)
        for doc in versions:
            matches[key, doc["version"]] = _device_match(doc["items"], did)
        current = matches[key, latest["version"]]
        if current:
            specs["stopped" if key in stopped else "current"].add(key)
        elif current is None:
            incomplete_specs = True
        elif any(matches[key, doc["version"]] for doc in versions[1:]):
            specs["previousOnly"].add(key)
        elif any(matches[key, doc["version"]] is None for doc in versions[1:]):
            incomplete_specs = True

    for versions in plan_history:
        for index, plan in enumerate(versions):
            # 按方案原绑定取版，标准停止新引用不自动解除旧绑定。
            pinned = {ref.get("id"): matches.get((ref.get("id"), ref.get("version"))) for ref in plan["bindings"]}
            hit = any(pinned.values())
            if not pinned or None in pinned.values():
                incomplete_plans = True
                if not hit:
                    break
            if not hit:
                continue
            key = plan["id"]
            if index:
                plans["previousOnly"].add(key)
            elif plan.get("removed"):
                plans["removed"].add(key)
            else:
                plans["enabled" if plan["enabled"] else "paused"].add(key)
                if any(matched and ref in stopped for ref, matched in pinned.items()):
                    plans["usingStopped"].add(key)
            break
    return dict(standards=_counts(specs, incomplete_specs), plans=_counts(plans, incomplete_plans))


def read(db, sid, did, role, *, visible):
    """由站内只读入口传入已核可读的资源名集合，不接收客户端指定的范围。"""
    check(station_allowed(db, role, sid), 403, "无该站权限")
    check(any(dev["id"] == did for dev in devices(sid)), 404, "本站未找到该接入设备")
    tables = db.tables()
    result = dict(scopeLimited=False)
    for source, required, keys in (
        ("defects", {"defects_records", "defects_history", "defects_report_withdrawals", "defects_event_times",
                     "defects_report_details", "defects_report_review_types", "defects_loss_entries",
                     "defects_loss_receipts"}, ("defects",)),
        ("tasks", {"tasks", "task_item_snapshots"}, ("tasks",)),
        ("permit-drills", {"permit_drill_records", "permit_drill_steps"}, ("drills",)),
        ("standards", {"standards_versions", "inspection_plan_names"}, ("standards", "plans")),
    ):
        if source not in visible:
            result["scopeLimited"] = True
            continue
        for key in keys:
            result[key] = dict(coverage="unverified")
        if not required <= tables:
            continue
        try:
            if source == "defects":
                result["defects"] = _orders(_defects(db, sid, did, role), "reported")
            elif source == "tasks":
                result["tasks"] = _orders(_tasks(db, sid, did, "standards" in visible), "assigned")
            elif source == "permit-drills":
                result["drills"] = _drills(permit_drills._records(db, sid), did)
            else:
                result.update(_configuration(
                    _histories(db, sid, "standard", standards._current(db, sid, "standard")),
                    _histories(db, sid, "plan", standards._plans(db, sid, removed=None)), did))
        except Problem as exc:
            if exc.status not in (404, 409):
                raise
    return result
