"""按本站已完成任务、影像单和关联工单生成只读的虚构航巡报告。"""
from collections import Counter, defaultdict
import re

from domain import check, check_snapshot, devices, report_snapshot, station_allowed
from modules import aerial, defects
from modules.imagery import records, rules

from . import archive

NOTICE = "本机虚构演练。仅统计人工登记的影像和意见，不能推断实际覆盖、温度或设备安全状态。"
STATUSES = tuple(value[2] for value in rules.STEPS.values())
FINDINGS = ("clear", "abnormal", "unknown")
DEFECTS = (*defects.STATUSES, "none")
CHOICES = {"status": STATUSES, "finding": FINDINGS, "defectStatus": DEFECTS}
MONTH = re.compile(r"[1-9][0-9]{3}-(?:0[1-9]|1[0-2])")
DAMAGED = "关联工单与处理记录不一致，请核对原始记录"


def initialize(db):
    """报告仅在查询时生成，不创建或写入表。"""


def _filters(path, query, export):
    valid = {"caseId", "deviceId", "taskId", "startMonth", "endMonth", *CHOICES}
    if export:
        valid.add("snapshot")
        check("snapshot" in query, 400, "请先查询，再携带本次快照导出")
    check(query.keys() <= valid, 400, "航巡报告查询参数无效")
    filters = {}
    for key, values in query.items():
        check(isinstance(values, (list, tuple)) and len(values) == 1 and
              isinstance(values[0], str) and values[0].strip(), 400, "查询参数不能重复或留空")
        filters[key] = values[0]
    digest = filters.pop("snapshot", None)
    if export:
        check(re.fullmatch("[0-9a-f]{64}", digest), 400, "请提供单个有效的报表快照")
    if path:
        check(len(path) == 2 and path[0] == "tasks", 404, "航巡报告路径不存在")
        check("taskId" not in filters, 400, "请只指定一次任务")
        filters["taskId"] = path[1]
    for key in ("caseId", "taskId"):
        check(key not in filters or rules.valid_id(filters[key]), 400, "请核对影像单或任务编号")
    for key, choices in CHOICES.items():
        check(key not in filters or filters[key] in choices, 400, "请选择有效的状态或判读结果")
    for key in ("startMonth", "endMonth"):
        check(key not in filters or MONTH.fullmatch(filters[key]), 400, "月份请使用 YYYY-MM")
    check(filters.get("startMonth", "") <= filters.get("endMonth", "9999-12"), 400, "起始月不能晚于结束月")
    return filters


def _defect(db, sid, did):
    # 只投影关联单和处理记录。缺陷详情还会加载消缺附图，不属于航巡原图。
    row = db.execute("""
        SELECT id,categoryId,categoryName,status,version,reportedAt,result
        FROM defects_records WHERE stationId=? AND id=?""", (sid, did)).fetchone()
    check(row, 409, DAMAGED)
    item = dict(zip(("id", "categoryId", "categoryName", "status", "version", "reportedAt", "result"), row))
    history = []
    current, result = None, ""
    for version, action, status, role, at, note in db.execute("""
            SELECT version,action,status,role,at,note FROM defects_history
            WHERE stationId=? AND defectId=? ORDER BY version""", (sid, did)):
        check(version == len(history) + 1 and isinstance(note, str) and isinstance(at, str), 409, DAMAGED)
        if not history:
            check((action, status, role) == ("report", "reported", "reviewer"), 409, DAMAGED)
        else:
            check(action in defects.TRANSITIONS, 409, DAMAGED)
            owner, sources, target = defects.TRANSITIONS[action]
            check(role == owner and current in sources and status == (target or current), 409, DAMAGED)
        current = status
        if action == "submit":
            result = note
        history.append(dict(version=version, action=action, status=status, role=role, at=at, note=note))
    check(history and (len(history), current, result) == (item["version"], item["status"], item["result"]),
          409, DAMAGED)
    return dict(item, history=history)


def _task_ids(item):
    return {item["taskId"], item["recaptureTaskId"]} - {None}


def _select(db, sid, case, filters):
    steps = case["history"]
    month = steps[0]["at"][:7]
    if not filters.get("startMonth", "") <= month <= filters.get("endMonth", "9999-12"):
        return None
    if any(filters.get(k, case[field]) != case[field]
           for k, field in (("caseId", "id"), ("deviceId", "deviceId"), ("status", "status"))):
        return None
    item = {key: case[key] for key in ("stationId", "id", "taskId", "deviceId", "status", "version", "defectId")}
    item["recaptureTaskId"] = next((s["taskId"] for s in steps if s["action"] == "recapture"), None)
    if "taskId" in filters and filters["taskId"] not in _task_ids(item):
        return None
    finding = next((s["finding"] for s in reversed(steps) if s["action"] == "compare"), None)
    if "finding" in filters and filters["finding"] != (finding or "unknown"):
        return None
    linked = _defect(db, sid, case["defectId"]) if case["defectId"] else None
    if "defectStatus" in filters and filters["defectStatus"] != (linked["status"] if linked else "none"):
        return None
    history = [{k: v for k, v in s.items() if k not in ("requestId", "actorId")} for s in steps]
    return dict(item, history=history, capturedAt=steps[0]["at"], updatedAt=steps[-1]["at"],
                initialFinding=next((s["finding"] for s in steps if s["action"] == "interpret"), None),
                finding=finding, returnCount=sum(s["action"] == "return" for s in steps), defect=linked)


def _summary(items, task_ids, device_ids):
    tasks, covered = set(), set()
    status = Counter(dict.fromkeys(STATUSES, 0))
    initial = Counter(dict.fromkeys(FINDINGS, 0))
    findings = initial.copy()
    states = Counter(dict.fromkeys(DEFECTS, 0))
    categories = Counter()
    for item in items:
        tasks.update(_task_ids(item))
        covered.add(item["deviceId"])
        status[item["status"]] += 1
        initial[item["initialFinding"] or "unknown"] += 1
        findings[item["finding"] or "unknown"] += 1
        linked = item["defect"]
        states[linked["status"] if linked else "none"] += 1
        if linked:
            categories[linked["categoryId"], linked["categoryName"]] += 1
    return dict(total=len(items), coveredTasks=len(tasks & task_ids), completedTasks=len(task_ids),
                coveredDevices=len(covered), availableDevices=len(device_ids),
                paired=sum(i["recaptureTaskId"] is not None for i in items), approved=status["approved"],
                returns=sum(i["returnCount"] for i in items), defects=len(items) - states["none"],
                archived=states["archived"], byStatus=dict(status), byInitial=dict(initial),
                byFinding=dict(findings), byDefectStatus=dict(states),
                byCategory=[dict(categoryId=k, categoryName=n, count=c) for (k, n), c in sorted(categories.items())])


def _report(db, sid, role, filters):
    # 一次重放已完成任务，保留任务回执说明和版本，供两个批次共同查证。
    tasks = [dict(id=t["id"], code=t["code"], name=t["name"], version=t["version"], nestId=t["nestId"],
                  droneId=t["droneId"], note=t["note"], reviewNote=t["reviewNote"])
             for t in aerial.handle(db, "GET", sid, ["tasks"], {}, role, None) if t["status"] == "completed"]
    equipment = [dict(id=d["id"], name=d["name"], type=d["type"]) for d in devices(sid)]
    task_ids = {t["id"] for t in tasks}
    device_ids = {d["id"] for d in equipment}
    if "taskId" in filters:
        check(filters["taskId"] in task_ids, 404, "本站没有该已完成任务")
        task_ids = {filters["taskId"]}
    if "deviceId" in filters:
        check(filters["deviceId"] in device_ids, 404, "本站没有该设备")
        device_ids = {filters["deviceId"]}
    cases = records.read(db, sid, tasks=tasks)
    if "caseId" in filters:
        check(any(c["id"] == filters["caseId"] for c in cases), 404, "本站没有该影像单")
    items, months = [], defaultdict(list)
    task_counts, device_counts = Counter(), Counter()
    for case in cases:
        item = _select(db, sid, case, filters)
        if item:
            items.append(item)
            months[item["capturedAt"][:7]].append(item)
            task_counts.update(_task_ids(item))
            device_counts[item["deviceId"]] += 1
    for task in tasks:
        task["count"] = task_counts[task["id"]]
    for device in equipment:
        device["count"] = device_counts[device["id"]]
    periods = [dict(month=month, **_summary(rows, task_ids, device_ids)) for month, rows in sorted(months.items())]
    return dict(stationId=sid, simulation=True, notice=NOTICE, filters=filters, tasks=tasks, devices=equipment,
                items=items, summary=_summary(items, task_ids, device_ids), periods=periods)


def handle(db, method, sid, tail, query, role, body):
    # 包括原图在内的整个响应沿用同一个读快照，兼容调用方已有事务。
    db.execute("SAVEPOINT survey_report")
    try:
        check(station_allowed(db, role, sid), 403, "无该站权限")
        check(method == "GET", 405, "航巡报告仅支持查询")
        export = bool(tail and tail[-1] == "export")
        filters = _filters(tail[:-1] if export else tail, query, export)
        report = _report(db, sid, role, filters)
        code, report["exportBlocked"] = archive.limit(report["items"])
        report["snapshot"] = report_snapshot(report)
        if not export:
            return report
        check_snapshot(query["snapshot"], report["snapshot"])
        check(not code, code, report["exportBlocked"])
        return archive.build(db, report)
    finally:
        db.execute("RELEASE survey_report")
