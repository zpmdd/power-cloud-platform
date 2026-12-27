"""电力云平台 · 本机虚构样例。"""
import calendar
import json
import re
from datetime import date, datetime, timedelta, timezone
from hashlib import sha256
from uuid import uuid4

STATIONS = [
    dict(id="S1", name="晴川光伏一站（虚构）", capacityMW=48,
         region=dict(province=dict(id="P1", name="虚构甲省"), city=dict(id="P1-C1", name="虚构一市"))),
    dict(id="S2", name="云岭光伏二站（虚构）", capacityMW=36,
         region=dict(province=dict(id="P1", name="虚构甲省"), city=dict(id="P1-C2", name="虚构二市"))),
]
SCOPES = {"operator": {"S1"}, "reviewer": {"S1"}, "manager": {"S1", "S2"}}
TRANSITIONS = {
    "submit": ("operator", {"assigned", "returned"}, "submitted"),
    "return": ("reviewer", {"submitted"}, "returned"),
    "archive": ("reviewer", {"submitted"}, "archived"),
}


class Problem(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


def check(ok, status=400, message="参数无效"):
    if not ok:
        raise Problem(status, message)


def now():
    return datetime.now(timezone(timedelta(hours=8))).isoformat(timespec="seconds")


def trial_sites(db):
    """只查询当前演示库。独立模块测试和旧版库可能尚未初始化站点模块。"""
    if db is None or "trial_stations" not in db.tables():
        return []
    return [dict(id=sid, name=name, capacityMW=mw, trial=True, region=STATIONS[0]["region"])
            for sid, name, mw in db.execute("""
                SELECT t.station,t.name,t.capacity_mw FROM trial_stations t
                JOIN sites_versions v ON v.station=t.station
                WHERE v.version=(SELECT MAX(version) FROM sites_versions WHERE station=t.station)
                AND v.status='active' ORDER BY t.pc_order""") if re.fullmatch(r"T[0-9a-f]{12}", sid)]


def station_allowed(db, role, sid):
    # 新增的虚构站限定 T + 12 位随机编号。绝不能用新增站扩大对预置站的范围。
    scope = SCOPES.get(role, ())
    if sid in scope:
        return True
    return ("S1" in scope and isinstance(sid, str) and re.fullmatch(r"T[0-9a-f]{12}", sid) is not None
            and any(site["id"] == sid for site in trial_sites(db)))


def station_by_id(db, sid):
    site = next((item for item in STATIONS if item["id"] == sid), None)
    if site is None:
        site = next((item for item in trial_sites(db) if item["id"] == sid), None)
    check(site, 404, "电站不存在或已停用")
    return site


def _snapshot_digest(value):
    data = json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False)
    return sha256(data.encode("utf-8")).hexdigest()


def report_snapshot(value):
    return _snapshot_digest(value)


def check_snapshot(values, actual):
    if values is None:
        return
    check(len(values) == 1 and re.fullmatch(r"[a-f0-9]{64}", values[0]),
          400, "请提供单个有效的报表快照")
    check(values[0] == actual, 409, "报表数据或筛选条件已变更，请刷新后重新导出")


def initialize(db):
    db.executescript("""
        CREATE TABLE IF NOT EXISTS plans(
            station TEXT, month TEXT, kwh INTEGER, PRIMARY KEY(station, month));
        CREATE TABLE IF NOT EXISTS daily(
            station TEXT, day TEXT, kwh INTEGER, version INTEGER,
            PRIMARY KEY(station, day));
        CREATE TABLE IF NOT EXISTS revisions(
            station TEXT, day TEXT, beforeKwh INTEGER, kwh INTEGER,
            version INTEGER, reason TEXT, role TEXT, at TEXT,
            PRIMARY KEY(station, day, version));
        CREATE TABLE IF NOT EXISTS tasks(
            station TEXT, id TEXT PRIMARY KEY, data TEXT);
        CREATE TABLE IF NOT EXISTS task_item_snapshots(
            station TEXT NOT NULL, task TEXT NOT NULL, digest TEXT NOT NULL,
            PRIMARY KEY(station, task));
        CREATE TABLE IF NOT EXISTS inspection_plan_names(
            station TEXT NOT NULL, id TEXT PRIMARY KEY, name TEXT NOT NULL, normalized TEXT NOT NULL,
            UNIQUE(station, normalized));
    """)
    for site in STATIONS:
        sid, mw = site["id"], site["capacityMW"]
        for m in (10, 11, 12):
            month = f"2026-{m}"
            count = calendar.monthrange(2026, m)[1]
            db.execute("INSERT INTO plans VALUES(?,?,?) ON CONFLICT DO NOTHING",
                       (sid, month, mw * 3900 * count))
            for d in range(1, count + 1):
                value = mw * (2450 + (d * 997 + m * 151) % 2800)
                db.execute("INSERT INTO daily VALUES(?,?,?,1) ON CONFLICT DO NOTHING",
                           (sid, f"{month}-{d:02}", value))


def devices(sid):
    types = ["逆变器"] * 4 + ["箱变", "主变", "气象站", "SVG"]
    for i, kind in enumerate(types, 1):
        yield dict(id=f"{sid}-D{i}", stationId=sid, type=kind,
                   name=f"{kind} {i:02}", model=f"DEMO-{i:02}",
                   status="warning" if i == (3 if sid == "S1" else 5) else "normal",
                   attachmentId=f"{sid}-F{i}")


def monthly(db, sid, month):
    check(re.fullmatch(r"[1-9][0-9]{3}-(0[1-9]|1[0-2])", month))
    plan = db.execute("SELECT kwh FROM plans WHERE station=? AND month=?",
                      (sid, month)).fetchone()
    days = [dict(r) for r in db.execute(
        "SELECT day AS date,kwh,version FROM daily WHERE station=? AND day BETWEEN ? AND ? ORDER BY day",
        (sid, month + "-01", month + "-31"))]
    return dict(stationId=sid, month=month, hasPlan=plan is not None, planKwh=plan[0] if plan else 0,
                actualKwh=sum(d["kwh"] for d in days), days=days)


def note(body, field="note", required=True):
    value = body.get(field, "")
    check(isinstance(value, str) and len(value) <= 1000)
    check(not required or value.strip(), 400, "请填写说明")
    return value.strip()


def verify_version(body, current):
    check(type(body.get("version")) is int)
    check(body["version"] == current, 409, "记录已变更，请刷新")


def revise(db, sid, day, role, body):
    check(role == "operator", 403, "无修订权限")
    value = body.get("kwh")
    check(type(value) is int and 0 <= value <= 10**9)
    reason = note(body, "reason")
    row = db.execute("SELECT kwh,version FROM daily WHERE station=? AND day=?",
                     (sid, day)).fetchone()
    check(row, 404, "日报不存在")
    verify_version(body, row["version"])
    db.execute("INSERT INTO revisions VALUES(?,?,?,?,?,?,?,?)",
               (sid, day, row["kwh"], value, row["version"] + 1, reason, role, now()))
    db.execute("UPDATE daily SET kwh=?,version=version+1 WHERE station=? AND day=?",
               (value, sid, day))
    return monthly(db, sid, day[:7])


def plans(sid, db=None):
    """不传连接时仅取内置方案，用于初始化。查询与派发读取同一事务中的完整目录。"""
    result = [dict(id=sid + "-P1", name="逆变器日常巡检"),
              dict(id=sid + "-P2", name="箱变外观巡检")]
    if db is not None:
        result.extend(dict(id=row[0], name=row[1]) for row in db.execute(
            "SELECT id, name FROM inspection_plan_names WHERE station=? ORDER BY pc_order", (sid,)))
    return result


def register_plan(db, sid, name):
    """名称与首版配置一起提交。主键由服务分配，不取自表单或导入文件。"""
    check(any(station["id"] == sid for station in STATIONS) or station_allowed(db, "operator", sid),
          400, "电站无效")
    check(isinstance(name, str) and 0 < len(name.strip()) <= 80 and name.isprintable(),
          400, "方案名称须为 1 至 80 个可见字符")
    name = name.strip()
    normalized = name.casefold()
    check(all(plan["name"].casefold() != normalized for plan in plans(sid)), 409, "本站已存在同名巡检方案")
    key = f"{sid}-P-{uuid4().hex}"
    inserted = db.execute(
        "INSERT INTO inspection_plan_names(station,id,name,normalized) VALUES(?,?,?,?) "
        "ON CONFLICT(station,normalized) DO NOTHING", (sid, key, name, normalized))
    check(inserted.rowcount == 1, 409, "本站已存在同名巡检方案")
    return dict(id=key, name=name)


def _answers(items, submitted):
    check(isinstance(submitted, list) and len(submitted) == len(items), 400, "请逐项填写巡检结果")
    by_id = {}
    for answer in submitted:
        check(isinstance(answer, dict) and answer.keys() == {"itemId", "value"}, 400, "填报格式无效")
        key = answer["itemId"]
        check(isinstance(key, str) and key not in by_id, 400, "项目编号无效或重复")
        by_id[key] = answer["value"]
    results = []
    for item in items:
        value = by_id.get(item["id"])
        kind, label = item["inputType"], item["name"]
        if kind == "multiChoice":
            check(isinstance(value, list) and value
                  and all(isinstance(v, str) and v in item["options"] for v in value)
                  and len(set(value)) == len(value), 400, label + "的多选结果无效")
        else:
            check(isinstance(value, str) and 0 < len(value.strip()) <= 300, 400, label + "请填写 1 至 300 字")
            value = value.strip()
            if kind == "number":
                check(re.fullmatch(r"-?[0-9]{1,12}(?:[.][0-9]{1,6})?", value),
                      400, label + "请填写有效数字")
            elif kind == "choice":
                check(value in item["options"], 400, label + "请选择有效选项")
        results.append(dict(itemId=item["id"], value=value))
    return results


def _valid_task_period(period):
    if not isinstance(period, dict) or period.keys() != {"plannedDate", "plannedEndDate"}:
        return False
    try:
        return (all(isinstance(day, str) and date.fromisoformat(day).isoformat() == day
                    for day in period.values()) and period["plannedDate"] <= period["plannedEndDate"])
    except ValueError:
        return False


def _valid_reschedule(event, previous, work_year):
    if (event.keys() != {"action", "role", "at", "note", "before", "after"}
            or event["role"] != "operator" or not event["note"].strip() or len(event["note"]) > 1000):
        return False
    before, after = event["before"], event["after"]
    if not _valid_task_period(before) or not _valid_task_period(after):
        return False
    # 年度按开始日核对，跨年结束日照原计划保留。
    year = work_year or before["plannedDate"][:4]
    return (after["plannedDate"][:4] == year and before != after
            and (previous is None or before == previous))


def has_task_withdrawal(task):
    """只识别留痕，不能据此宣称原件已核实。"""
    history = task.get("history")
    return isinstance(history, list) and any(
        isinstance(event, dict) and event.get("action") == "withdraw" for event in history)


def unstarted_assignment(task):
    """流转已按版本核对后，核实首派信息、顺序及未办理原值。"""
    first = task["history"][0]
    if (first.keys() != {"action", "role", "at", "note"} or first["note"] != task.get("title")
            or not first["note"].strip() or task.get("status") != "assigned"
            or not all(isinstance(task.get(k), str) and task[k].strip()
                       for k in ("stationId", "id", "planId", "workPlan", "cycle"))
            or "workYear" in task and (not isinstance(task["workYear"], str)
                                       or not re.fullmatch(r"[1-9][0-9]{3}", task["workYear"]))
            or "occurrence" in task and (type(task["occurrence"]) is not int
                                         or not 1 <= task["occurrence"] <= 9_007_199_254_740_991)
            or task.get("result") != "" or task.get("answers") != [] or task.get("photos", []) != []
            or "inspectionRecord" in task or not task.get("inspectionItems") or not valid_task_items(task)
            or type(task.get("planVersion")) is not int or task["planVersion"] < 1):
        return False
    try:
        times = [datetime.fromisoformat(row["at"].removesuffix("Z")) for row in task["history"]]
        return all(a <= b for a, b in zip(times, times[1:]))
    except TypeError:
        return False


def task_history_view(task, version=None):
    """按指定版本核对巡检状态和计划日期。旧版引用只重放截至当版的动作。"""
    history = task.get("history")
    if not isinstance(history, list) or not history:
        return None
    if version is None:
        version = len(history)
    if type(version) is not int or not 1 <= version <= len(history):
        return None
    current = version == len(history)
    if current and (type(task.get("version")) is not int or task["version"] != version):
        return None
    state = None
    schedule = None
    for index, event in enumerate(history if current else history[:version], 1):
        if not isinstance(event, dict) or not isinstance(event.get("note"), str):
            return None
        at = event.get("at")
        if not isinstance(at, str) or len(at) < 16:
            return None
        try:
            datetime.fromisoformat(at.removesuffix("Z"))
        except ValueError:
            return None
        action = event.get("action")
        if state is None:
            if action != "assign" or event.get("role") != "operator":
                return None
            state = "assigned"
        elif action == "reschedule":
            # 调期只改变计划，不进入办理动作表，也不产生执行进度。
            if state != "assigned" or not _valid_reschedule(event, schedule, task.get("workYear")):
                return None
            schedule = event["after"]
        elif action == "withdraw":
            # 末次撤派保留原办理阶段，不能截成中途事件或继续流转。
            if (index != len(history) or state != "assigned" or not unstarted_assignment(task)
                    or event.keys() != {"action", "role", "at", "note", "before"}
                    or event["role"] != "operator" or not event["note"].strip() or len(event["note"]) > 1000
                    or not _valid_task_period(event["before"]) or schedule is not None and event["before"] != schedule):
                return None
            schedule = event["before"]
        else:
            if not isinstance(action, str) or action not in TRANSITIONS:
                return None
            role, allowed, target = TRANSITIONS[action]
            if event.get("role") != role or state not in allowed:
                return None
            state = target
    if current and state != task.get("status"):
        return None
    start = task.get("plannedDate")
    end = task.get("plannedEndDate", start)
    # 首派事件没有日期。第一次调期或直接撤派时的 before 保留首版计划。
    if (version == 1 and not current and isinstance(history[1], dict)
            and history[1].get("action") in ("reschedule", "withdraw")):
        schedule = history[1].get("before")
        if not _valid_task_period(schedule):
            return None
    if schedule is not None:
        if current and (start != schedule["plannedDate"] or end != schedule["plannedEndDate"]):
            return None
        start, end = schedule["plannedDate"], schedule["plannedEndDate"]
    view = dict(version=version, status=state)
    if history[version - 1]["action"] == "withdraw":
        view["withdrawn"] = True
    if start is not None:
        view["plannedDate"] = start
        if end != start:
            view["plannedEndDate"] = end
    return view


def valid_task_history(task):
    """从派单顺序核对实际状态。旧版没有方案快照和照片也可继续流转。"""
    return task_history_view(task) is not None


def _inspection_snapshot(task):
    return _snapshot_digest([task["stationId"], task["planId"], task["planVersion"], task["inspectionItems"]])


def imported_forms(db, sid, tid=None, *, receipts=None):
    """按站点和完整工单号合并独立留存的摘要与首次批派回执。列表与批审共用整站查询。"""
    sql, args = "SELECT task,digest FROM task_item_snapshots WHERE station=?", (sid,)
    if tid is not None:
        sql += " AND task=?"
        args = (sid, tid)
    forms = dict(db.execute(sql, args))
    if "task_imports" not in db.tables():
        return forms
    sql, args = "SELECT result FROM task_imports WHERE station=?", (sid,)
    if tid is not None:
        sql += " AND instr(result, ?) > 0"
        args = (sid, tid)
    for (raw,) in db.execute(sql, args):
        try:
            receipt = json.loads(raw)
        except (TypeError, ValueError):
            continue
        if not isinstance(receipt, dict) or not isinstance(receipt.get("tasks"), list):
            continue
        for original in receipt["tasks"]:
            if not isinstance(original, dict) or original.get("stationId") != sid:
                continue
            key = original.get("id")
            if not isinstance(key, str) or not key or (tid is not None and key != tid):
                continue
            if receipts is not None:
                receipts.setdefault(key, []).append(original)
            try:
                digest = _inspection_snapshot(original)
            except (KeyError, TypeError, ValueError):
                digest = ""
            # 能定位到工单的原件出现残缺或彼此冲突时，不能用任意一份代替其他原件。
            forms[key] = digest if forms.get(key, digest) == digest else ""
    return forms


def _consistent_answers(task, items):
    # 历次逐项提交按派发时的项目编号核对，重提可以变更答案，但当前值必须等于最后一次提交。
    history = task.get("history")
    current = task.get("answers", [])
    try:
        normalized = _answers(items, current) if current != [] else []
        if not history or not isinstance(history, list):
            return True  # 流转缺失已单独标记，不推断缺失事件的内容。
        latest = []
        for event in history:
            if isinstance(event, dict) and event.get("action") == "submit":
                latest = _answers(items, event.get("answers"))
        return normalized == latest
    except Problem:
        return False


def valid_task_items(task, original=None):
    """旧文字单没有冻结版本。按版本派发的任务不能在丢失检查项后变成文字单。"""
    items = task.get("inspectionItems")
    if not items:
        history = task.get("history")
        if isinstance(history, list) and any(isinstance(e, dict) and "answers" in e for e in history):
            return False
        return (original is None and "planVersion" not in task and "inspectionSnapshot" not in task
                and (items is None or items == []) and task.get("answers", []) == [])
    if not isinstance(items, list):
        return False
    ids = set()
    for item in items:
        if not isinstance(item, dict) or not all(isinstance(item.get(k), str) and item[k].strip()
                                                 for k in ("id", "name", "inputType")):
            return False
        kind = item["inputType"]
        if item["id"] in ids or kind not in ("text", "number", "choice", "multiChoice"):
            return False
        if kind in ("choice", "multiChoice"):
            options = item.get("options")
            if not isinstance(options, list) or not options or not all(isinstance(o, str) for o in options):
                return False
        ids.add(item["id"])
    if original is not None or "inspectionSnapshot" in task:
        try:
            actual = _inspection_snapshot(task)
            if original is not None and original != actual:
                return False
            if task.get("inspectionSnapshot", actual) != actual:
                return False
        except (KeyError, TypeError, ValueError):
            return False
    return _consistent_answers(task, items)


def _item_notice(task, original):
    # 历次答案只能揭示矛盾，不能证明当初派了哪些项目。提示仅随响应返回。
    if task.get("inspectionItems") and original is None and "inspectionSnapshot" not in task:
        return {**task, "itemsUnverified": True}
    return task


def task_summary(task, original=None):
    if not valid_task_history(task):
        # 不向客户端提供可被误读为完整流程的局部事件，也不改动数据库中的原始值。
        if has_task_withdrawal(task):
            task = dict(task, readOnly=True, withdrawalUnverified=True)
        task = {**task, "history": [], "historyIncomplete": True}
    if not valid_task_items(task, original):
        return {**task, "inspectionItems": [], "itemsIncomplete": True}
    return _item_notice(task, original)


def task_revision(task):
    # 任务回执里的动态提示和核对值不属于原始工单。
    return _snapshot_digest({k: v for k, v in task.items() if k not in ("taskRevision", "itemsUnverified")})


def task_receipt(task, *, imported=False):
    if has_task_withdrawal(task) or task.get("readOnly"):
        retained = dict(task, readOnly=True)
        retained.pop("taskRevision", None)
        return retained
    # 导入重取只核验首次回执自身，不能用后来的任务或项目原件改变首次回执。
    if imported and (not valid_task_history(task) or not valid_task_items(task)):
        return task
    if task["status"] == "archived":
        return task
    return dict(task, taskRevision=task_revision(task))


def _check_object_completion(entries, items):
    """同一标准、同一对象只用派单快照里的第一项作索引，不接受另传的设备或区域名。"""
    groups = {}
    for item in items:
        owner = item.get("inspectionObject")
        if not isinstance(owner, dict) or owner.get("kind") not in ("device", "area"):
            continue
        key = owner.get("id" if owner["kind"] == "device" else "name")
        standard, version = item.get("standardId"), item.get("standardVersion")
        if isinstance(standard, str) and standard and type(version) is int and isinstance(key, str) and key:
            groups.setdefault((standard, version, owner["kind"], key), item["id"])
    available = set(groups.values())
    check(isinstance(entries, list) and 0 < len(entries) <= len(available), 400, "请核对巡检对象数量")
    for entry in entries:
        check(isinstance(entry, dict) and entry.keys() == {"itemId", "completed"}
              and isinstance(entry["itemId"], str) and entry["itemId"] in available
              and type(entry["completed"]) is bool, 400, "请按派单的巡检对象逐条登记完成状态")
        available.remove(entry["itemId"])


def _inspection_record(value, items, photos):
    """实际时间取自本次填报。照片项目按同一提交内的照片顺序保存，空位为任务级照片。"""
    check(isinstance(value, dict) and value and value.keys() <= {"start", "end", "photoItems", "objectCompletion"},
          400, "请核对巡检执行记录")
    if "objectCompletion" in value:
        _check_object_completion(value["objectCompletion"], items)
    if "start" in value or "end" in value:
        for key in ("start", "end"):
            raw = value.get(key)
            check(isinstance(raw, str) and re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}", raw),
                  400, "请完整填写实际开始和结束时间（北京时间）")
            try:
                datetime.fromisoformat(raw)
            except ValueError:
                raise Problem(400, "请核对实际执行日期和时间") from None
        check(value["start"] <= value["end"], 400, "实际结束时间须不早于开始时间")
    if "photoItems" in value:
        links = value["photoItems"]
        ids = {item["id"] for item in items}
        check(isinstance(photos, list) and isinstance(links, list) and 0 < len(links) == len(photos)
              and all(key is None or (isinstance(key, str) and key in ids) for key in links),
              400, "请按本次提交的照片顺序选择巡检项目")
    return value


def change_task(db, sid, tid, role, body, *, snapshot=None, save_photos=None, check_photos=None, forms=None):
    details = {}
    if "inspectionRecord" in body:
        check(tid is not None and body.get("action") == "submit", 400, "仅填报时可提供执行记录")
    if tid is None:
        check(role == "operator", 403, "无派单权限")
        check("photos" not in body, 400, "派单时不能上传巡检照片")
        plan = next((p for p in plans(sid, db) if p["id"] == body.get("planId")), None)
        check(plan, 400, "方案无效")
        action, remark = "assign", plan["name"]
        task = dict(id=uuid4().hex, stationId=sid, planId=plan["id"],
                    title=plan["name"], status="assigned", result="", version=0, history=[], **(snapshot or {}))
        if task.get("inspectionItems"):
            task["inspectionSnapshot"] = _inspection_snapshot(task)
    else:
        action = body.get("action")
        check(isinstance(action, str) and action in TRANSITIONS)
        actor, allowed, dest = TRANSITIONS[action]
        check(role == actor, 403, "无操作权限")
        row = db.execute("SELECT data FROM tasks WHERE station=? AND id=?", (sid, tid)).fetchone()
        check(row, 404, "任务不存在")
        task = json.loads(row[0])
        task.pop("taskRevision", None)
        if "taskRevision" in body:
            revision = body["taskRevision"]
            check(isinstance(revision, str) and re.fullmatch(r"[0-9a-f]{64}", revision),
                  400, "巡检任务核对值无效，请重新读取任务")
        verify_version(body, task.get("version"))
        check(valid_task_history(task), 409, "巡检流转资料不完整或与当前版本不符，仅可查看，请核实")
        check(not has_task_withdrawal(task), 409, "巡检任务已有撤派记录，仅可查看")
        if forms is None:
            forms = imported_forms(db, sid, tid)
        original = forms.get(tid)
        check(valid_task_items(task, original), 409, "派单时的巡检项目不完整，仅可查看，请核实原方案记录")
        check(task["status"] in allowed, 409, "当前状态不允许此操作")
        if "taskRevision" in body:
            check(revision == task_revision(task), 409, "巡检任务内容已变更，请刷新后重新核对")
        remark = note(body, required=action != "archive")
        # 带照片的填报由保存函数在写入前核对，审核和无图填报也不能跳过旧轮原件。
        save_refs = action == "submit" and ("photos" in body or "photos" in task)
        if check_photos is not None and not save_refs:
            check_photos(db, sid, tid, task)
        if action == "submit" and task.get("inspectionItems"):
            answers = _answers(task["inspectionItems"], body.get("answers"))
            task["answers"] = answers
            details["answers"] = answers
        else:
            check("answers" not in body, 400, "本次操作不接受逐项填报")
        if action == "submit":
            task["result"] = remark
            if "inspectionRecord" in body:
                details["inspectionRecord"] = _inspection_record(
                    body["inspectionRecord"], task.get("inspectionItems") or [], body.get("photos", []))
            if save_refs:
                check(save_photos is not None, 503, "照片暂不可用，请稍后重试")
                refs = save_photos(db, sid, tid, task["version"] + 1, body.get("photos", []))
                task["photos"] = refs
                details["photos"] = refs
        else:
            check("photos" not in body, 400, "仅填报时可上传巡检照片")
        task["status"] = dest
    task["version"] += 1
    task["history"].append(dict(action=action, note=remark, role=role, at=now(), **details))
    if tid is None:
        db.execute("INSERT INTO tasks VALUES(?,?,?)", (sid, task["id"], json.dumps(task)))
        if task.get("inspectionItems"):
            db.execute("INSERT INTO task_item_snapshots(station,task,digest) VALUES(?,?,?)",
                       (sid, task["id"], task["inspectionSnapshot"]))
        return task
    db.execute("UPDATE tasks SET data=? WHERE station=? AND id=?", (json.dumps(task), sid, tid))
    return _item_notice(task, original)
