"""虚构设备清单和按日期人工登记的计划。只保留设备次序，不调度设备。"""

import re
from datetime import date

from domain import Problem, check, devices, verify_version

from . import rules


def day_value(value):
    check(isinstance(value, str) and re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value),
          400, "日期须为 YYYY-MM-DD")
    try:
        return date.fromisoformat(value)
    except ValueError:
        raise Problem(400, "请输入有效日期") from None


def _schedule(data):
    start, end = day_value(data["startDate"]), day_value(data["endDate"])
    check(start <= end, 400, "结束日期不得早于开始日期")
    check(type(data["enabled"]) is bool, 400, "请明确是否启用计划")
    days = data["intervalDays"]
    if data["schedule"] == "once":
        check(start == end and days is None, 400, "单次计划起止须同日，间隔须为空")
    else:
        check(data["schedule"] == "interval" and type(days) is int and 1 <= days <= 365,
              400, "周期计划须设置 1–365 天的整数间隔")


def _due(plan, day):
    if not plan["enabled"] or not plan["startDate"] <= day <= plan["endDate"]:
        return False
    return plan["schedule"] == "once" or (day_value(day) - day_value(plan["startDate"])).days % plan["intervalDays"] == 0


def _catalog(sid):
    return {d["id"]: {k: d[k] for k in ("id", "name", "type", "model")}
            for d in devices(sid) if d["stationId"] == sid}


def _equipment(sid, ids, stored):
    check(isinstance(ids, list) and 1 <= len(ids) <= 99 and all(isinstance(i, str) and i for i in ids)
          and len(set(ids)) == len(ids), 400, "须按次序选择 1–99 个不重复的设备")
    if stored is None:
        catalog = _catalog(sid)
        check(all(i in catalog for i in ids), 404, "本站没有对应设备")
        rows = [catalog[i] for i in ids]
    else:
        # 历史重放不能用今天的目录覆盖当时的名称和型号。
        rows = stored["devices"]
    check(isinstance(rows, list) and len(rows) == len(ids))
    for key, row in zip(ids, rows):
        check(isinstance(row, dict) and row.keys() == {"id", "name", "type", "model"}
              and row["id"] == key and re.fullmatch(re.escape(sid) + r"-D[1-9][0-9]*", key)
              and all(isinstance(v, str) and v.strip() and v.isprintable() for v in row.values()))
    return rows


def _unchanged(snapshot, catalog):
    return all(catalog.get(row["id"]) == row for row in snapshot["devices"])


def _binding(state, drone_id):
    return next(v["version"] for v in reversed(state.history[drone_id]) if v["action"] in ("register", "bind"))


def _blocked(state, plan, catalog):
    template = rules.find(state.current, "template", plan["templateId"])
    if template["version"] != plan["templateVersion"]:
        return "设备次序模板已改版，请先更新计划"
    drone = rules.find(state.current, "drone", plan["droneId"])
    if drone["nestId"] != plan["nestId"] or _binding(state, drone["id"]) != plan["bindingVersion"]:
        return "无人机关联已变化，请先更新计划"
    if catalog is not None and not _unchanged(plan, catalog):
        return "设备档案已变化，请复核模板和计划"
    return None


def overview(state, query):
    check(query.keys() == {"date"} and isinstance(query["date"], (list, tuple))
          and len(query["date"]) == 1, 400, "请选择一个核对日期")
    day = query["date"][0]
    day_value(day)
    catalog = _catalog(state.sid)
    plans = state.read(["plans"])
    due = []
    for plan in plans:
        if not _due(plan, day):
            continue
        issued = state.generated.get((plan["id"], day))
        reason = None if issued else _blocked(state, plan, catalog)
        due.append(dict(planId=plan["id"], planVersion=plan["version"], date=day, reason=reason,
                        status="registered" if issued else "blocked" if reason else "ready",
                        taskId=issued[1]["id"] if issued else None))
    return dict(stationId=state.sid, simulation=True, date=day, devices=list(catalog.values()),
                templates=state.read(["templates"]), plans=plans, due=due)


def change(state, key, kind, action, data, role, actor_id, at, stored):
    if action == "register":
        check(key not in state.current, 409, "记录已存在")
        item = dict(stationId=state.sid, simulation=True, id=key, kind=kind, version=1, sequence=0, **data)
    else:
        old = rules.find(state.current, kind, key)
        verify_version(data, old["version"])
        item = old | data
        item["version"] += 1
    item.update(action=action, role=role, actorId=actor_id, at=at, messageId=None)
    if kind == "template":
        item["devices"] = _equipment(state.sid, item["deviceIds"], stored)
        return item

    _schedule(item)
    if action == "revise" and not item["enabled"] and all(
            old[k] == v for k, v in data.items() if k != "enabled"):
        # 即使原机巢或模板已经变化，仍可仅停用原计划。
        return item
    template = rules.find(state.current, "template", item["templateId"])
    check(template["version"] == item["templateVersion"], 409, "设备次序模板已变化，请刷新")
    rules.find(state.current, "nest", item["nestId"])
    drone = rules.find(state.current, "drone", item["droneId"])
    check(drone["nestId"] == item["nestId"], 409, "无人机与所选机巢不匹配，请刷新")
    if stored is None:
        check(_unchanged(template, _catalog(state.sid)), 409, "设备档案已变化，请先复核模板")
    item.update(templateName=template["name"], deviceIds=template["deviceIds"], devices=template["devices"],
                bindingVersion=_binding(state, drone["id"]))
    return item


def generate(state, key, data, role, actor_id, at, stored):
    plan = rules.find(state.current, "plan", data["planId"])
    verify_version(data, plan["version"])
    day = data["date"]
    day_value(day)
    check(_due(plan, day), 409, "该计划在所选日期未启用或未到期")
    check((plan["id"], day) not in state.generated, 409, "本期已登记任务")
    reason = _blocked(state, plan, _catalog(state.sid) if stored is None else None)
    check(not reason, 409, reason)
    fields = dict(name=data["name"], code=data["code"], nestId=plan["nestId"], droneId=plan["droneId"])
    item = rules.apply(state.current, state.sid, key, "task", "register", fields, role, actor_id, at)
    item.update(planId=plan["id"], planVersion=plan["version"], plannedDate=day,
                templateId=plan["templateId"], templateVersion=plan["templateVersion"],
                templateName=plan["templateName"], deviceIds=plan["deviceIds"], devices=plan["devices"],
                visitedDeviceIds=[], arrivedDeviceId=None)
    state.generated[plan["id"], day] = (data, item)
    return item


def verify_arrival(item):
    check(_unchanged(item, _catalog(item["stationId"])), 409, "任务中的设备档案已变化，请核实")
