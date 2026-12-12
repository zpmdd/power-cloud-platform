"""将当前启用的巡检方案转换为派单时的只读快照。"""
from datetime import date

from domain import Problem, check, now, plans
from modules import standards


def assignment(db, sid, role, body):
    # 读取配置与创建工单使用同一写事务，防止预览后方案已经变更。
    check(role == "operator", 403, "无派单权限")
    key = body.get("planId")
    check(any(p["id"] == key for p in plans(sid, db)), 400, "方案无效")
    plan = standards.handle(db, "GET", sid, ["plans", key], {}, role, {})
    check(plan["enabled"], 409, "巡检方案已停用，请刷新后选择其他方案")
    check(body.keys() <= {"planId", "planVersion", "plannedDate"}, 400,
          "派单仅接受 planId、planVersion 和 plannedDate，请核对字段名")
    if "planVersion" not in body:
        check("plannedDate" not in body, 400, "指定计划日期时需传入方案版本")
        return {}  # 保留旧客户端的文字工单格式。
    version = body["planVersion"]
    check(type(version) is int and version > 0, 400, "方案版本无效")
    check(plan["version"] == version, 409, "方案已变更，请刷新并重新核对巡检项目")
    day = body.get("plannedDate", now()[:10])
    try:
        check(isinstance(day, str) and date.fromisoformat(day).isoformat() == day,
              400, "计划日期无效")
    except ValueError:
        raise Problem(400, "计划日期无效") from None
    items = []
    for standard in plan["standards"]:
        for index, item in enumerate(standard["items"], 1):
            items.append(dict(item, id=f"{standard['id']}:{standard['version']}:{index}",
                              standardId=standard["id"], standardVersion=standard["version"],
                              standardName=standard["name"]))
    check(items, 409, "巡检方案没有可用项目，请先配置标准")
    return dict(planVersion=version, plannedDate=day, workPlan=plan["workPlan"],
                cycle=plan["cycle"], inspectionItems=items, answers=[])
