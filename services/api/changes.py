"""从已保存的业务结果提取操作元数据。只处理明确列出的资源，不保存请求体。"""
from modules import activity


_TASK = {"assign": "巡检派单", "submit": "提交巡检结果", "return": "退回巡检结果", "archive": "巡检归档"}
_PRODUCTION = {"assign": "下达生产任务", "reschedule": "调整生产任务日期",
               "submit": "提交生产结果", "return": "退回生产结果", "archive": "生产任务归档"}
_APPROVAL = {"submit": "提请执行前预审", "return": "退回预审申请",
             "resubmit": "修改重送预审", "approve": "预审通过"}
_DEFECT = {"report": "登记缺陷", "start": "开始处理缺陷", "progress": "记录处理进展",
           "submit": "提交消缺结果", "return": "退回消缺结果", "archive": "消缺归档"}
_SAFETY = {"plan": "新建安全检查计划", "revise": "修订安全检查计划",
           "execute": "执行安全检查", "archive": "安全检查归档"}
_HAZARD = {"register": "登记隐患", "reassign": "调整整改安排", "submit": "提交整改结果",
           "return": "退回整改结果", "archive": "隐患销号"}
_EVENT = {"report": "登记不安全事件", "correct": "更正不安全事件",
          "analyze": "分析事件", "investigate": "调查事件",
          "plan": "制定事件处理计划", "submit": "提交事件处理结果", "evaluate": "评价事件处理结果",
          "return": "退回事件处理结果", "close": "关闭事件"}


def _event(resource, labels, result):
    return resource, labels[result["history"][-1]["action"]], result["id"], result["version"]


def _production(tail, result):
    if tail[0] == "requests":
        yield _event("request", _APPROVAL, result)
        if result["status"] == "approved":
            yield "production", "预审通过后下达", result["taskId"], 1
    elif tail[0] == "plans":
        label = "新增生产方案" if len(tail) == 1 else "修订生产方案"
        yield "production", label, result["id"], result["version"]
    elif tail[0] in ("dispatch", "review"):
        for task in result["tasks"]:
            yield _event("production", _PRODUCTION, task)
    elif tail[0] == "tasks":
        yield _event("production", _PRODUCTION, result)


def _safety(tail, result):
    if tail == ["hazards", "import"]:
        for hazard in result["hazards"]:
            yield "hazard", "导入隐患", hazard["id"], hazard["version"]
    elif tail[0] == "hazards":
        yield _event("hazard", _HAZARD, result)
    elif tail[0] == "inspections":
        yield _event("safety", _SAFETY, result)


def _equipment(tail, result):
    if tail == ["event-imports", "confirm"]:
        for row in result["rows"]:
            yield "event", "导入不安全事件", row["eventId"], row["version"]
    elif tail == ["imports", "confirm"]:
        for row in result["rows"]:
            yield "tool", "导入安全工器具", row["toolId"], row["version"]
    elif tail[0] == "events":
        yield _event("event", _EVENT, result)
    elif tail[0] == "tools":
        label = "新增安全工器具" if result["version"] == 1 else "修订安全工器具"
        yield "tool", label, result["id"], result["version"]


def _changes(sid, resource, tail, result):
    if resource == "tasks":
        if tail in (["review"], ["import"]):
            for task in result["tasks"]:
                yield _event("task", _TASK, task)
        else:
            yield _event("task", _TASK, result)
    elif resource == "production":
        yield from _production(tail, result)
    elif resource == "standards":
        if tail[:1] == ["plans"]:
            if tail[-1] == "references":
                label = "更新巡检方案标准引用"
            else:
                label = "新增巡检方案" if len(tail) == 1 else "修订巡检方案"
            yield "inspectionPlan", label, result["id"], result["version"]
        else:
            label = "修订巡检标准" if tail else "新增巡检标准"
            yield "standard", label, result["id"], result["version"]
    elif resource == "metering":
        version = result["version"]
        if tail[0] == "plans":
            yield "gridPlan", "新建上网计划" if version == 1 else "修订上网计划", result["period"], version
        elif tail[0] == "daily":
            yield "reading", "新增独立计量日报" if version == 1 else "修订独立计量日报", result["period"], version
    elif resource == "safety":
        yield from _safety(tail, result)
    elif resource == "equipment":
        yield from _equipment(tail, result)
    elif resource == "generation":
        if tail[0] == "plans":
            version = result["planVersion"]
            yield "plan", "新建发电计划" if version == 1 else "修订发电计划", result["month"], version
        elif tail[0] == "days":
            yield "energy", "补录发电日报", tail[1], 1
    elif resource == "energy":
        day = next(row for row in result["days"] if row["date"] == tail[0])
        yield "energy", "修订发电日报", day["date"], day["version"]
    elif resource == "assets" and tail[:1] == ["register"]:
        if tail[1:] == ["import"]:
            for row in result["rows"]:
                yield "asset", "导入设备台账资料", row["id"], row["version"]
        else:
            yield "asset", "修订设备台账资料", result["id"], result["version"]
    elif resource == "sites":
        yield "site", "修订站点档案", sid, result["version"]
    elif resource == "organization":
        labels = {"users": "修订人员档案", "roles": "修订角色档案", "draft": "保存授权草案"}
        if tail[0] in labels:
            subject = sid if tail[0] == "draft" else tail[1]
            yield "organization", labels[tail[0]], subject, result["version"]
    elif resource == "defects":
        if tail[:1] == ["categories"]:
            label = "新增缺陷类别" if len(tail) == 1 else "修订缺陷类别"
            yield "defect", label, result["id"], result["version"]
        else:
            yield _event("defect", _DEFECT, result)


def record_changes(db, segments, role, actor_id, result):
    sid, resource, *tail = segments[3:]
    for event in _changes(sid, resource, tail, result):
        activity.append(db, sid, role, actor_id, *event)
