"""电力云平台 · 本站缺陷知识库。样例为虚构案例，与缺陷工单分开存储。"""

import re
from datetime import date

from domain import station_allowed, STATIONS, Problem, check, devices, note, now, verify_version
from modules import defects
from modules.defects.timestamps import date_range_sql, elapsed, in_report_month_sql, local_time, matches_dates


# 仅用于演示，依次为设备序号、类别、位置、现象、处理结果、报缺及归档时间。
_EXAMPLES = {
    "S1": (
        (1, "INV-COMM", "方阵一区", "监测曲线出现空段，通信状态短时中断。",
         "补录缺失数据后，连续两个采集周期数据完整。", "06T08:15", "06T09:40"),
        (5, "BOX-DISPLAY", "箱变区", "仪表显示的功率值长时间未刷新。",
         "显示已恢复，复核同一时刻的两组读数一致。", "12T14:20", "12T17:30"),
        (7, "METEO-DATA", "观测区", "辐照度测量记录缺失，气温记录正常。",
         "缺失时段已标记，后续测量记录连续。", "21T16:00", "22T08:10"),
    ),
    "S2": (
        (2, "INV-TEMP", "方阵二区", "温度趋势在同一时段反复出现异常峰值。",
         "核对后样本恢复正常，后续趋势平稳。", "13T10:10", "13T11:25"),
        (8, "SVG-COMM", "补偿区", "无功补偿装置通信状态间歇异常。",
         "复核后通信状态稳定，监测数据已同步。", "24T09:30", "24T12:00"),
    ),
}


def initialize(db):
    db.execute("""
        CREATE TABLE IF NOT EXISTS knowledge_examples (
            stationId TEXT NOT NULL, id TEXT NOT NULL, deviceId TEXT, deviceType TEXT,
            deviceName TEXT, categoryId TEXT, categoryName TEXT, location TEXT,
            description TEXT, result TEXT, reportedAt TEXT, archivedAt TEXT,
            PRIMARY KEY (stationId, id))""")
    db.execute("""
        CREATE TABLE IF NOT EXISTS knowledge_shares (
            stationId TEXT NOT NULL, caseId TEXT NOT NULL,
            shared INTEGER NOT NULL CHECK (shared IN (0,1)),
            version INTEGER NOT NULL, changedAt TEXT NOT NULL,
            PRIMARY KEY (stationId, caseId))""")
    db.execute("""
        CREATE TABLE IF NOT EXISTS knowledge_share_history (
            stationId TEXT NOT NULL, caseId TEXT NOT NULL, version INTEGER NOT NULL,
            sourceVersion INTEGER, action TEXT NOT NULL, changedAt TEXT NOT NULL,
            role TEXT NOT NULL, note TEXT NOT NULL,
            PRIMARY KEY (stationId, caseId, version))""")
    categories = {c["id"]: c for c in defects.CATEGORIES}
    for station in STATIONS:
        sid = station["id"]
        equipment = {d["id"]: d for d in devices(sid)}
        for index, cid, location, description, result, start, end in _EXAMPLES.get(sid, ()):
            device = equipment[f"{sid}-D{index}"]
            category = categories[cid]
            case_id = "example-" + device["id"]
            reported = f"2026-11-{start}:00+08:00"
            archived = f"2026-11-{end}:00+08:00"
            db.execute("""
                INSERT INTO knowledge_examples VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
                ON CONFLICT(stationId,id) DO NOTHING""",
                (sid, case_id, device["id"], device["type"], device["name"], cid,
                 category["name"], location, "虚构样例 · " + description, result, reported, archived))
            db.execute("""
                INSERT INTO knowledge_shares VALUES (?,?,1,1,?)
                ON CONFLICT(stationId,caseId) DO NOTHING""", (sid, case_id, archived))


# 只使用同站、同版本的归档事件。旧库无发布快照，保留其已有共享状态。
_CASES = """
    WITH cases AS (
        SELECT r.stationId, r.id, r.deviceId, r.deviceType, r.deviceName, r.categoryId,
               r.categoryName, r.location, r.description, r.result, r.reportedAt,
               h.at AS archivedAt, 'defect' AS source, r.version AS sourceVersion,
               NULLIF(t.observedAt, '') AS discoveredAt,
               NULLIF(recovery.observedAt, '') AS recoveredAt
        FROM defects_records r
        JOIN defects_history h
          ON h.stationId=r.stationId AND h.defectId=r.id
         AND h.version=r.version AND h.action='archive' AND h.status='archived'
        LEFT JOIN {events} t
          ON t.stationId=r.stationId AND t.defectId=r.id AND t.version=1
        LEFT JOIN defects_history submitted
          ON submitted.stationId=h.stationId AND submitted.defectId=h.defectId
         AND submitted.version=h.version-1 AND submitted.version>1
         AND submitted.action='submit' AND submitted.status='submitted'
        LEFT JOIN {events} recovery
          ON recovery.stationId=submitted.stationId AND recovery.defectId=submitted.defectId
         AND recovery.version=submitted.version
        WHERE r.stationId=:sid AND r.status='archived' AND r.version>0
        UNION ALL
        SELECT stationId, id, deviceId, deviceType, deviceName, categoryId, categoryName,
               location, description, result, reportedAt, archivedAt, 'example', NULL, NULL, NULL
        FROM knowledge_examples WHERE stationId=:sid
    ), current_cases AS (
        SELECT c.*, COALESCE(s.version,0) AS version, s.changedAt,
               CASE WHEN a.sourceVersion IS NULL OR a.sourceVersion=c.sourceVersion
                    THEN COALESCE(s.shared,0) ELSE 0 END AS shared
        FROM cases c LEFT JOIN knowledge_shares s
          ON s.stationId=c.stationId AND s.caseId=c.id
        LEFT JOIN knowledge_share_history a
          ON a.stationId=s.stationId AND a.caseId=s.caseId AND a.version=s.version
    )
    SELECT c.* FROM current_cases c
"""


def _cases(db):
    # 旧库可能没有事件时间表。缺少最终提交的时间时，不向前查找被退回的记录。
    events = "defects_event_times"
    if not db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (events,)).fetchone():
        events = "(SELECT NULL AS stationId, NULL AS defectId, NULL AS version, NULL AS observedAt WHERE 0)"
    return _CASES.format(events=events)


def _categories(db, sid, role, query, management):
    check("includeVersion" not in query, 400, "筛选项无效")
    if management:
        try:
            return defects.handle(db, "GET", sid, ["categories", "manage"], query, role, {})
        except Problem as exc:
            if exc.status != 404:
                raise
    # 旧版只有可报缺类别，没有类别版本。
    choices = defects.handle(db, "GET", sid, ["categories"], query, role, {})
    return [dict(c, enabled=True) for c in choices]


def _catalog(db, sid, role):
    return {(c["id"], c["deviceType"]): c for c in _categories(db, sid, role, {}, True)}


def _case(row, catalog):
    # 保留工单当时的类别名称。时限只与本站当前类别对照，不倒推历史考核。
    category = catalog.get((row["categoryId"], row["deviceType"]), {})
    limit = category.get("limitHours")
    duration = elapsed(row["reportedAt"], row["archivedAt"])
    recovery = elapsed(row["discoveredAt"], row["recoveredAt"])
    comparison = None
    if duration is not None and limit is not None:
        comparison = "over" if duration > limit * 3600 else "within"
    return dict(row, shared=bool(row["shared"]), elapsedSeconds=duration, recoverySeconds=recovery,
                currentCategoryName=category.get("name"), categoryVersion=category.get("version"),
                categoryEnabled=category.get("enabled"), limitHours=limit, limitStatus=comparison)


def _filters(filters, management, *, native=False):
    allowed = {"deviceType", "categoryId", "location", "keyword", "month"}
    if management:
        allowed.update(("shared", "discoveredFrom", "discoveredTo"))
    check(isinstance(filters, dict) and filters.keys() <= allowed, 400, "筛选项无效")
    args = {}
    clauses = []
    for key, value in filters.items():
        if key == "location" and value == "":
            clauses.append("COALESCE(c.location,'')=''")
            continue
        check(isinstance(value, str) and value.strip(), 400, "筛选值无效")
        args[key] = value.strip()
    for key in ("deviceType", "categoryId", "location"):
        if key in args:
            clauses.append(f"c.{key}=:{key}")
    if "keyword" in args:
        fields = ("deviceName", "deviceType", "categoryName", "description", "location", "result")
        clauses.append("(" + " OR ".join(
            f"instr(lower(c.{field}),lower(:keyword))>0" for field in fields) + ")")
    if "month" in args:
        check(re.fullmatch(r"[1-9][0-9]{3}-(0[1-9]|1[0-2])", args["month"]), 400, "报缺月份无效")
        if not native:
            clauses.append(in_report_month_sql("c.reportedAt"))
    for key in ("discoveredFrom", "discoveredTo"):
        if key in args:
            try:
                check(date.fromisoformat(args[key]).isoformat() == args[key], 400, "发现日期无效")
            except ValueError:
                raise Problem(400, "发现日期无效") from None
    if "discoveredFrom" in args and "discoveredTo" in args:
        check(args["discoveredFrom"] <= args["discoveredTo"], 400, "发现开始日期不能晚于结束日期")
    if not native:
        clauses.extend(date_range_sql("c.discoveredAt", args, "discoveredFrom", "discoveredTo"))
    if not management:
        clauses.append("c.shared=1")
    elif "shared" in args:
        check(args["shared"] in ("true", "false"), 400, "共享状态无效")
        args["shared"] = int(args["shared"] == "true")
        clauses.append("c.shared=:shared")
    return clauses, args


def _checked_cases(db, sid, rows, catalog, args):
    if getattr(db, "native", False):
        rows = (row for row in rows if matches_dates(row, args))
    for row in defects.checked_survey_rows(db, sid, rows, source="defect"):
        yield _case(row, catalog)


def _archive_key(case):
    stamp = local_time(case["archivedAt"])
    return stamp.isoformat(timespec="microseconds") if stamp else ""


def _read(db, sid, role, management, case_id, query):
    check(case_id is None or not query, 400, "详情不接受筛选项")
    for values in query.values():
        check(len(values) == 1 and values[0].strip(), 400, "筛选值为空或重复")
    clauses, args = _filters({key: values[0] for key, values in query.items()}, management, native=getattr(db, "native", False))
    args["sid"] = sid
    if case_id is not None:
        clauses.append("c.id=:id")
        args["id"] = case_id
    where = " WHERE " + " AND ".join(clauses) if clauses else ""
    catalog = _catalog(db, sid, role)
    rows = db.execute(_cases(db) + where + " ORDER BY c.id", args)
    cases = _checked_cases(db, sid, rows, catalog, args)
    if case_id is not None:
        case = next(cases, None)
        check(case, 404, "案例不存在")
        return case
    # 相同时刻沿用编号升序。历史原文可能带不同的时区和小数位数。
    return sorted(cases, key=_archive_key, reverse=True)


def _preview(db, sid, role, body):
    check(body.keys() <= {"shared", "items", "note", "filters"} and type(body.get("shared")) is bool)
    items = body.get("items")
    check(isinstance(items, list) and 1 <= len(items) <= 100, 400, "每次请选择 1 至 100 条记录")
    refs = {}
    for item in items:
        check(isinstance(item, dict) and {"id", "version"} <= item.keys()
              <= {"id", "version", "sourceVersion", "categoryVersion"})
        case_id = item["id"]
        check(isinstance(case_id, str) and case_id.strip() and case_id not in refs,
              400, "案例编号为空或重复")
        refs[case_id] = item

    clauses, args = _filters(body.get("filters", {}), True, native=getattr(db, "native", False))
    ids = {f"id{i}": key for i, key in enumerate(refs)}
    clauses.append("c.id IN (" + ",".join(":" + key for key in ids) + ")")
    rows = db.execute(_cases(db) + " WHERE " + " AND ".join(clauses), dict(args, **ids, sid=sid))
    catalog = _catalog(db, sid, role)
    current = {case["id"]: case for case in _checked_cases(db, sid, rows, catalog, args)}
    for case_id, ref in refs.items():
        if case_id not in current:
            exists = db.execute("""SELECT 1 FROM defects_records WHERE stationId=? AND id=?
                                   UNION ALL SELECT 1 FROM knowledge_examples WHERE stationId=? AND id=?""",
                                (sid, case_id, sid, case_id)).fetchone()
            check(exists, 404, "本站找不到该案例")
            check(not body.get("filters"), 409, "案例已不在当前筛选结果中，请刷新后重新选择")
            raise Problem(409, "未找到匹配当前版本的归档记录，请刷新")
        case = current[case_id]
        verify_version(ref, case["version"])
        for field, label in (("sourceVersion", "来源工单"), ("categoryVersion", "故障类别")):
            if field in ref:
                value = ref[field]
                check(value is None or type(value) is int, 400, label + "版本无效")
                check(value == case[field], 409, label + "已变更，请刷新后重新预览")
        check(case["shared"] != body["shared"], 409, "共享状态未改变，请刷新")
    return dict(stationId=sid, shared=body["shared"], note=note(body, required=False),
                items=[current[key] for key in refs])


def _share(db, sid, role, body):
    # 在主服务的写事务中重新校验整批版本，预览本身不写库。
    preview = _preview(db, sid, role, body)
    target, at = preview["shared"], now()
    result = []
    for item in preview["items"]:
        case_id, version = item["id"], item["version"] + 1
        change = db.execute("""
            INSERT INTO knowledge_shares VALUES (?,?,?,?,?)
            ON CONFLICT(stationId,caseId) DO NOTHING""", (sid, case_id, target, version, at))
        if not change.rowcount:
            change = db.execute("""UPDATE knowledge_shares SET shared=?, version=?, changedAt=?
                WHERE stationId=? AND caseId=? AND version=?""", (target, version, at, sid, case_id, version - 1))
        check(change.rowcount == 1, 409, "共享记录已变更，请刷新")
        db.execute("""
            INSERT INTO knowledge_share_history
                (stationId,caseId,version,sourceVersion,action,changedAt,role,note)
            VALUES (?,?,?,?,?,?,?,?)""",
            (sid, case_id, version, item["sourceVersion"], "share" if target else "withdraw",
             at, role, preview["note"]))
        result.append(dict(id=case_id, version=version))
    return dict(stationId=sid, shared=target, changedAt=at, items=result)


def _history(db, sid, case_id):
    exists = db.execute(_cases(db) + " WHERE c.id=:id", dict(sid=sid, id=case_id)).fetchone()
    check(exists, 404, "本站找不到该案例")
    return [dict(row) for row in db.execute("""
        SELECT version,sourceVersion,action,changedAt,role,note FROM knowledge_share_history
        WHERE stationId=? AND caseId=? ORDER BY version DESC""", (sid, case_id))]


def handle(db, method, sid, tail, query, role, body):
    check(station_allowed(db, role, sid), 403, "无该站权限")
    if method == "GET":
        if tail in (["categories"], ["categories", "manage"]):
            return _categories(db, sid, role, query, len(tail) == 2)
        management = tail[:1] == ["shares"]
        rest = tail[1:] if management else tail
        if management and len(rest) == 2 and rest[1] == "history":
            check(not query, 400, "共享历史不接受查询参数")
            return _history(db, sid, rest[0])
        if len(rest) <= 1:
            return _read(db, sid, role, management, rest[0] if rest else None, query)
    if method == "POST" and tail in (["shares"], ["shares", "preview"]):
        check(role == "operator", 403, "仅运行员可管理共享")
        check(not query, 400, "共享操作不接受查询参数")
        if len(tail) == 2:
            return _preview(db, sid, role, body)
        return _share(db, sid, role, body)
    raise Problem(404, "资源不存在")
