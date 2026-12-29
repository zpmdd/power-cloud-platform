"""从已保存的业务结果提取操作元数据。只处理明确列出的资源，不保存请求体。"""
import json

from modules import activity


REGISTER_ATTACHMENT_ACTION = "追加设备台账资料"
PROJECT_DISPATCH_ACTION = "按项目部批量下达"
SURVEY_DEFECT_ACTION = "航巡复核建单"
_IMAGERY = {"capture": "登记航巡首批影像", "interpret": "标注航巡初判", "recapture": "登记航巡复检影像",
            "compare": "提交航巡比对", "return": "退回航巡比对", "approve": "通过航巡复核"}
_TASK = {"assign": "巡检派单", "reschedule": "调整巡检任务日期", "withdraw": "撤回误派巡检任务",
         "submit": "提交巡检结果", "return": "退回巡检结果", "archive": "巡检归档"}
_PRODUCTION = {"assign": "下达生产任务", "reschedule": "调整生产任务日期", "withdraw": "撤回误派生产任务",
               "submit": "提交生产结果", "return": "退回生产结果", "archive": "生产任务归档"}
_APPROVAL = {"submit": "提请执行前预审", "return": "退回预审申请",
             "resubmit": "修改重送预审", "approve": "预审通过"}
DEFECT_ACTIONS = {"report": "登记缺陷", "correct": "订正缺陷原单", "withdraw": "撤回缺陷误报",
                  "start": "开始处理缺陷", "progress": "记录处理进展",
                  "submit": "提交消缺结果", "return": "退回消缺结果", "archive": "消缺归档"}
_SAFETY = {"plan": "新建安全检查计划", "revise": "修订安全检查计划", "cancel": "撤销误排检查计划",
           "execute": "执行安全检查", "archive": "安全检查归档"}
_HAZARD = {"register": "登记隐患", "reassign": "调整整改安排", "submit": "提交整改结果",
           "return": "退回整改结果", "archive": "隐患销号"}
_EVENT = {"report": "登记不安全事件", "correct": "更正不安全事件",
          "analyze": "分析事件", "investigate": "调查事件",
          "plan": "制定事件处理计划", "submit": "提交事件处理结果", "evaluate": "评价事件处理结果",
          "return": "退回事件处理结果", "close": "关闭事件"}
_DRILL = {"fill": "演练填票送审", "return": "演练审核退回", "resubmit": "演练更正重送",
          "approve": "演练审核通过", "issue": "模拟签发", "permit": "模拟许可",
          "execute": "模拟执行", "finish": "演练终结", "archive": "演练归档"}
_AERIAL = {("nest", "register"): "登记虚构机巢", ("drone", "register"): "登记虚构无人机",
           ("drone", "bind"): "调整虚构机巢关联", ("nest", "telemetry"): "录入机巢模拟回执",
           ("drone", "telemetry"): "录入无人机模拟回执", ("task", "register"): "登记航巡演练任务",
           ("task", "receipt"): "录入航巡进度回执", ("task", "review"): "记录航巡复核说明",
           ("template", "register"): "登记航巡设备次序", ("template", "revise"): "调整航巡设备次序",
           ("plan", "register"): "登记航巡计划", ("plan", "revise"): "修订航巡计划"}


def _aerial(item):
    if item["kind"] == "task" and item.get("planId"):
        if item["action"] == "register":
            return "按计划登记航巡任务"
        if item["action"] == "receipt" and item["status"] == "inProgress" and item["arrivedDeviceId"]:
            return "登记航巡设备到点"
    return _AERIAL[item["kind"], item["action"]]


def _event(resource, labels, result):
    return resource, labels[result["history"][-1]["action"]], result["id"], result["version"]


def inspection_actions_match(db, task):
    """仅核本站原号的派单、调期摘要，不读取操作者资料。"""
    rows = db.execute("""SELECT version,action FROM activity_records
                         WHERE stationId=? AND resource='task' AND subjectId=? ORDER BY id""",
                      (task["stationId"], task["id"]))
    return [(version, action) for version, action in rows] == [
        (index, _TASK[step["action"]]) for index, step in enumerate(task["history"], 1)]


def _production(tail, result):
    if tail == ["requests", "with-plan"]:
        plan = result["plan"]
        yield "production", "新增生产方案", plan["id"], plan["version"]
        yield _event("request", _APPROVAL, result["request"])
    elif tail[0] == "requests":
        requests = result["requests"] if tail == ["requests", "review"] else [result]
        for request in requests:
            yield _event("request", _APPROVAL, request)
            if request["status"] == "approved":
                yield "production", "预审通过后下达", request["taskId"], 1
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
    elif len(tail) == 3 and tail[0] == "tools" and tail[2] == "loans":
        action = result["history"][-1]["movement"]["action"]
        label = {"borrow": "领用安全工器具", "return": "归还安全工器具"}[action]
        yield "tool", label, result["id"], result["version"]
    elif tail[0] == "tools":
        label = "新增安全工器具" if result["version"] == 1 else "修订安全工器具"
        yield "tool", label, result["id"], result["version"]


def _terminal(tail, result):
    if not tail:
        action = "新增终端"
    elif len(tail) == 1:
        action = "修订终端档案"
    elif tail[1] == "status":
        # 停用同时结束有效绑定，仍只产生一次终端版本变化。
        action = "启用终端" if result["status"] == "enabled" else "停用终端"
    elif tail[1] == "binding":
        action = "解除终端绑定" if result["boundPerson"] is None else "调整终端绑定"
    else:
        return
    yield "terminal", action, result["id"], result["version"]


def _asset(tail, result):
    if tail[:1] == ["model-classes"]:
        action = "新增设备模型分组" if len(tail) == 1 else "重命名设备模型分组"
        yield "asset", action, result["id"], result["version"]
    elif tail == ["plant-branch-names"]:
        yield "asset", "修改厂站分支显示名", result["id"], result["version"]
    elif len(tail) == 2 and tail[0] == "model-settings":
        yield "asset", "设置设备型号登记状态", result["model"], result["version"]
    elif len(tail) == 3 and tail[0] == "register" and tail[2] == "model":
        yield "asset", "确认台账登记型号", result["id"], result["version"]
    elif len(tail) == 3 and tail[0] == "register" and tail[2] == "attachments":
        yield "asset", REGISTER_ATTACHMENT_ACTION, result["deviceId"], result["version"]
    elif tail in (["register", "import"], ["register", "import.xlsx"]):
        for row in result["rows"]:
            yield "asset", "导入设备台账资料", row["id"], row["version"]
    elif tail[:2] == ["register", "manual"]:
        action = "登记手工台账" if len(tail) == 2 else "修订手工台账"
        if tail[3:] == ["retire"]:
            action = "手工台账退役留档"
        yield "asset", action, result["id"], result["version"]
    elif tail[:1] == ["register"]:
        yield "asset", "修订设备台账资料", result["id"], result["version"]
    elif len(tail) == 2 and tail[1] == "binding":
        yield "asset", "调整设备模型分类", result["id"], result["binding"]["version"]
    elif len(tail) == 2 and tail[1] == "position":
        yield "asset", "保存设备位置与锁定状态", result["id"], result["version"]


def _checklist(tail, result):
    if len(tail) == 3 and tail[0] == "reports" and tail[2] == "draft-history":
        event = result["history"][-1]
        action = {"withdraw": "撤回月检草稿", "refill": "重填月检草稿"}[event["action"]]
        yield "monthlyCheck", action, result["current"]["id"], event["version"]
    elif len(tail) == 3 and tail[0] == "reports" and tail[2] == "review":
        actions = {"return": "退回月检补充", "supplement": "补充月检说明", "confirm": "月检复核通过"}
        yield "monthlyCheck", actions[result["history"][-1]["action"]], result["reportId"], result["version"]
    elif tail[0] == "reports":
        action = "提交月检报告" if result["status"] == "submitted" else "保存月检草稿"
        yield "monthlyCheck", action, result["id"], result["version"]
    elif tail[0] == "categories":
        action = "新增检查类别" if len(tail) == 1 else "修订检查类别"
        yield "checkCategory", action, result["id"], result["version"]
    elif tail[0] == "items":
        action = "新增检查项" if len(tail) == 1 else "修订检查项"
        yield "checkItem", action, result["id"], result["version"]


def _exchange(collection, result):
    if collection == "messages":
        kind = result.get("kind") or "energy"
        label = {"station": "模拟站点消息", "device": "模拟设备消息", "defect": "模拟缺陷消息",
                 "inspection": "模拟巡检消息", "energy": "模拟读数"}[kind]
        if result["status"] == "rejected":
            return "拒收" + label
        return ("纠正" if result["correctsId"] else "接收") + label
    if collection == "subscriptions":
        return "订阅本地收件箱"
    attempt = "重试本地投递" if result["version"] > 1 else "本地投递"
    return attempt + ("成功" if result["status"] == "delivered" else "失败")


def drill_operations(db):
    """恢复核对专用。按已校验的业务历史还原每次落库应该留下的操作。"""
    for sid, key, version, role, actor, action, defect in db.execute("""
            SELECT s.stationId,s.caseId,s.version,s.role,s.actorId,s.action,c.defectId
            FROM imagery_steps s JOIN imagery_cases c ON s.stationId=c.stationId AND s.caseId=c.id"""):
        yield "imagery", sid, key, version, role, actor, _IMAGERY[action]
        if action == "approve" and defect:
            yield "defect", sid, defect, 1, role, actor, SURVEY_DEFECT_ACTION
    for sid, key, version, role, actor, action in db.execute(
            "SELECT stationId,drillId,version,role,actorId,action FROM permit_drill_steps"):
        yield "permitDrills", sid, key, version, role, actor, _DRILL[action]
    for sid, key, version, raw in db.execute("SELECT stationId,id,version,snapshot FROM aerial_history"):
        item = json.loads(raw)
        yield "aerial", sid, key, version, item["role"], item["actorId"], _aerial(item)
    for collection, query in (
            ("messages", """SELECT m.stationId,m.id,m.version,m.role,m.actorId,m.status,m.correctsId,e.kind
                            FROM exchange_messages m LEFT JOIN exchange_events e
                            ON e.stationId=m.stationId AND e.messageId=m.id"""),
            ("subscriptions", "SELECT stationId,id,version,role,actorId FROM exchange_subscriptions"),
            ("publications", "SELECT stationId,publicationId,version,role,actorId,status FROM exchange_attempts")):
        for row in db.execute(query):
            yield "exchange", *tuple(row)[:5], _exchange(collection, dict(row))


def _changes(sid, resource, tail, result):
    if resource == "permit-drills":
        yield _event("permitDrills", _DRILL, result)
    elif resource == "imagery":
        yield _event("imagery", _IMAGERY, result)
        if result["history"][-1]["action"] == "approve" and result["defectId"]:
            yield "defect", SURVEY_DEFECT_ACTION, result["defectId"], 1
    elif resource == "aerial":
        yield "aerial", _aerial(result), result["id"], result["version"]
    elif resource == "exchange":
        yield "exchange", _exchange(tail[0], result), result["id"], result["version"]
    elif resource == "tasks":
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
            elif tail[-1] == "remove":
                label = "移出巡检方案"
            else:
                label = "新增巡检方案" if len(tail) == 1 else "修订巡检方案"
            yield "inspectionPlan", label, result["id"], result["version"]
        else:
            label = "修订巡检标准" if tail else "新增巡检标准"
            yield "standard", label, result["id"], result["version"]
    elif resource in ("generation", "metering") and tail[:1] == ["plans"] and tail[2:] in (["withdraw"], ["reentry"]):
        kind, name = ("plan", "发电计划") if resource == "generation" else ("gridPlan", "上网计划")
        action = "撤回" if tail[2] == "withdraw" else "重新填报"
        yield kind, action + name, result["period"], result["version"]
    elif resource == "metering":
        version = result["version"]
        if tail[0] == "plans":
            yield "gridPlan", "新建上网计划" if version == 1 else "修订上网计划", result["period"], version
        elif tail[0] == "daily":
            if result.get("action") == "withdraw":
                label = "撤回独立计量日报"
            elif result.get("action") == "reentry":
                label = "重新填报独立计量日报"
            else:
                label = "新增独立计量日报" if version == 1 else "修订独立计量日报"
            yield "reading", label, result["period"], version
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
    elif resource == "assets":
        yield from _asset(tail, result)
    elif resource == "terminals":
        yield from _terminal(tail, result)
    elif resource == "assessments":
        if len(tail) == 2 and tail[1] == "withdraw":
            yield "assessment", "撤回考核误录", result["recordId"], result["withdrawal"]["version"]
            return
        if tail[:1] == ["groups"] and tail[2:] == ["progress"]:
            action = "登记整组考核进度" if result["version"] == 1 else "修改整组考核进度"
        else:
            action = "确认考核奖惩" if tail else "登记考核奖惩"
        yield "assessment", action, result["id"], result["version"]
    elif resource == "knowledge" and tail == ["shares"]:
        action = "共享缺陷案例" if result["shared"] else "取消案例共享"
        for item in result["items"]:
            yield "share", action, item["id"], item["version"]
    elif resource == "checklists":
        yield from _checklist(tail, result)
    elif resource == "training":
        if tail[0] == "records":
            if len(tail) == 3 and tail[2] == "photos":
                action = "追加培训图片"
            elif len(tail) == 3 and tail[2] == "terminate":
                action = "终止培训后续填报"
            else:
                action = "新增培训记录" if len(tail) == 1 else "修订培训记录"
            yield "training", action, result["id"], result["version"]
        elif tail[0] == "certificates":
            action = "新增证件" if len(tail) == 1 else "修订证件"
            if tail[-1] == "void":
                action = "作废证件"
            yield "certificate", action, result["id"], result["version"]
    elif resource == "sites":
        if tail[:1] == ["trials"]:
            label = "新建测试站" if result["version"] == 1 else "修订测试站"
            yield "site", label, result["stationId"], result["version"]
        else:
            yield "site", "修订站点档案", sid, result["version"]
    elif resource == "organization":
        labels = {"users": "修订人员档案", "roles": "修订角色档案", "draft": "保存授权草案",
                  "departments": "修订部门"}
        if tail == ["menu-layout"]:
            yield "organization", "保存菜单方案", sid + "-menu", result["version"]
        elif tail[:1] == ["station-drafts"]:
            yield "organization", "保存部门电站草案", result["departmentId"], result["version"]
        elif tail[:1] == ["catalog-archive"]:
            event = result["archiveEvent"]
            name = {"departments": "部门", "roles": "目录角色"}[event["group"]]
            action = {"archive": "留档", "restore": "还原"}[event["action"]]
            yield "organization", name + action, event["id"], event["version"]
        elif tail == ["users"]:
            yield "organization", "新增人员档案", result["createdUserId"], result["version"]
        elif tail == ["roles"]:
            yield "organization", "新增目录角色", result["createdRoleId"], result["version"]
        elif tail == ["departments"]:
            yield "organization", "新增部门", result["createdDepartmentId"], result["version"]
        elif tail[0] in labels:
            subject = sid if tail[0] == "draft" else tail[1]
            yield "organization", labels[tail[0]], subject, result["version"]
    elif resource == "defects":
        if tail[:1] == ["categories"]:
            label = "新增缺陷类别" if len(tail) == 1 else "修订缺陷类别"
            if result.get("action") == "remove":
                label = "移出缺陷类别"
            yield "defect", label, result["id"], result["version"]
        else:
            yield _event("defect", DEFECT_ACTIONS, result)


def record_changes(db, segments, role, actor_id, result):
    if segments == ["", "api", "production", "dispatch"]:
        for task in result["tasks"]:
            activity.append(db, task["stationId"], role, actor_id, "production",
                            PROJECT_DISPATCH_ACTION, task["id"], task["version"])
        return
    sid, resource, *tail = segments[3:]
    for event in _changes(sid, resource, tail, result):
        activity.append(db, sid, role, actor_id, *event)
