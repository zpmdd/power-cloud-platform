"""将当前启用的巡检方案转换为派单时的只读快照。"""
import re
from datetime import date

from domain import check, now, plans
from modules import standards


def valid_day(value):
    """单笔和 CSV 使用相同的日历校验。只接收 YYYY-MM-DD。"""
    try:
        return isinstance(value, str) and date.fromisoformat(value).isoformat() == value
    except ValueError:
        return False


def assignment(db, sid, role, body):
    # 读取配置与创建工单使用同一写事务，防止预览后方案已经变更。
    check(role == "operator", 403, "无派单权限")
    key = body.get("planId")
    check(any(p["id"] == key for p in plans(sid, db)), 400, "方案无效")
    plan = standards.handle(db, "GET", sid, ["plans", key], {}, role, {})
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
    items = []
    for standard in plan["standards"]:
        scope = {key: standard[key] for key in ("inspectionType", "deviceType", "inspectionAreas") if key in standard}
        for index, item in enumerate(standard["items"], 1):
            items.append(dict(item, id=f"{standard['id']}:{standard['version']}:{index}",
                              standardId=standard["id"], standardVersion=standard["version"],
                              standardName=standard["name"], **scope))
    check(items, 409, "巡检方案没有可用项目，请先配置标准")
    snapshot = dict(planVersion=version, plannedDate=day, workPlan=plan["workPlan"],
                    cycle=plan["cycle"], inspectionItems=items, answers=[])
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
