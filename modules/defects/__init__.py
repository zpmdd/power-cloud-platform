"""电力云平台 · 站内缺陷与消缺审核。类别、时限和初始记录均为虚构样例。"""

import re
from collections import Counter
from contextlib import contextmanager
from datetime import date, datetime
from decimal import Decimal
from itertools import islice
from itertools import groupby
from uuid import uuid4

from domain import station_allowed, STATIONS, Problem, check, devices, note, now, verify_version

from modules import report_encoding

from . import categories, corrections, historical_results, losses, photos, withdrawals
from .exports import stats_csv
from .timestamps import elapsed as _elapsed, local_time, matches_dates


CATEGORIES = (
    dict(id="INV-TEMP", deviceType="逆变器", name="温度异常", limitHours=8),
    dict(id="INV-COMM", deviceType="逆变器", name="通信中断", limitHours=4),
    dict(id="BOX-DISPLAY", deviceType="箱变", name="仪表显示异常", limitHours=12),
    dict(id="MAIN-TEMP", deviceType="主变", name="温度异常", limitHours=4),
    dict(id="METEO-DATA", deviceType="气象站", name="测量数据缺失", limitHours=24),
    dict(id="SVG-COMM", deviceType="SVG", name="通信中断", limitHours=8),
)
LEVELS = ("general", "major", "critical")
STATUSES = ("reported", "submitted", "returned", "archived")
ELAPSED_GROUPS = ("lt1h", "1to24h", "gte24h", "unknown")
TRANSITIONS = {
    "start": ("operator", {"reported", "returned"}, None),
    "progress": ("operator", {"reported", "returned"}, None),
    "submit": ("operator", {"reported", "returned"}, "submitted"),
    "return": ("reviewer", {"submitted"}, "returned"),
    "archive": ("reviewer", {"submitted"}, "archived"),
}


def initialize(db):
    categories.initialize(db, CATEGORIES)
    db.execute("""
        CREATE TABLE IF NOT EXISTS defects_records (
            stationId TEXT, id TEXT, deviceId TEXT, deviceType TEXT, deviceName TEXT,
            categoryId TEXT, categoryName TEXT, description TEXT, location TEXT,
            level TEXT, shutdown INTEGER, lostKwh INTEGER, reportedAt TEXT,
            status TEXT, result TEXT, version INTEGER,
            PRIMARY KEY (stationId, id))""")
    db.execute("""
        CREATE TABLE IF NOT EXISTS defects_report_details (
            stationId TEXT NOT NULL, defectId TEXT NOT NULL,
            discoveredBy TEXT, affectedWatts INTEGER, note TEXT,
            PRIMARY KEY (stationId, defectId),
            FOREIGN KEY (stationId, defectId) REFERENCES defects_records(stationId, id))""")
    db.execute("""
        CREATE TABLE IF NOT EXISTS defects_report_review_types (
            stationId TEXT NOT NULL, defectId TEXT NOT NULL, reportReviewType TEXT NOT NULL,
            PRIMARY KEY (stationId, defectId),
            FOREIGN KEY (stationId, defectId) REFERENCES defects_records(stationId, id))""")
    db.execute("""
        CREATE TABLE IF NOT EXISTS defects_history (
            stationId TEXT, defectId TEXT, version INTEGER, action TEXT,
            status TEXT, role TEXT, at TEXT, note TEXT,
            PRIMARY KEY (stationId, defectId, version),
            FOREIGN KEY (stationId, defectId) REFERENCES defects_records(stationId, id))""")
    db.execute("""
        CREATE TABLE IF NOT EXISTS defects_event_times (
            stationId TEXT NOT NULL, defectId TEXT NOT NULL, version INTEGER NOT NULL,
            observedAt TEXT NOT NULL,
            PRIMARY KEY (stationId, defectId, version),
            FOREIGN KEY (stationId, defectId, version)
                REFERENCES defects_history(stationId, defectId, version))""")
    corrections.initialize(db)
    withdrawals.initialize(db)
    photos.initialize(db)
    historical_results.initialize(db)
    losses.initialize(db)
    for site in STATIONS:
        sid = site["id"]
        enabled = {c["id"] for c in categories.current(db, sid) if c["enabled"]}
        for device in devices(sid):
            if device["status"] != "warning":
                continue
            category = next((c for c in CATEGORIES if c["deviceType"] == device["type"]), None)
            if category and category["id"] in enabled:
                sample = dict(deviceId=device["id"], categoryId=category["id"],
                              description=f"虚构样例 · {device['name']} {category['name']}")
                _report(db, sid, sample, "demo-" + device["id"], "2026-11-16T09:00:00+08:00")


def _device(sid, device_id):
    check(isinstance(device_id, str) and device_id.strip(), 400, "请选择设备")
    device = next((d for d in devices(sid) if d["id"] == device_id), None)
    check(device, 404, "设备不存在")
    return device


def _observed_at(value, label, recorded_at):
    if value is None:
        return None
    check(isinstance(value, str) and re.fullmatch(
        r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(?::[0-9]{2})?(?:\+08:00)?", value),
        400, f"{label}请使用东八区日期和时间")
    try:
        observed = datetime.fromisoformat(value.removesuffix("+08:00") + "+08:00")
    except ValueError:
        raise Problem(400, f"{label}无效") from None
    check(observed <= datetime.fromisoformat(recorded_at), 400, f"{label}不能晚于本次记录时间")
    return observed.isoformat(timespec="seconds")


def _event(db, sid, did, version, action, status, role, at, remark, observed_at=None):
    db.execute("INSERT INTO defects_history VALUES (?,?,?,?,?,?,?,?)",
               (sid, did, version, action, status, role, at, remark))
    if observed_at is not None:
        db.execute("INSERT INTO defects_event_times VALUES (?,?,?,?)",
                   (sid, did, version, observed_at))


def _report_details(body):
    discovered_by = note(body, "discoveredBy", required=False)
    check(len(discovered_by) <= 224, 400, "发现人最多填写 224 个字符")
    measures = note(body, "safetyMeasures", required=False)
    power = body.get("affectedPowerKw")
    watts = None
    if power is not None:
        # 以整瓦保存三位小数的 kW，避免浮点乘法截尾。零值与未填分开。
        check(type(power) in (int, float) and 0 <= power < 10**12
              and Decimal(str(power)).as_tuple().exponent >= -3,
              400, "影响发电功率须为非负数，整数部分最多 12 位，最多三位小数")
        watts = int(Decimal(str(power)) * 1000)
    return discovered_by or None, watts, measures or None


def _report_review_type(body):
    if "reportReviewType" not in body:
        return None
    text = body["reportReviewType"]
    check(isinstance(text, str), 400, "原单审核类型须为文本")
    text = text.strip()
    check(1 <= len(text) <= 80 and not re.search(r"[\x00-\x1f\x7f-\x9f\u2028\u2029\ud800-\udfff]", text),
          400, "原单审核类型须为 1 至 80 字的单行文本")
    return text


def _report(db, sid, body, did, at, *, role="operator"):
    check("photos" not in body, 400, "仅记录处理进展或提交结果时可附图")
    check(body.keys() <= {"deviceId", "categoryId", "categoryVersion", "description", "location",
                          "level", "shutdown", "lostKwh", "discoveredAt",
                          "discoveredBy", "affectedPowerKw", "safetyMeasures", "reportReviewType"})
    category_version = body.get("categoryVersion")
    if "categoryVersion" in body:
        check(role == "operator")
        check(type(category_version) is int and category_version > 0, 400, "缺陷类别版本须为正整数")
    device = _device(sid, body.get("deviceId"))
    category_id = body.get("categoryId")
    check(isinstance(category_id, str) and category_id.strip(), 400, "请选择缺陷类别")
    category = categories.get(db, sid, category_id)
    check(category["enabled"], 409, "该缺陷类别已停用，请重新选择")
    check(category["deviceType"] == device["type"], 400, "该类别不适用于所选设备")
    check(category_version is None or category_version == category["version"], 409, "缺陷类别已变更，请重新选择")
    description = note(body, "description")
    discovered = _observed_at(body.get("discoveredAt"), "发现时间", at)
    location = note(body, "location", required=False)
    level = body.get("level", "general")
    shutdown = body.get("shutdown", False)
    lost = body.get("lostKwh")
    check(level in LEVELS and type(shutdown) is bool)
    check(lost is None or losses.valid(lost))
    details = _report_details(body)
    review_type = _report_review_type(body)
    inserted = db.execute("""
        INSERT INTO defects_records
            (stationId,id,deviceId,deviceType,deviceName,categoryId,categoryName,
             description,location,level,shutdown,lostKwh,reportedAt,status,result,version)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,'reported','',1)
        ON CONFLICT(stationId,id) DO NOTHING""",
        (sid, did, device["id"], device["type"], device["name"], category_id,
         category["name"], description, location, level, shutdown, lost, at))
    if inserted.rowcount:
        _event(db, sid, did, 1, "report", "reported", role, at, description, discovered)
        if any(value is not None for value in details):
            db.execute("""
                INSERT INTO defects_report_details (stationId, defectId, discoveredBy, affectedWatts, note)
                VALUES (?,?,?,?,?)""", (sid, did, *details))
        if review_type is not None:
            db.execute("""
                INSERT INTO defects_report_review_types (stationId, defectId, reportReviewType)
                VALUES (?,?,?)""", (sid, did, review_type))
    return inserted.rowcount


def report_reviewed_survey(db, sid, body, role, at):
    """仅供航巡复核事务内调用，沿用报缺校验，保留实际复核角色。"""
    check(role == "reviewer" and station_allowed(db, role, sid), 403, "仅本站审核员可复核航巡判读")
    did = uuid4().hex
    check(_report(db, sid, body, did, at, role=role) == 1, 409, "航巡建单未完成")
    return did


# 只看当前提交版本。退回后或重报时留空，不回退到早先的恢复记录。
_RECORDS = f"""
    SELECT d.*, {losses.COLUMNS},
           info.discoveredBy, info.affectedWatts, info.note AS safetyMeasures, rt.reportReviewType,
           h.at AS archivedAt, discovery.observedAt AS discoveredAt,
           recovery.observedAt AS recoveredAt,
           (SELECT s.at FROM defects_history s
            WHERE s.stationId=d.stationId AND s.defectId=d.id AND s.version<=d.version
                AND s.action='start' ORDER BY s.version LIMIT 1) AS startedAt
    FROM defects_records d
    LEFT JOIN defects_report_details info ON info.stationId=d.stationId AND info.defectId=d.id
    LEFT JOIN defects_report_review_types rt ON rt.stationId=d.stationId AND rt.defectId=d.id
    LEFT JOIN defects_history h ON h.stationId=d.stationId AND h.defectId=d.id
        AND h.version=d.version AND h.action='archive' AND h.status='archived'
        AND d.status='archived'
    LEFT JOIN defects_event_times discovery ON discovery.stationId=d.stationId
        AND discovery.defectId=d.id AND discovery.version=1
    LEFT JOIN defects_event_times recovery ON recovery.stationId=d.stationId
        AND recovery.defectId=d.id AND recovery.version>1
        AND recovery.version=CASE WHEN d.status='submitted' THEN d.version
                                  WHEN h.version IS NOT NULL THEN h.version-1 END""" + losses.JOINS


def _elapsed_group(seconds):
    if seconds is None:
        return "unknown"
    if seconds < 3600:
        return "lt1h"
    return "1to24h" if seconds < 86400 else "gte24h"


def _matches_time(seconds, group):
    if group == "known":
        return seconds is not None
    return group is None or group == _elapsed_group(seconds)


def _item(row):
    item = dict(row, shutdown=bool(row["shutdown"]),
                recoverySeconds=_elapsed(row["discoveredAt"], row["recoveredAt"]),
                elapsedSeconds=_elapsed(row["reportedAt"], row["archivedAt"]))
    item["lostKwh"] = losses.reported(item["lostKwh"], item.pop("proposed"), item.pop("confirmed"),
                                      item.pop("lossMatched"))
    # 未填项沿用原工单的响应字段与快照。
    for field in ("discoveredBy", "safetyMeasures", "reportReviewType"):
        if item.get(field) is None:
            item.pop(field, None)
    watts = item.pop("affectedWatts")
    if watts is not None:
        item["affectedPowerKw"] = watts / 1000
    return item


BAD_SURVEY_ORDER = "航巡关联工单与处理记录不一致，请核对原始记录"
SURVEY_BATCH_SIZE = 128


def survey_orders(db, sid, ids, *, validate_only=False):
    """按工单号对齐两个有序游标。列表只校验，影像查询另保留来源和历史。"""
    if not ids:
        return {}
    markers = ",".join("?" for _ in ids)
    params = (sid, *ids)
    events = db.execute(f"""
            SELECT defectId,version,action,status,role,at,note FROM defects_history
            WHERE stationId=? AND defectId IN ({markers}) ORDER BY defectId,version""", params)
    groups = groupby(events, key=lambda event: event[0])
    orders = {}
    pending = set(ids)
    for row in db.execute(f"""
            SELECT d.id,d.categoryId,d.categoryName,d.status,d.version,d.reportedAt,d.result,
                   d.deviceId,d.description,d.location,t.observedAt
            FROM defects_records d LEFT JOIN defects_event_times t
              ON t.stationId=d.stationId AND t.defectId=d.id AND t.version=1
            WHERE d.stationId=? AND d.id IN ({markers}) ORDER BY d.id""", params):
        did, history = next(groups, (None, ()))
        check(did == row[0] and did in pending, 409, BAD_SURVEY_ORDER)
        item = _survey_order(row[:7], row[8], history, validate_only)
        pending.remove(did)
        if not validate_only:
            orders[did] = item, row[7:]
    check(not pending, 409, BAD_SURVEY_ORDER)
    return orders


def _survey_order(row, description, events, validate_only):
    item = dict(zip(("id", "categoryId", "categoryName", "status", "version", "reportedAt", "result"), row))
    history = []
    count = 0
    current, result = None, ""
    started = False
    for count, (_, version, action, status, role, at, note) in enumerate(events, 1):
        check(version == count and isinstance(note, str) and local_time(at) is not None, 409, BAD_SURVEY_ORDER)
        if count == 1:
            check((action, status, role) == ("report", "reported", "reviewer"), 409, BAD_SURVEY_ORDER)
            check(at == item["reportedAt"] and note == description, 409, BAD_SURVEY_ORDER)
        else:
            check(action in TRANSITIONS, 409, BAD_SURVEY_ORDER)
            owner, sources, target = TRANSITIONS[action]
            check(role == owner and current in sources and status == (target or current), 409, BAD_SURVEY_ORDER)
            if action == "start":
                check(not started, 409, BAD_SURVEY_ORDER)
                started = True
            if action in ("submit", "return", "progress"):
                check(note.strip(), 409, BAD_SURVEY_ORDER)
        current = status
        if action == "submit":
            result = note
        if not validate_only:
            history.append(dict(version=version, action=action, status=status, role=role, at=at, note=note))
    check(count and (count, current, result) == (item["version"], item["status"], item["result"]),
          409, BAD_SURVEY_ORDER)
    return dict(item, history=history)


def survey_links(db, sid, did=None):
    # 老库和独立缺陷模块没有影像表，普通历史工单沿用原有查询规则。
    if "imagery_cases" not in db.tables():
        return {}
    sql = "SELECT defectId,id,deviceId,status FROM imagery_cases WHERE stationId=? AND defectId IS NOT NULL"
    if did is not None:
        sql += " AND defectId=?"
    rows = db.execute(sql, (sid,) if did is None else (sid, did))
    return {key: (case, device, status) for key, case, device, status in rows}


def _survey_link(item, links):
    link = links.get(item["id"])
    if link:
        key, device, status = link
        check(status == "approved" and device == item["deviceId"], 409, BAD_SURVEY_ORDER)
        return key


def checked_survey_rows(db, sid, rows, *, source=None):
    """只核对原查询命中的关联工单，排除知识库自带案例，保留原排序。"""
    links = survey_links(db, sid)
    if not links:
        yield from rows
        return
    while batch := list(islice(rows, SURVEY_BATCH_SIZE)):
        ids = [r["id"] for r in batch if (source is None or r["source"] == source)
               and _survey_link(r, links) is not None]
        survey_orders(db, sid, ids, validate_only=True)
        yield from batch


def _record(db, sid, did):
    row = db.execute(_RECORDS + " WHERE d.stationId=? AND d.id=?", (sid, did)).fetchone()
    check(row, 404, "缺陷不存在")
    item = _item(row)
    source = _survey_link(item, survey_links(db, sid, did))
    if source is not None:
        survey_orders(db, sid, [did], validate_only=True)
        item["imageryId"] = source
    return item


def _detail(db, sid, did):
    item = _record(db, sid, did)
    item["history"] = []
    rows = db.execute("""
        SELECT h.version,h.action,h.status,h.role,h.at,h.note,t.observedAt,c.snapshot,
               r.qualified,r.completedLate,r.note AS sourceNote,m.marked,m.note AS markSource
        FROM defects_history h LEFT JOIN defects_event_times t
            ON t.stationId=h.stationId AND t.defectId=h.defectId AND t.version=h.version
        LEFT JOIN defects_report_corrections c
            ON c.stationId=h.stationId AND c.defectId=h.defectId AND c.version=h.version
        LEFT JOIN defects_historical_results r
            ON r.stationId=h.stationId AND r.defectId=h.defectId AND r.version=h.version
        LEFT JOIN defects_department_marks m
            ON m.stationId=h.stationId AND m.defectId=h.defectId AND m.version=h.version
        WHERE h.stationId=? AND h.defectId=? AND h.version<=? ORDER BY h.version""",
        (sid, did, item["version"]))
    for row in rows:
        event = dict(row)
        corrections.attach(event)
        historical_results.attach_step(event)
        observed = event.pop("observedAt")
        if event["action"] == "report":
            event["discoveredAt"] = observed
        elif event["action"] == "submit":
            event["recoveredAt"] = observed
            event["recoverySeconds"] = _elapsed(item["discoveredAt"], observed)
        item["history"].append(event)
    losses.attach(db, item)
    photos.attach(db, sid, did, item["history"])
    withdrawals.attach(db, item)
    return item


def _active_record(db, sid, did, body, *, detail=False):
    locked = withdrawals.lock_active(db, sid, did)
    item = _detail(db, sid, did) if detail else _record(db, sid, did)
    check(item["version"] == locked, 409, "记录已变更，请刷新")
    verify_version(body, locked)
    return item


def _withdraw(db, sid, did, role, body):
    check(role == "operator", 403, "仅运行员可撤回误报")
    check(body.keys() == {"action", "version", "reason"}, 400, "请提交原单版本和误报撤回原因")
    reason = note(body, "reason")
    with _action_write(db):
        item = _active_record(db, sid, did, body, detail=True)
        check(corrections.eligible(item, item["history"]) and withdrawals.candidates(db, sid, [item], [did]),
              409, "仅可撤回处理前且没有关联的独立误报，请刷新核对")
        changed = db.execute("""
            UPDATE defects_records SET version=version+1
            WHERE stationId=? AND id=? AND version=? AND status='reported'""", (sid, did, item["version"]))
        check(changed.rowcount == 1, 409, "记录已变更，请刷新")
        version = item["version"] + 1
        _event(db, sid, did, version, "withdraw", item["status"], role, now(), reason)
        withdrawals.save(db, item, version)
        return _detail(db, sid, did)


def _correct(db, sid, did, role, body):
    check(role == "operator", 403, "仅运行员可订正缺陷原单")
    check(body.keys() == {"action", "version", "description", "location", "reason"},
          400, "请提交原单版本、缺陷描述、位置和订正原因")
    with _action_write(db):
        item = _active_record(db, sid, did, body, detail=True)
        check(corrections.eligible(item, item["history"]), 409, "仅可在处理前订正独立报缺单，请刷新核对")
        change, reason = corrections.prepare(item, body)
        after = change["after"]
        changed = db.execute("""
            UPDATE defects_records SET description=?,location=?,version=version+1
            WHERE stationId=? AND id=? AND version=? AND status='reported'""",
            (after["description"], after["location"], sid, did, item["version"]))
        check(changed.rowcount == 1, 409, "记录已变更，请刷新")
        version = item["version"] + 1
        _event(db, sid, did, version, "correct", "reported", role, now(), reason)
        corrections.save(db, sid, did, version, change)
        return _detail(db, sid, did)


def _change(db, sid, did, role, body):
    action = body.get("action")
    if action == "withdraw":
        return _withdraw(db, sid, did, role, body)
    if action == "correct":
        return _correct(db, sid, did, role, body)
    check(isinstance(action, str) and action in TRANSITIONS, 400, "操作无效")
    actor, allowed, dest = TRANSITIONS[action]
    check(role == actor, 403, "无操作权限")
    fields = {"action", "version", "note"}
    if action in photos.ACTIONS:
        fields.add("photos")
    else:
        check("photos" not in body, 400, "仅记录处理进展或提交结果时可附图")
    if action == "progress":
        fields.update(("historicalResult", "departmentMark"))
    elif action == "submit":
        fields.update(("recoveredAt", "proposedLostKwh"))
    elif action == "archive":
        fields.add("confirmLostKwh")
    check(body.keys() <= fields, 400, "当前操作不支持该字段")
    item = _active_record(db, sid, did, body)
    check(item["status"] in allowed, 409, "当前状态不允许此操作")
    if action == "start":
        check(item["startedAt"] is None, 409, "已记录开始处理，请直接填写进展")
    if dest is None:
        dest = item["status"]
    remark = note(body, required=action not in ("start", "archive"))
    at = now()
    recovered = _observed_at(body.get("recoveredAt"), "恢复时间", at)
    if recovered and item["discoveredAt"] is not None:
        discovered = local_time(item["discoveredAt"])
        check(discovered is not None, 400, "原发现时间或时区无效，请先核对或留空恢复时间")
        check(local_time(recovered) >= discovered, 400, "恢复时间不能早于发现时间")
    supplement = losses.prepare(db, item, body)
    original = historical_results.prepare(body)
    mark = historical_results.prepare_mark(body)
    prepared = photos.prepare(body.get("photos", []))
    result = remark if action == "submit" else item["result"]
    version = item["version"] + 1
    with _action_write(db):
        if action == "archive":
            photos.require_available(db, sid, did)
        changed = db.execute("""
            UPDATE defects_records SET status=?,result=?,version=version+1
            WHERE stationId=? AND id=? AND version=?""",
            (dest, result, sid, did, item["version"]))
        check(changed.rowcount == 1, 409, "记录已变更，请刷新")
        _event(db, sid, did, version, action, dest, role, at, remark, recovered)
        losses.save(db, sid, did, version, supplement)
        historical_results.save(db, sid, did, version, original, mark)
        photos.save(db, sid, did, version, action, prepared)
        return _detail(db, sid, did)


@contextmanager
def _action_write(db):
    # 与服务外层事务共存，正文、事件及本步附属记录共同提交或回滚。
    if not db.in_transaction:
        db.begin_write()
    db.execute("SAVEPOINT defects_action")
    try:
        yield
    except Exception:
        db.execute("ROLLBACK TO defects_action")
        raise
    finally:
        db.execute("RELEASE defects_action")


def _filters(query, allowed):
    check(query.keys() <= allowed, 400, "筛选项无效")
    filters = {}
    for key, values in query.items():
        check(len(values) == 1, 400, "筛选值为空或重复")
        value = values[0].strip()
        if key == "description" and not value:
            continue
        check(value, 400, "筛选值为空或重复")
        filters[key] = value
    return filters


def _categories(db, sid, query, manage):
    allowed = {"deviceId", "deviceType", "keyword"}
    fields = ("id", "deviceType", "name", "limitHours")
    if manage:
        allowed.add("enabled")
    elif "includeVersion" in query:
        check(query["includeVersion"] == ["1"], 400, "includeVersion 只接受单个 1")
        allowed.add("includeVersion")
        fields += ("version",)
    filters = _filters(query, allowed)
    if "enabled" in filters:
        check(filters["enabled"] in ("true", "false"), 400, "启用状态无效")
    kinds = {d["type"] for d in devices(sid)}
    if "deviceId" in filters:
        kinds &= {_device(sid, filters["deviceId"])["type"]}
    if "deviceType" in filters:
        kinds &= {filters["deviceType"]}
    keyword = filters.get("keyword", "").casefold()
    choices = [c for c in categories.current(db, sid) if c["deviceType"] in kinds
               and keyword in c["name"].casefold()]
    if manage:
        return [c for c in choices if "enabled" not in filters
                or c["enabled"] == (filters["enabled"] == "true")]
    return [{key: c[key] for key in fields} for c in choices if c["enabled"]]


def _validate_date_range(filters, start, end, name):
    for key, label in ((start, "开始"), (end, "结束")):
        if key not in filters:
            continue
        try:
            valid = date.fromisoformat(filters[key]).isoformat() == filters[key]
        except ValueError:
            valid = False
        check(valid, 400, f"{name}{label}日期无效，请使用 YYYY-MM-DD")
    if start in filters and end in filters:
        check(filters[start] <= filters[end], 400, f"{name}开始日期不能晚于结束日期")


_EXACT_FIELDS = ("deviceId", "deviceType", "categoryId", "status", "level")
_RECORD_FILTERS = set(_EXACT_FIELDS) | {"keyword", "description", "month", "startDate", "endDate",
                                       "discoveredFrom", "discoveredTo", "shutdown", "elapsed", "recovery"}


def _matching(db, sid, filters):
    if "status" in filters:
        check(filters["status"] in STATUSES, 400, "缺陷状态无效")
    if "level" in filters:
        check(filters["level"] in LEVELS, 400, "缺陷等级无效")
    clauses = ["d.stationId=:stationId", withdrawals.ACTIVE]
    if "month" in filters:
        check("startDate" not in filters and "endDate" not in filters,
              400, "报缺月份与报缺日期范围不能同时使用")
        check(re.fullmatch(r"[1-9][0-9]{3}-(0[1-9]|1[0-2])", filters["month"]), 400, "报缺月份无效")
    else:
        _validate_date_range(filters, "startDate", "endDate", "报缺")
    _validate_date_range(filters, "discoveredFrom", "discoveredTo", "发现")
    params = dict(filters, stationId=sid)
    elapsed = params.pop("elapsed", None)
    recovery = params.pop("recovery", None)
    for group in (elapsed, recovery):
        check(group is None or group in ELAPSED_GROUPS or group == "known", 400, "耗时区间无效")
    if "shutdown" in filters:
        check(filters["shutdown"] in ("true", "false"), 400, "停机状态无效")
        params["shutdown"] = filters["shutdown"] == "true"
        clauses.append("d.shutdown=:shutdown")
    for key in _EXACT_FIELDS:
        if key in filters:
            clauses.append(f"d.{key}=:{key}")
    if "keyword" in filters:
        clauses.append("(" + " OR ".join(
            f"instr(lower({field}),lower(:keyword))>0"
            for field in ("deviceName", "description", "categoryName", "location")) + ")")
    if "description" in filters:
        clauses.append("instr(lower(d.description),lower(:description))>0")
    sql = _RECORDS + " WHERE " + " AND ".join(clauses) + " ORDER BY d.pc_order DESC"
    rows = (row for row in db.execute(sql, params) if matches_dates(row, filters))
    for row in checked_survey_rows(db, sid, rows):
        item = _item(row)
        if (_matches_time(item["elapsedSeconds"], elapsed)
                and _matches_time(item["recoverySeconds"], recovery)):
            yield item


def _average(seconds, count):
    return (seconds + count // 2) // count if count else None


def _group_key(value):
    # 仅折叠缺失项。其他原名和编号（包括首尾空格）不与另一个真实值合并。
    return value if value and value.replace("\ufeff", "").strip() else ""


def _stats(sid, records):
    by_status = Counter(dict.fromkeys(STATUSES, 0))
    by_category = Counter()
    by_type = Counter()
    by_device = Counter()
    by_shutdown = {"true": 0, "false": 0}
    by_elapsed = dict.fromkeys(ELAPSED_GROUPS, 0)
    by_recovery = dict.fromkeys(ELAPSED_GROUPS, 0)
    elapsed_seconds = recovery_seconds = 0
    for item in records:
        by_status[_group_key(item["status"])] += 1
        by_category[_group_key(item["categoryId"])] += 1
        by_type[_group_key(item["deviceType"])] += 1
        by_device[_group_key(item["deviceId"])] += 1
        by_shutdown["true" if item["shutdown"] else "false"] += 1
        by_elapsed[_elapsed_group(item["elapsedSeconds"])] += 1
        by_recovery[_elapsed_group(item["recoverySeconds"])] += 1
        if item["elapsedSeconds"] is not None:
            elapsed_seconds += item["elapsedSeconds"]
        if item["recoverySeconds"] is not None:
            recovery_seconds += item["recoverySeconds"]
    total = sum(by_status.values())
    return dict(stationId=sid, total=total, open=total - by_status["archived"],
                byStatus=dict(by_status), byCategory=dict(by_category), byDeviceType=dict(by_type),
                byDevice=dict(by_device), byShutdown=by_shutdown, byElapsed=by_elapsed,
                averageElapsedSeconds=_average(elapsed_seconds, total - by_elapsed["unknown"]),
                byRecovery=by_recovery,
                averageRecoverySeconds=_average(recovery_seconds, total - by_recovery["unknown"]))


def _read_records(db, sid, tail, query, *, include_corrections=False):
    export = tail == ["stats", "export"]
    expected = None
    if export and "snapshot" in query:
        query = dict(query)
        values = query.pop("snapshot")
        check(len(values) == 1 and isinstance(values[0], str) and re.fullmatch(r"[0-9a-f]{64}", values[0]),
              400, "统计快照格式无效，请刷新后重新导出")
        expected = values[0]

    filters = _filters(query, _RECORD_FILTERS)
    if not tail:
        return list(_matching(db, sid, filters))
    if tail == ["stats"] and "month" not in filters:
        return _stats(sid, _matching(db, sid, filters))

    # 主服务已有读事务。直接调用时也让明细和分类共用一次读取，不提交调用方的事务。
    db.execute("SAVEPOINT defects_report")
    try:
        items = list(_matching(db, sid, filters))
        if not export or expected is not None:
            historical_results.attach_report(db, sid, items)
        stats = _stats(sid, items)
        if "month" in filters:
            stats["monthQualification"] = historical_results.month_qualification(filters["month"], items)
        if tail == ["stats"]:
            return stats
        catalog = categories.current(db, sid)
        removed = categories.removed(db, sid)
        if include_corrections:
            correctable = list(corrections.candidates(db, sid, items))
            withdrawable = withdrawals.candidates(db, sid, items, correctable)
    finally:
        db.execute("RELEASE defects_report")
    if not export or expected is not None:
        report = dict(stationId=sid, items=items, stats=stats, categories=catalog)
        if removed:
            report["removedCategories"] = removed
        # 同样数量和状态的工单仍可能换版。绑定完整结果与规范化查询，空集也区分站点和条件。
        report["snapshot"] = report_encoding.snapshot(report, filters=filters)
        if not export:
            # 能力标记不参与摘要，未使用新条件时仍能核对升级前的快照。
            report["supportsDescriptionFilter"] = True
            if include_corrections:
                report["correctableIds"] = correctable
                report["withdrawableIds"] = withdrawable
            return report
        check(expected == report["snapshot"], 409, "缺陷统计或筛选条件已变更，请刷新后重新导出")
    return stats_csv(stats, items, catalog + removed)


def handle(db, method, sid, tail, query, role, body):
    check(station_allowed(db, role, sid), 403, "无该站权限")
    if tail[:1] == ["categories"]:
        if method == "GET" and tail[1:] in ([], ["manage"]):
            return _categories(db, sid, query, len(tail) == 2)
        if method == "GET" and tail[1:] == ["removed"]:
            return categories.removed(db, sid, _filters(query, {"id"}).get("id"))
        if method == "GET" and len(tail) == 3 and tail[2] == "history":
            check(not query, 400, "分类历史不接受筛选项")
            return categories.history(db, sid, tail[1])
        if method == "POST" and len(tail) == 3 and tail[2] == "remove":
            check(not query, 400, "分类维护不接受查询参数")
            return categories.remove(db, sid, tail[1], role, body)
        if (method == "POST" and len(tail) == 1) or (method == "PUT" and len(tail) == 2):
            check(not query, 400, "分类维护不接受查询参数")
            return categories.save(db, sid, tail[1] if method == "PUT" else None, role, body)
        raise Problem(404, "分类资源不存在")
    if method == "GET":
        if tail == ["withdrawn"]:
            return withdrawals.listing(db, sid, _filters(query, {"id"}).get("id"))
        if tail in ([], ["stats"], ["stats", "report"], ["stats", "export"]):
            if tail == ["stats", "report"] and "includeCorrections" in query:
                check(role == "operator", 403, "仅运行员可查看可订正清单")
                query = dict(query)
                check(query.pop("includeCorrections") == ["1"], 400, "请核对订正清单选项")
                return _read_records(db, sid, tail, query, include_corrections=True)
            return _read_records(db, sid, tail, query)
        if len(tail) == 1:
            return _detail(db, sid, tail[0])
        if len(tail) == 2 and tail[1] == "history":
            return _detail(db, sid, tail[0])["history"]
        if len(tail) == 3 and tail[1] == "photos":
            check(not query, 400, "读取缺陷附图不接受查询参数")
            return photos.read(db, sid, tail[0], tail[2])
    if method == "POST":
        check(role != "manager", 403, "仅有查询权限")
        if not tail:
            check(role == "operator", 403, "无报缺权限")
            did = uuid4().hex
            _report(db, sid, body, did, now())
            return _detail(db, sid, did)
        if len(tail) == 2 and tail[1] == "actions":
            return _change(db, sid, tail[0], role, body)
    raise Problem(404, "资源不存在")
