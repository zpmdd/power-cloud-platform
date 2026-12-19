"""手工录入的虚构回执。写入和离线复核共用同一组状态规则。"""

import re

from domain import check, verify_version

LOW_BATTERY = 20
COLLECTIONS = {"nests": "nest", "drones": "drone", "tasks": "task", "templates": "template", "plans": "plan"}
ACTIONS = {
    "nest": {"telemetry": "telemetry"},
    "drone": {"telemetry": "telemetry", "binding": "bind"},
    "task": {"receipts": "receipt", "review": "review", "arrivals": "arrival"},
    "template": {"revisions": "revise"},
    "plan": {"revisions": "revise"},
}
_FINISHED = ("completed", "failed")
_COMMON = {"version", "messageId", "sequence"}
_FIELDS = {
    "telemetry": _COMMON | {"online", "battery", "signal"},
    "bind": {"version", "nestId"},
    "receipt": _COMMON | {"status", "progress", "note"},
    "arrival": _COMMON | {"deviceId", "note"},
    "generate": {"version", "planId", "date", "name", "code"},
    "review": {"version", "note"},
}
_REGISTER = {
    "nest": {"name", "code"},
    "drone": {"name", "code", "nestId"},
    "task": {"name", "code", "nestId", "droneId"},
    "template": {"name", "code", "deviceIds"},
    "plan": {"name", "code", "templateId", "templateVersion", "nestId", "droneId",
             "schedule", "startDate", "endDate", "intervalDays", "enabled"},
}


def valid_id(value):
    return isinstance(value, str) and re.fullmatch("[0-9a-f]{32}", value)


def authorize(role, action, actor_id):
    check(role == ("reviewer" if action == "review" else "operator"), 403, "无此航巡演练操作权限")
    check(actor_id is None or valid_id(actor_id), 403, "操作者身份无效")


def _text(value, limit, label):
    check(isinstance(value, str) and value.isprintable() and 0 < len(value.strip()) <= limit,
          400, f"{label}须为 1–{limit} 个可打印字符")
    return value.strip()


def _number(value, minimum, maximum, label):
    check(type(value) is int and minimum <= value <= maximum, 400, f"{label}须为 {minimum}–{maximum} 的整数")


def normalize(kind, action, body):
    check(kind in _REGISTER and (action == "register" or action in ACTIONS[kind].values()
                                 or (kind, action) == ("task", "generate")),
          400, "演练记录类别或操作无效")
    if action == "revise":
        fields = _REGISTER[kind] - {"code"} | {"version"}
    else:
        fields = _REGISTER[kind] if action == "register" else _FIELDS[action]
    check(isinstance(body, dict) and body.keys() == fields, 400, "请只提供本次演练所需的完整字段")
    data = body.copy()
    for field, limit, label in (("code", 32, "编码"), ("messageId", 64, "消息号")):
        if field in data:
            value = _text(data[field], limit, label)
            check(re.fullmatch("[A-Za-z0-9][A-Za-z0-9_-]*", value), 400, f"{label}格式无效")
            data[field] = value.upper() if field == "code" else value
    for field, limit, label in (("name", 60, "名称"), ("note", 200, "说明")):
        if field in data:
            data[field] = _text(data[field], limit, label)
    for field in ("nestId", "droneId", "templateId", "planId"):
        if field in data:
            check(valid_id(data[field]), 400, "请选择本站有效的关联记录")
    for field, label in (("version", "版本"), ("sequence", "回执序号"), ("templateVersion", "模板版本")):
        if field in data:
            _number(data[field], 1, 2**31 - 1, label)
    if action == "arrival":
        check(isinstance(data["deviceId"], str) and data["deviceId"], 400, "请选择到点设备")
    elif action == "telemetry":
        check(type(data["online"]) is bool, 400, "请明确是否在线")
        if data["online"]:
            _number(data["battery"], 0, 100, "电量")
            _number(data["signal"], 0, 100, "信号")
        else:
            check(data["battery"] is None and data["signal"] is None, 400, "离线回执的电量和信号须为空")
    elif action == "receipt":
        check(data["status"] in ("inProgress", "completed", "failed"), 400, "任务回执状态无效")
        _number(data["progress"], 0, 100, "任务进度")
        check((data["status"] == "completed") == (data["progress"] == 100),
              400, "完成时进度须为 100%，其余状态须低于 100%")
    return data


def find(current, kind, key):
    item = current.get(key)
    check(item and item["kind"] == kind, 404, "本站没有对应的航巡演练记录")
    return item


def _register(current, sid, key, kind, data):
    check(key not in current, 409, "记录已存在")
    if kind != "nest":
        find(current, "nest", data["nestId"])
    if kind == "task":
        drone = find(current, "drone", data["droneId"])
        check(drone["nestId"] == data["nestId"], 409, "无人机与所选机巢不匹配，请刷新")
        state = dict(status="registered", progress=0, note=None, reviewNote=None)
    else:
        state = dict(status="unknown", online=None, signal=None, battery=None, activeAlerts=[])
    return dict(stationId=sid, simulation=True, id=key, kind=kind, version=1, sequence=0,
                nestId=None, **state) | data


def _telemetry(item, data):
    if data["online"]:
        low = data["battery"] <= LOW_BATTERY
        item["status"] = "lowBattery" if low else "online"
        alerts = ["lowBattery"] if low else []
    else:
        # 失联期间没有新电量读数，留存此前未恢复的低电告警。
        item["status"] = "offline"
        alerts = [a for a in item["activeAlerts"] if a == "lowBattery"] + ["offline"]
    item.update(online=data["online"], battery=data["battery"], signal=data["signal"], activeAlerts=alerts)


def _task(item, data, action):
    if "planId" in item:
        item["arrivedDeviceId"] = None
    if action == "review":
        check(item["status"] in _FINISHED and item["reviewNote"] is None, 409, "仅可为已结束的任务登记一次处置")
        item["reviewNote"] = data["note"]
        return
    check(item["status"] not in _FINISHED, 409, "任务已结束，无法再接收进度")
    if action == "arrival":
        check("planId" in item, 409, "仅计划任务可登记到点")
        index = len(item["visitedDeviceIds"])
        check(index < len(item["deviceIds"]) and data["deviceId"] == item["deviceIds"][index],
              409, "请按任务快照中的设备次序登记到点")
        item.update(status="inProgress", progress=99 * (index + 1) // len(item["deviceIds"]),
                    visitedDeviceIds=item["deviceIds"][:index + 1], arrivedDeviceId=data["deviceId"],
                    note=data["note"])
        return
    if "planId" in item:
        check(data["status"] != "inProgress", 409, "计划任务请通过到点回执更新进度")
        check(data["status"] == "failed" or item["visitedDeviceIds"] == item["deviceIds"],
              409, "仍有设备没有到点回执，无法登记完成")
    check(item["status"] == "inProgress" or data["status"] != "completed", 409, "缺少进行中的进度回执")
    check(data["progress"] >= item["progress"] and not (
        item["status"] == data["status"] and data["progress"] == item["progress"]),
        409, "任务进度不得倒退，进行中须递增")
    item.update(status=data["status"], progress=data["progress"], note=data["note"])


def apply(current, sid, key, kind, action, data, role, actor_id, at):
    if action == "register":
        item = _register(current, sid, key, kind, data)
    else:
        item = find(current, kind, key).copy()
        verify_version(data, item["version"])
        if "sequence" in data:
            check(data["sequence"] == item["sequence"] + 1, 409, "回执序号不连续，请核对上次回执")
            item["sequence"] = data["sequence"]
        if action == "bind":
            find(current, "nest", data["nestId"])
            check(item["nestId"] != data["nestId"], 409, "已关联此机巢")
            check(not any(t["kind"] == "task" and t["droneId"] == key and t["status"] not in _FINISHED
                          for t in current.values()), 409, "该无人机仍有关联任务未结束")
            item["nestId"] = data["nestId"]
        elif action == "telemetry":
            _telemetry(item, data)
        else:
            _task(item, data, action)
        item["version"] += 1
    item.update(action="receipt" if action == "arrival" else action,
                at=at, role=role, actorId=actor_id, messageId=data.get("messageId"))
    return item
