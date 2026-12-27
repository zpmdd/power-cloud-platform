"""电力云平台 · 不安全事件跟踪与安全工器具台账，仅含虚构样例。"""
import calendar
import json
import re
from collections import Counter
from datetime import date, datetime, timedelta
from uuid import uuid4

from database import IntegrityError
from domain import Problem, check, now, station_allowed, verify_version

from modules.evidence.images import decode

from . import loans


# 演示角色分工。动作权限和详情中返回的可用操作共用此表。
TRANSITIONS = {
    "analyze": ("operator", {"reported"}, "analyzed"),
    "investigate": ("operator", {"analyzed"}, "investigated"),
    "plan": ("operator", {"investigated"}, "planned"),
    "submit": ("operator", {"planned", "returned"}, "submitted"),
    "evaluate": ("reviewer", {"submitted"}, "evaluated"),
    "return": ("reviewer", {"submitted"}, "returned"),
    "close": ("reviewer", {"evaluated"}, "closed"),
}
EVENT_STATUSES = {"reported"} | {step[2] for step in TRANSITIONS.values()}
EVENT_TYPES = {"person", "equipment", "fire", "environment", "nearMiss", "other"}
# 事故类别只来自明确填写的虚构自述，不能用同名事件类型代填。
ACCIDENT_TYPES = ("person", "equipment", "traffic", "fire")
EVENT_FIELDS = ("project", "type", "occurredAt", "description")
EVENT_EDITABLE = {*EVENT_FIELDS, "foundAt", "accidentType"}
TOOL_STATUSES = {"stored", "testing", "retired"}
DUE_STATUSES = {"missing", "overdue", "today", "soon", "later"}
WARNING_DAYS = 30


def _text(body, key, label, limit=80, required=True):
    value = body.get(key, "")
    check(isinstance(value, str) and len(value) <= limit and "\0" not in value,
          400, f"{label}须是最多 {limit} 字的文本")
    try:
        value.encode("utf-8")
    except UnicodeError:
        raise Problem(400, f"{label}包含无效字符") from None
    value = value.strip()
    check(value or not required, 400, f"请填写{label}")
    return value


def _choice(body, key, label, options):
    value = _text(body, key, label)
    check(value in options, 400, f"{label}无效")
    return value


def _event_time(body, key, label, at):
    value = _text(body, key, label)
    check(re.fullmatch(r"[1-9][0-9]{3}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}"
                       r"(:[0-9]{2})?(\+08:00)?", value), 400, f"{label}格式无效")
    try:
        moment = datetime.fromisoformat(value.removesuffix("+08:00") + "+08:00")
    except ValueError:
        raise Problem(400, f"{label}无效") from None
    check(moment <= datetime.fromisoformat(at), 400, f"{label}不能晚于当前时间")
    return moment.isoformat(timespec="seconds")


def _event_fields(body, at):
    check(body.keys() <= EVENT_EDITABLE)
    event = dict(project=_text(body, "project", "项目部"),
                 type=_choice(body, "type", "事件类型", EVENT_TYPES),
                 description=_text(body, "description", "事件描述", 1000),
                 occurredAt=_event_time(body, "occurredAt", "发生时间", at))
    if body.get("accidentType") is not None:
        event["accidentType"] = _choice(body, "accidentType", "自述事故类别", ACCIDENT_TYPES)
    # 缺少发现时间的历史事件和旧样表保留原字段，不以发生或登记时间代填。
    if body.get("foundAt") is not None:
        event["foundAt"] = _event_time(body, "foundAt", "发现时间", at)
        check(event["foundAt"] >= event["occurredAt"], 400, "发现时间不能早于发生时间")
    return event


def _event(sid, ident, body, at):
    event = dict(id=ident, stationId=sid, **_event_fields(body, at),
                 completedAt=None, status="reported", version=1)
    event["history"] = [dict(version=1, action="report", status="reported",
                             role="operator", at=at, note=event["description"])]
    return event


def _event_key(event):
    return tuple(event[key] for key in EVENT_FIELDS)


def _existing_event_keys(db, sid, keys, exclude=None):
    """同一站点内，现值与历次更正前的值覆盖所有登记版本。"""
    matches = set()
    rows = db.execute("SELECT id,data FROM equipment_records WHERE station=? AND kind='events'", (sid,))
    for ident, data in rows:
        if ident == exclude:
            continue
        event = json.loads(data)
        versions = [_event_key(event)]
        versions.extend(_event_key(h["before"]) for h in event["history"] if h["action"] == "correct")
        matches.update(key for key in versions if key in keys)
        if len(matches) == len(keys):
            break
    return matches


def _correct_event(db, sid, ident, body, at):
    check(body.keys() <= EVENT_EDITABLE | {"reason", "version"}, 400, "只能更正事件基本资料")
    if not db.in_transaction:
        db.begin_write()
    event = _get(db, sid, "events", ident)
    verify_version(body, event["version"])
    history = event["history"]
    check(event["id"] == ident and event["stationId"] == sid and history
          and history[0]["action"] == "report" and len(history) == event["version"],
          409, "事件与登记历史不一致，无法更正")
    check(event["status"] == "reported" and event["completedAt"] is None
          and all(h["action"] == "correct" for h in history[1:]),
          409, "事件已流转，不能再更正基本资料")
    reason = _text(body, "reason", "更正原因", 1000)
    original = {key: value for key, value in event.items() if key in EVENT_EDITABLE}
    updates = {key: value for key, value in body.items() if key in EVENT_EDITABLE}
    fields = _event_fields({**original, **updates}, at)
    check(fields != original, 400, "事件基本资料没有变化")
    check(not _existing_event_keys(db, sid, {_event_key(fields)}, exclude=ident),
          409, "与本站其他事件的当前或历史资料重复，请核对后更正")

    # 快照不包含嵌套历史。保留最初登记说明及时间，后续流转仅追加历史项。
    version = event["version"]
    common = dict(id=ident, stationId=sid, registeredAt=history[0]["at"],
                  status="reported", completedAt=None)
    before = dict(common, version=version, **original)
    after = dict(common, version=version + 1, **fields)
    history.append(dict(version=version + 1, action="correct", status="reported",
                        role="operator", at=at, note=reason, before=before, after=after))
    event.pop("foundAt", None)
    event.pop("accidentType", None)
    event.update(fields, version=version + 1)
    return event


def _advance(event, role, body, at):
    check(body.keys() <= {"action", "version", "note"})
    action = _choice(body, "action", "处理动作", TRANSITIONS)
    actor, sources, target = TRANSITIONS[action]
    check(role == actor, 403, "无此操作权限")
    verify_version(body, event["version"])
    check(event["status"] in sources, 409, "当前阶段不允许此操作")
    note = _text(body, "note", "处理记录", 1000)
    event.update(status=target, version=event["version"] + 1)
    if target == "closed":
        event["completedAt"] = at
    event["history"].append(dict(version=event["version"], action=action, status=target,
                                 role=role, at=at, note=note))


def _add_months(day, count):
    year, offset = divmod(day.month - 1 + count, 12)
    year += day.year
    check(1 <= year <= 9999, 400, "校验日期超出范围")
    month = offset + 1
    return date(year, month, min(day.day, calendar.monthrange(year, month)[1]))


def _tool_materials(body, last):
    # 仅在提交图片的版本存一份，领还和普通维护不能产生新的检验记录。
    images = body.get("toolImages", [])
    check(isinstance(images, list) and len(images) <= 2, 400, "每次可追加至多两张工器具图片")
    materials = {"toolImages": images} if images else {}
    if "inspectionReport" in body:
        check(last, 400, "登记检验材料时请填写对应的校验日期")
        materials["inspectionReport"] = body["inspectionReport"]
        images = [*images, body["inspectionReport"]]
    size = 0
    for url in images:
        _, _, data = decode({"name": "图片", "dataUrl": url})
        size += len(data)
        check(size <= 40 * 1024, 400, "每次追加的图片合计不能超过 40 KiB")
    return materials


def _tool(sid, ident, body, at, previous=None):
    fields = {"project", "name", "code", "model", "location", "serialNumber", "remarks",
              "status", "cycleMonths", "lastCheckDate"}
    if previous:
        verify_version(body, previous["version"])
        body = {**{key: previous[key] for key in fields}, **body}
        fields.add("version")
    check(body.keys() <= fields | {"toolImages", "inspectionReport"})
    cycle = body.get("cycleMonths")
    check(type(cycle) is int and 1 <= cycle <= 120, 400, "检验周期须为 1 至 120 的整数月")
    last = body.get("lastCheckDate")
    next_day = None
    if last is not None:
        check(isinstance(last, str) and re.fullmatch(r"[1-9][0-9]{3}-[0-9]{2}-[0-9]{2}", last),
              400, "校验日期格式无效")
        try:
            day = date.fromisoformat(last)
        except ValueError:
            raise Problem(400, "校验日期无效") from None
        check(last <= at[:10], 400, "校验日期不能晚于今天")
        next_day = _add_months(day, cycle).isoformat()
    detail = dict(project=_text(body, "project", "项目部"), name=_text(body, "name", "名称"),
                  code=_text(body, "code", "编号", 40),
                  status=_choice(body, "status", "台账状态", TOOL_STATUSES),
                  model=_text(body, "model", "规格型号", required=False),
                  location=_text(body, "location", "存放位置", required=False),
                  serialNumber=_text(body, "serialNumber", "出厂编号", required=False),
                  remarks=_text(body, "remarks", "备注", 1000, False),
                  cycleMonths=cycle, lastCheckDate=last, nextCheckDate=next_day)
    history = previous["history"] if previous else []
    materials = _tool_materials(body, last)
    check(not previous or materials or any(previous[k] != v for k, v in detail.items()), 400, "台账内容没有变化")
    version = len(history) + 1
    history.append(dict(version=version, role="operator", at=at, **detail, **materials))
    return dict(id=ident, stationId=sid, version=version, history=history, **detail)


def _due(tool, today):
    if not tool["nextCheckDate"]:
        return dict(dueStatus="missing", daysRemaining=None)
    days = (date.fromisoformat(tool["nextCheckDate"]) - today).days
    if days < 0:
        state = "overdue"
    elif days == 0:
        state = "today"
    elif days <= WARNING_DAYS:
        state = "soon"
    else:
        state = "later"
    return dict(dueStatus=state, daysRemaining=days)


def _save(db, kind, entry, *, new):
    sid, ident = entry["stationId"], entry["id"]
    code = entry["code"].casefold() if kind == "tools" else None
    version = entry["version"]
    data = json.dumps(entry, ensure_ascii=False)
    try:
        if new:
            db.execute("INSERT INTO equipment_records(station,kind,id,codeKey,version,data) "
                       "VALUES(?,?,?,?,?,?)",
                       (sid, kind, ident, code, version, data))
        else:
            cursor = db.execute("UPDATE equipment_records SET codeKey=?,version=?,data=? "
                                "WHERE station=? AND kind=? AND id=? AND version=?",
                                (code, version, data, sid, kind, ident, version - 1))
            check(cursor.rowcount == 1, 409, "记录已变更，请刷新")
    except IntegrityError:
        # 驱动的约束报错文字不同。只有本站另一件工器具确实占用此编号才提示重号。
        if code is None or not db.execute(
                "SELECT 1 FROM equipment_records WHERE station=? AND codeKey=? AND id<>?",
                (sid, code, ident)).fetchone():
            raise
        raise Problem(400, "本站已存在该工器具编号") from None


def initialize(db):
    db.execute("""CREATE TABLE IF NOT EXISTS equipment_records(
        station TEXT NOT NULL, kind TEXT NOT NULL, id TEXT NOT NULL,
        codeKey TEXT, version INTEGER NOT NULL, data TEXT NOT NULL,
        PRIMARY KEY(station,kind,id), UNIQUE(station,codeKey))""")
    at = now()
    today = date.fromisoformat(at[:10])
    for sid, project in (("S1", "示例一部（虚构）"), ("S2", "示例二部（虚构）")):
        _seed(db, sid, project, today, at)


def _seed(db, sid, project, today, at):
    # 只在首次建站时填充，启动不会重置已维护的编号、校验日期或进度。
    if db.execute("SELECT 1 FROM equipment_records WHERE station=? LIMIT 1", (sid,)).fetchone():
        return
    stages = (("analyze", "初步分析已记录"), ("investigate", "调查材料已登记"),
              ("plan", "措施记录已登记"), ("submit", "落实记录已提交"),
              ("evaluate", "评估记录已确认"), ("close", "资料归档完成"))
    for i, (kind, text, count) in enumerate((
        ("nearMiss", "通道标识缺失，未造成人员受伤", 0),
        ("equipment", "工具柜编号牌脱落", 4),
        ("environment", "资料室地面出现水迹", 6),
    ), 1):
        start = f"2026-11-{12 - i:02}T"
        event = _event(sid, f"{sid}-E{i}", dict(
            project=project, type=kind, description=text + "（虚构）",
            occurredAt=start + "08:00"), start + "08:15:00+08:00")
        for offset, (action, text) in enumerate(stages[:count], 9):
            _advance(event, TRANSITIONS[action][0],
                     dict(action=action, version=event["version"], note=text + "（虚构）"),
                     start + f"{offset:02}:00:00+08:00")
        _save(db, "events", event, new=True)
    for i, (name, status, offset) in enumerate((
        ("绝缘手套", "testing", -12), ("验电器", "stored", 14),
        ("安全帽", "stored", 65), ("防护面罩", "stored", None),
    ), 1):
        last = _add_months(today + timedelta(days=offset), -6).isoformat() if offset is not None else None
        _save(db, "tools", _tool(sid, f"{sid}-T{i}", dict(
            project=project, name=name + "（虚构）", code=f"DEMO-{i:02}",
            model=f"样例型 {i}", location=f"示例柜 {i}（虚构）", status=status,
            cycleMonths=6, lastCheckDate=last), at), new=True)


def _get(db, sid, kind, ident):
    row = db.execute("SELECT data FROM equipment_records WHERE station=? AND kind=? AND id=?",
                     (sid, kind, ident)).fetchone()
    check(row, 404, "记录不存在")
    return json.loads(row[0])


def _present(entry, kind, role, today):
    if kind == "tools":
        due = _due(entry, today)
        entry.update(due, loan=loans.loan_state(entry, due, today))
    else:
        entry["actions"] = [key for key, (actor, sources, _) in TRANSITIONS.items()
                            if actor == role and entry["status"] in sources]
    return entry


def _filters(kind, query):
    allowed = {"project", "q", "status"}
    allowed.update({"type", "accidentType", "month", "foundFrom", "foundTo"} if kind == "events"
                   else {"dueStatus", "loanStatus"})
    check(query.keys() <= allowed, 400, "不支持此筛选项")
    values = {}
    for key, items in query.items():
        check(isinstance(items, list) and len(items) == 1, 400, "筛选项不能重复")
        values[key] = _text({key: items[0]}, key, "筛选值", 100)
    if "month" in values:
        check(re.fullmatch(r"[1-9][0-9]{3}-(0[1-9]|1[0-2])", values["month"]), 400, "月份无效")
    for key, label in (("foundFrom", "发现起始日期"), ("foundTo", "发现结束日期")):
        if key in values:
            check(re.fullmatch(r"[1-9][0-9]{3}-[0-9]{2}-[0-9]{2}", values[key]), 400,
                  f"{label}须按 YYYY-MM-DD 填写")
            try:
                date.fromisoformat(values[key])
            except ValueError:
                raise Problem(400, f"{label}无效") from None
    if "foundFrom" in values and "foundTo" in values:
        check(values["foundFrom"] <= values["foundTo"], 400, "发现起始日期不能晚于结束日期")
    for key, options in (("status", EVENT_STATUSES if kind == "events" else TOOL_STATUSES),
                         ("type", EVENT_TYPES), ("accidentType", (*ACCIDENT_TYPES, "unrecorded")),
                         ("dueStatus", DUE_STATUSES),
                         ("loanStatus", ("ready", "borrowed", "blocked"))):
        if key in values:
            check(values[key] in options, 400, "筛选值无效")
    return values


def accident_counts(events):
    """对已按站点、发生时段和项目部筛选的当前事件计数。没有自述依据的类别留空。"""
    return dict(Counter(event["accidentType"] for event in events
                        if event.get("project") and event.get("occurredAt")
                        and event.get("accidentType") in ACCIDENT_TYPES))


def _list(db, sid, kind, query, role, today):
    filters = _filters(kind, query)
    month = filters.pop("month", "")
    start = filters.pop("foundFrom", "")
    end = filters.pop("foundTo", "")
    loan_status = filters.pop("loanStatus", "")
    accident = filters.pop("accidentType", "")
    keyword = filters.pop("q", "").casefold()
    search = ("project", "description") if kind == "events" else (
        "project", "name", "code", "model", "location", "serialNumber", "remarks")
    projects = set()
    result = []
    rows = db.execute("SELECT data FROM equipment_records WHERE station=? AND kind=? ORDER BY pc_order DESC",
                      (sid, kind))
    for row in rows:
        item = _present(json.loads(row[0]), kind, role, today)
        if item.get("project"):
            projects.add(item["project"])
        if loan_status and item["loan"]["state"] != loan_status:
            continue
        if accident and (item.get("accidentType") or "unrecorded") != accident:
            continue
        if month and (item.get("occurredAt") or "")[:7] != month:
            continue
        if start or end:
            day = (item.get("foundAt") or "")[:10]
            if not day or (start and day < start) or (end and day > end):
                continue
        if any(item.get(k) != v for k, v in filters.items()):
            continue
        if keyword and not any(keyword in (item.get(k) or "").casefold() for k in search):
            continue
        del item["history"]
        result.append(item)
    if kind == "events":
        result.sort(key=lambda item: item.get("occurredAt") or "", reverse=True)
    else:
        result.sort(key=lambda item: (item["nextCheckDate"] or "9999-12-31", item["code"]))
    data = dict(stationId=sid, asOf=today.isoformat(), warningDays=WARNING_DAYS,
                projects=sorted(projects), items=result)
    if kind == "events" and month and filters.get("project"):
        data["accidentCounts"] = accident_counts(result)
    if kind == "tools":
        data["supportsLoans"] = True
    return data


def handle(db, method, sid, tail, query, role, body):
    check(station_allowed(db, role, sid), 403, "无该站权限")
    at = now()
    if tail and tail[0] in ("imports", "event-imports"):
        from .imports import handle_imports
        return handle_imports(db, method, sid, tail, query, role, body, at)
    today = date.fromisoformat(at[:10])
    if method == "GET" and tail == ["tool-loans"]:
        return loans.records(db, sid, query)
    if method == "GET" and not tail:
        check(not query)
        return dict(stationId=sid, asOf=today.isoformat(), warningDays=WARNING_DAYS,
                    events=_list(db, sid, "events", {}, role, today)["items"],
                    tools=_list(db, sid, "tools", {}, role, today)["items"])
    check(tail and tail[0] in ("tools", "events"), 404, "资源不存在")
    kind = tail[0]
    if method == "GET" and len(tail) == 1:
        return _list(db, sid, kind, query, role, today)
    check(not query, 400, "此操作不支持筛选项")
    if method == "GET" and len(tail) == 2:
        return _present(_get(db, sid, kind, tail[1]), kind, role, today)
    check(isinstance(body, dict))
    new = method == "POST" and len(tail) == 1
    if new:
        check(role == "operator", 403, "无登记权限")
        create = _event if kind == "events" else _tool
        entry = create(sid, uuid4().hex, body, at)
    elif method == "POST" and kind == "events" and len(tail) == 3 and tail[2] == "actions":
        check(role != "manager", 403, "管理者仅可查阅")
        entry = _get(db, sid, kind, tail[1])
        _advance(entry, role, body, at)
    elif method == "POST" and kind == "tools" and len(tail) == 3 and tail[2] == "loans":
        check(role == "operator", 403, "仅运行员可登记领用和归还")
        entry = _get(db, sid, kind, tail[1])
        check(entry["stationId"] == sid and entry["id"] == tail[1], 409, "台账归属不符，请核对记录")
        loans.record_loan(entry, body, at, loans.loan_state(entry, _due(entry, today), today))
    elif method == "PUT" and kind == "events" and len(tail) == 2:
        check(role == "operator", 403, "仅运行员可更正事件基本资料")
        entry = _correct_event(db, sid, tail[1], body, at)
    elif method == "PUT" and kind == "tools" and len(tail) == 2:
        check(role == "operator", 403, "无台账维护权限")
        entry = _tool(sid, tail[1], body, at, _get(db, sid, kind, tail[1]))
    else:
        raise Problem(404, "资源不存在")
    _save(db, kind, entry, new=new)
    return _present(entry, kind, role, today)
