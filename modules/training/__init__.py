"""电力云平台 · 分站安全培训与持证台账。所有样例均为虚构。"""
import calendar
import csv
import hashlib
import io
import json
import re
from collections import defaultdict
from datetime import date, timedelta
from uuid import uuid4

from domain import Problem, station_allowed, STATIONS, check, now, report_snapshot, verify_version
from . import pdfs, photos, termination
from .materials import WORK_STATUS, materials


RECORD = ("date", "project", "title", "owner", "content", "attendees", "assessment")
# 原件追加也会递增版本，取该版本之前（含本版）最后一次手工登记的进度。
RECORD_ROWS = """SELECT r.*, (SELECT h.workStatus FROM training_work_history h
    WHERE h.stationId=r.stationId AND h.recordId=r.id AND h.version<=r.version
    ORDER BY h.version DESC LIMIT 1) AS workStatus,
    t.version AS terminationVersion, t.beforeVersion, t.at AS terminatedAt,
    t.role AS terminationRole, t.reason AS terminationReason
    FROM training_records r LEFT JOIN training_terminations t
    ON t.stationId=r.stationId AND t.recordId=r.id """
CERTIFICATE = ("personId", "person", "department", "project", "category", "number", "reviewDate")
FIELDS = {"records": RECORD, "certificates": CERTIFICATE}
STATUS = {"valid": "有效", "due": "即将到期", "expired": "已过期"}
RECORD_QUERY = {"month", "dateFrom", "dateTo", "project", "projectExact", "titleExact", "title", "content", "keyword"}
CERT_QUERY = {"asOf", "person", "personId", "department", "project", "category", "status",
              "reviewFrom", "reviewTo", "urgent", "snapshot"}
GROUPS = {"category": ("category",), "department": ("department",),
          "person": ("personId", "person", "department", "project")}
ACTIVE = """NOT EXISTS (SELECT 1 FROM training_certificate_history h
            WHERE h.stationId=c.stationId AND h.certificateId=c.id AND h.action='void')"""


def initialize(db):
    db.execute("""CREATE TABLE IF NOT EXISTS training_records (
        stationId TEXT NOT NULL, id TEXT NOT NULL, version INTEGER NOT NULL, updatedAt TEXT NOT NULL,
        date TEXT NOT NULL, project TEXT NOT NULL, title TEXT NOT NULL, owner TEXT NOT NULL,
        content TEXT NOT NULL, attendees INTEGER NOT NULL, assessment TEXT NOT NULL,
        PRIMARY KEY(stationId, id))""")
    db.execute("""CREATE TABLE IF NOT EXISTS training_work_history (
        stationId TEXT NOT NULL, recordId TEXT NOT NULL, version INTEGER NOT NULL,
        workStatus TEXT NOT NULL, at TEXT NOT NULL, role TEXT NOT NULL,
        PRIMARY KEY(stationId, recordId, version),
        FOREIGN KEY(stationId, recordId) REFERENCES training_records(stationId, id))""")
    photos.initialize(db)
    pdfs.initialize(db)
    termination.initialize(db)
    db.execute("""CREATE TABLE IF NOT EXISTS training_certificates (
        stationId TEXT NOT NULL, id TEXT NOT NULL, version INTEGER NOT NULL, updatedAt TEXT NOT NULL,
        personId TEXT NOT NULL, person TEXT NOT NULL, department TEXT NOT NULL, project TEXT NOT NULL,
        category TEXT NOT NULL, number TEXT NOT NULL, reviewDate TEXT NOT NULL,
        PRIMARY KEY(stationId, id), UNIQUE(stationId, number))""")
    db.execute("""CREATE TABLE IF NOT EXISTS training_certificate_history (
        stationId TEXT NOT NULL, certificateId TEXT NOT NULL, version INTEGER NOT NULL,
        action TEXT NOT NULL, at TEXT NOT NULL, role TEXT, reason TEXT NOT NULL, fields TEXT NOT NULL,
        PRIMARY KEY(stationId, certificateId, version))""")
    at = now()
    today = date.fromisoformat(at[:10])
    for station in STATIONS:
        sid = station["id"]
        project = "示例一部（虚构）" if sid == "S1" else "示例二部（虚构）"
        for month in (10, 11, 12):
            for day, title, content, count, result in (
                (6, "班组安全交流", "分组讨论虚构交接记录，整理待确认问题与反馈。", 12, "已完成分组回顾。"),
                (18, "台账填报练习", "辨认样例档案中的必填项，对比两份虚构表单的差异。", 8, ""),
                (26, "月度案例研讨", "计划回顾本月培训，汇总下一期讨论主题。", 0, ""),
            ):
                day_text = f"2026-{month}-{day:02d}"
                db.execute("INSERT INTO training_records VALUES (?,?,1,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING",
                           (sid, f"{sid}-T{month}{day:02d}", at, day_text, project, title + "（虚构）",
                            "讲师甲（虚构）", content, count, result))
        # 首次建库确定复审日。重启不移动日期，也不覆盖已编辑的样例。
        for i, (code, name, dept, category, days) in enumerate((
            ("01", "学员甲", "运行部", "电工证", 6),
            ("01", "学员甲", "运行部", "安全员证", 90),
            ("02", "学员乙", "检修部", "电工证", 23),
            ("03", "学员丙", "检修部", "高处作业证", -2),
            ("04", "学员丁", "运行部", "高处作业证", 120),
        ), 1):
            review = (today + timedelta(days=days)).isoformat()
            db.execute("INSERT INTO training_certificates VALUES (?,?,1,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING",
                       (sid, f"{sid}-C{i}", at, sid + "-" + code, name + "（虚构）", dept,
                        project, category, f"DEMO-{sid}-{i:03d}", review))


def _text(value, limit=60, required=True, multiline=False):
    check(isinstance(value, str) and len(value) <= limit, 400, f"文本长度不能超过 {limit} 个字符")
    check(not re.search(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\ud800-\udfff\ufffe\uffff]", value)
          and (multiline or not re.search(r"[\t\r\n]", value)), 400, "文本含无效字符")
    check(not required or value.strip(), 400, "请完整填写必填项")
    return value.strip()


def _day(value):
    check(isinstance(value, str) and re.fullmatch(r"[1-9][0-9]{3}-[0-9]{2}-[0-9]{2}", value),
          400, "日期格式应为 YYYY-MM-DD")
    try:
        date.fromisoformat(value)
    except ValueError:
        raise Problem(400, "日期不存在") from None
    return value


def _params(query, allowed):
    check(query.keys() <= allowed, 400, "不支持该筛选条件")
    params = {}
    for key, values in query.items():
        check(isinstance(values, list) and len(values) == 1, 400, "筛选条件不能重复")
        params[key] = _text(values[0], 100)
    return params


def _record_fields(body):
    count = body.get("attendees")
    check(type(count) is int and 0 <= count <= 9999, 400, "签到人数应为 0 至 9999 的整数")
    result = _text(body.get("assessment", ""), 500, False, True)
    check(count or not result, 400, "完成签到后才能填写评估")
    return dict(date=_day(body.get("date")), project=_text(body.get("project")),
                title=_text(body.get("title"), 100), owner=_text(body.get("owner")),
                content=_text(body.get("content"), 2000, multiline=True),
                attendees=count, assessment=result)


def _certificate_fields(db, sid, ident, body):
    data = {key: _text(body.get(key)) for key in CERTIFICATE}
    _day(data["reviewDate"])
    for key in ("personId", "number"):
        check(re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9._-]{0,59}", data[key]),
              400, "编号需以字母或数字开头，可包含点、短横线、下划线")
        data[key] = data[key].upper()
    duplicate = db.execute(
        "SELECT 1 FROM training_certificates WHERE stationId=? AND number=? AND id<>?",
        (sid, data["number"], ident)).fetchone()
    check(not duplicate, 400, "本站已有此证件编号")
    other = db.execute(
        "SELECT person,department,project FROM training_certificates c "
        f"WHERE stationId=? AND personId=? AND id<>? AND {ACTIVE}", (sid, data["personId"], ident)).fetchone()
    if other:
        check(all(data[key] == other[key] for key in other.keys()), 400,
              "该人员编号已有其他证件，请核对姓名、部门和项目部")
    return data


def _describe(kind, row, as_of):
    item = dict(row)
    if kind == "records":
        item["status"] = "evaluated" if item["assessment"] else ("held" if item["attendees"] else "planned")
        termination.describe(item)
    else:
        days = (date.fromisoformat(item["reviewDate"]) - date.fromisoformat(as_of)).days
        item.update(asOf=as_of, daysToReview=days, urgent=0 <= days <= 7,
                    status="expired" if days < 0 else ("due" if days <= 30 else "valid"))
    return item


def _get(db, sid, kind, ident, as_of):
    source = RECORD_ROWS if kind == "records" else "SELECT * FROM training_certificates r "
    row = db.execute(source + "WHERE r.stationId=? AND r.id=?", (sid, ident)).fetchone()
    check(row, 404, "本站无此记录")
    item = _describe(kind, row, as_of)
    if kind == "certificates":
        event = db.execute("SELECT reason FROM training_certificate_history "
                           "WHERE stationId=? AND certificateId=? AND action='void'", (sid, ident)).fetchone()
        if event:
            item.update(status="voided", urgent=False, daysToReview=None, voidReason=event["reason"])
    return item


def _evidence(db, item, originals=True):
    detail = dict(item, photoUploads=not item["terminated"],
                  photos=photos.references(db, item["stationId"], item["id"]))
    if item["workStatus"]:
        history = db.execute("SELECT version, workStatus, at, role FROM training_work_history "
                             "WHERE stationId=? AND recordId=? AND version<=? ORDER BY version DESC",
                             (item["stationId"], item["id"], item["version"]))
        detail["workHistory"] = [dict(row) for row in history]
    if originals or item["terminated"]:
        detail["pdfs"] = pdfs.references(db, item["stationId"], item["id"])
    if item["terminated"]:
        event = item["termination"]
        row = db.execute("""SELECT snapshot FROM training_terminations
            WHERE stationId=? AND recordId=? AND version=?""",
            (item["stationId"], item["id"], event["version"])).fetchone()
        saved = termination.original(_source(detail), event, row["snapshot"]) if row and item["workStatus"] else None
        detail["termination"] = dict(event, snapshot=saved)
    return detail


def _source(detail):
    return {key: detail[key] for key in ("stationId", "id", "version", "updatedAt", *RECORD,
                                         "status", "workStatus", "workHistory", "photos", "pdfs")}


def _termination_source(db, detail):
    """只据完整原件详情判断。旧记录缺进度或操作依据时仍可照常查阅。"""
    if (detail["terminated"] or detail["workStatus"] != "processing" or "pdfs" not in detail
            or "activity_records" not in db.tables()):
        return None
    try:
        fields = _record_fields(detail)
    except Problem:
        return None
    if any(detail[key] != value for key, value in fields.items()):
        return None
    actions = db.execute("""SELECT version,action FROM activity_records
        WHERE stationId=? AND resource='training' AND subjectId=? ORDER BY id""",
        (detail["stationId"], detail["id"])).fetchall()
    source = _source(detail)
    return source if termination.matches(source, actions) else None


def _detail(db, item, originals=False):
    detail = _evidence(db, item, originals)
    detail["attachments"] = materials(item)
    return detail


def _event(item, action, role=None, reason=""):
    return dict(stationId=item["stationId"], certificateId=item["id"], version=item["version"],
                action=action, at=item["updatedAt"], role=role, reason=reason,
                fields={key: item[key] for key in CERTIFICATE})


def _log(db, event):
    # 首次变更时只保留旧库可证实的当前版本，不补造早期操作。
    statement = """INSERT INTO training_certificate_history
                   VALUES (:stationId,:certificateId,:version,:action,:at,:role,:reason,:fields)"""
    if event["action"] == "baseline":
        statement += " ON CONFLICT(stationId,certificateId,version) DO NOTHING"
    db.execute(statement,
               {**event, "fields": json.dumps(event["fields"], ensure_ascii=False)})


def _history(db, sid, ident=None):
    if ident is None:
        rows = db.execute("SELECT * FROM training_certificate_history WHERE stationId=? AND action='void' "
                          "ORDER BY at DESC,certificateId", (sid,))
    else:
        item = _get(db, sid, "certificates", ident, now()[:10])
        rows = db.execute("SELECT * FROM training_certificate_history WHERE stationId=? AND certificateId=? "
                          "ORDER BY version DESC", (sid, ident))
    events = [{**dict(row), "fields": json.loads(row["fields"])} for row in rows]
    if ident is not None and not events:
        return [_event(item, "baseline")]
    return events


def _current(db, sid, kind, ident, as_of, body):
    item = _get(db, sid, kind, ident, as_of)
    verify_version(body, item["version"])
    if kind == "records":
        termination.require_open(item)
    check(item["status"] != "voided", 409, "证件已作废，请刷新查看历史")
    return item


def _terminate(db, sid, ident, body, role):
    check(body.keys() == {"version", "sourceDigest", "confirm", "reason"} and body["confirm"] is True,
          400, "请确认终止本场培训后续填报并填写原因")
    reason = _text(body["reason"], 240, multiline=True)
    digest = body["sourceDigest"]
    check(isinstance(digest, str) and re.fullmatch("[0-9a-f]{64}", digest), 400, "请提供本场培训原件详情的核对摘要")
    at = now()
    current = _current(db, sid, "records", ident, at[:10], body)
    source = _termination_source(db, _evidence(db, current))
    check(source is not None, 409, "仅可终止进度明确为处理中且资料、履历和原件可核的培训")
    check(report_snapshot(source) == digest, 409, "培训资料或原件已变化，请刷新后重新核对")

    # 普通编辑和原件追加共用培训版本。只推进版本与时间，原进度、签到和评估留在原号。
    version = current["version"]
    changed = db.execute("""UPDATE training_records SET version=version+1,updatedAt=?
        WHERE stationId=? AND id=? AND version=?""", (at, sid, ident, version))
    check(changed.rowcount == 1, 409, "培训记录已变更，请刷新后重新核对")
    db.execute("""INSERT INTO training_terminations
        (stationId,recordId,beforeVersion,version,role,at,reason,snapshot)
        VALUES(?,?,?,?,?,?,?,?)""", (sid, ident, version, version + 1, role, at, reason,
                                    json.dumps(source, ensure_ascii=False)))
    saved = _evidence(db, _get(db, sid, "records", ident, at[:10]))
    return termination.receipt(saved, source, at, reason)


def _void(db, sid, ident, body, role):
    check(body.keys() == {"version", "confirm", "reason"} and body["confirm"] is True,
          400, "请确认作废并填写原因")
    reason = _text(body["reason"], 240, multiline=True)
    at = now()
    current = _current(db, sid, "certificates", ident, at[:10], body)
    result = db.execute("UPDATE training_certificates SET version=version+1,updatedAt=? "
                        "WHERE stationId=? AND id=? AND version=?", (at, sid, ident, current["version"]))
    check(result.rowcount == 1, 409, "记录已变更，请刷新")
    _log(db, _event(current, "baseline"))
    updated = dict(current, version=current["version"] + 1, updatedAt=at)
    _log(db, _event(updated, "void", role, reason))
    return _get(db, sid, "certificates", ident, at[:10])


def _save(db, sid, kind, ident, body, role):
    at = now()
    fields = FIELDS[kind]
    allowed = set(fields) | ({"version"} if ident else set())
    if kind == "records":
        allowed.add("workStatus")
    check(body.keys() <= allowed, 400, "存在不可写字段")
    progress = body.get("workStatus")
    if "workStatus" in body:
        check(isinstance(progress, str) and progress in WORK_STATUS, 400, "工作进度须选择处理中或已完成")
    current = _current(db, sid, kind, ident, at[:10], body) if ident else None
    data = _record_fields(body) if kind == "records" else _certificate_fields(db, sid, ident or "", body)
    values = [data[key] for key in fields]
    # 表名与列名仅取自 FIELDS。外层请求事务持有写锁。
    if ident:
        assignments = ", ".join(f"{key}=?" for key in fields)
        result = db.execute(f"UPDATE training_{kind} SET {assignments},updatedAt=?,version=version+1 "
                            "WHERE stationId=? AND id=? AND version=?",
                            (*values, at, sid, ident, body["version"]))
        check(result.rowcount == 1, 409, "记录已变更，请刷新")
    else:
        ident = uuid4().hex
        marks = ",".join("?" for _ in fields)
        db.execute(f"INSERT INTO training_{kind}(stationId,id,version,updatedAt,{','.join(fields)}) "
                   f"VALUES(?,?,1,?,{marks})", (sid, ident, at, *values))
    if progress and (not current or current["workStatus"] != progress):
        version = current["version"] + 1 if current else 1
        db.execute("INSERT INTO training_work_history(stationId,recordId,version,workStatus,at,role) "
                   "VALUES (?,?,?,?,?,?)", (sid, ident, version, progress, at, role))
    saved = _get(db, sid, kind, ident, at[:10])
    if kind == "certificates":
        if current:
            _log(db, _event(current, "baseline"))
        _log(db, _event(saved, "update" if current else "create", role))
    return saved


def _record_period(params):
    if "dateFrom" in params or "dateTo" in params:
        check("month" not in params, 400, "请选择月份或培训日期范围")
        start = _day(params.get("dateFrom", "1000-01-01"))
        end = _day(params.get("dateTo", "9999-12-31"))
        check(start <= end, 400, "培训起始日期不能晚于结束日期")
        return start, end, dict(month=None, dateFrom=params.get("dateFrom"), dateTo=params.get("dateTo"))
    month = params.get("month", "2026-11")
    start = _day(month + "-01")
    last = calendar.monthrange(int(month[:4]), int(month[5:]))[1]
    return start, f"{month}-{last}", dict(month=month)


def _records(db, sid, query, export=False):
    params = _params(query, RECORD_QUERY | {"snapshot", "includeProgress"} if export else RECORD_QUERY)
    progress = params.pop("includeProgress", None)
    check(progress in (None, "1"), 400, "导出工作进度请使用 includeProgress=1")
    requested = params.pop("snapshot", None)
    start, end, period = _record_period(params)
    exact = params.get("projectExact")
    check(exact is None or "project" not in params, 400, "项目部全称和项目部关键词只能选择一种")
    check(exact is None or len(exact) <= 60, 400, "项目部全称不能超过 60 字")
    keyword = params.get("keyword", "").casefold()
    project = params.get("project", "").casefold()
    fields = {k: params[k].casefold() for k in ("title", "content") if k in params}
    rows = db.execute(RECORD_ROWS + "WHERE r.stationId=? AND r.date BETWEEN ? AND ? "
                      "ORDER BY r.date DESC,r.id", (sid, start, end))
    projects, titles, items = set(), set(), []
    for row in rows:
        projects.add(row["project"])
        if exact is not None and row["project"] != exact:
            continue
        if project and project not in row["project"].casefold():
            continue
        # 培训项目候选仅受本站、培训日期和项目部约束，选中后仍能改选同范围的其他项目。
        titles.add(row["title"])
        if "titleExact" in params and row["title"] != params["titleExact"]:
            continue
        if any(value not in row[key].casefold() for key, value in fields.items()):
            continue
        if keyword and not any(keyword in row[key].casefold() for key in ("title", "owner", "content")):
            continue
        items.append(_describe("records", row, None))
    versions = [(r["id"], r["version"], r["termination"]) if r["terminated"]
                else (r["id"], r["version"]) for r in items]
    source = json.dumps([sid, {**params, **period}, versions], sort_keys=True)
    snapshot = hashlib.sha256(source.encode()).hexdigest()
    check(requested is None or requested == snapshot, 409, "培训记录或筛选条件已变更，请刷新后重试")
    if export:
        label = period["month"] or f"{period['dateFrom'] or 'start'}_{period['dateTo'] or 'end'}"
        return _records_csv(sid, label, items, progress == "1")
    return dict(stationId=sid, **period, projects=sorted(projects), titles=sorted(titles), snapshot=snapshot,
                workStatuses=WORK_STATUS, records=items, **_record_totals(items))


def _record_totals(items):
    return dict(attendees=sum(item["attendees"] for item in items),
                attendedCount=sum(item["attendees"] > 0 for item in items),
                terminatedCount=sum(item["terminated"] for item in items),
                completedCount=sum(not item["terminated"] and item["workStatus"] == "completed" for item in items))


def _totals(items):
    return dict(total=len(items), people=len({c["personId"] for c in items}),
                urgent=sum(c["urgent"] for c in items),
                **{key: sum(c["status"] == key for c in items) for key in STATUS})


def _groups(items, *keys):
    groups = defaultdict(list)
    for item in items:
        groups[tuple(item[key] for key in keys)].append(item)
    return [{**dict(zip(keys, key)), **_totals(group)} for key, group in sorted(groups.items())]


def _certificates(db, sid, query, export):
    params = _params(query, CERT_QUERY | {"groupBy", "includeScope"} if export else CERT_QUERY)
    as_of = _day(params.get("asOf", now()[:10]))
    start = _day(params.get("reviewFrom", "1000-01-01"))
    end = _day(params.get("reviewTo", "9999-12-31"))
    check(start <= end, 400, "复审起始日期不能晚于结束日期")
    check("status" not in params or params["status"] in STATUS, 400, "复审状态无效")
    check("urgent" not in params or params["urgent"] == "1", 400, "紧急复审筛选无效")
    check("groupBy" not in params or params["groupBy"] in GROUPS, 400, "统计分组无效")
    if "includeScope" in params:
        check("groupBy" in params and query["includeScope"] == ["1"], 400, "仅分组导出可指定 includeScope=1")
    # 统计、下钻和导出可锁定相同站点、日期及台账版本集合，避免静默导出变更后的数据。
    versions = db.execute("SELECT id,version FROM training_certificates WHERE stationId=? ORDER BY id", (sid,))
    source = json.dumps([sid, as_of, [tuple(row) for row in versions]])
    snapshot = hashlib.sha256(source.encode()).hexdigest()
    check(params.get("snapshot", snapshot) == snapshot, 409, "本站证件已变更，请刷新后重试")
    person = params.get("person", "").casefold()
    rows = db.execute("SELECT * FROM training_certificates c WHERE stationId=? "
                      f"AND reviewDate BETWEEN ? AND ? AND {ACTIVE} ORDER BY reviewDate,number", (sid, start, end))
    items = []
    for row in rows:
        item = _describe("certificates", row, as_of)
        if any(key in params and params[key] != item[key]
               for key in ("department", "project", "category", "status", "personId")):
            continue
        if "urgent" in params and not item["urgent"]:
            continue
        if person in item["person"].casefold() or person in item["personId"].casefold():
            items.append(item)
    if export:
        if "groupBy" in params:
            return _summary_csv(sid, as_of, items, params)
        return _csv(sid, as_of, items)
    options = db.execute("SELECT DISTINCT department,project,category FROM training_certificates c "
                         f"WHERE stationId=? AND {ACTIVE}", (sid,)).fetchall()
    filters = {key: sorted({row[key] for row in options}) for key in ("department", "project", "category")}
    return dict(stationId=sid, asOf=as_of, snapshot=snapshot, certificates=items, filters=filters,
                summary=_totals(items), **{"by" + key.title(): _groups(items, *fields)
                                           for key, fields in GROUPS.items()})


def _safe(value):
    if value.lstrip("\ufeff ").startswith(("=", "+", "-", "@", "＝", "＋", "－", "＠")):
        return "'" + value
    return value


def _records_csv(sid, period, items, include_progress=False):
    output = io.StringIO(newline="")
    writer = csv.writer(output)
    stages = {"planned": "待签到", "held": "待评估", "evaluated": "已评估"}
    # 未命中终止场次时保留原有两种列布局。
    extra = ["填报终止", "终止前版本", "终止时间", "办理岗位", "终止原因"] if any(
        item["terminated"] for item in items) else []
    writer.writerow(["电站（虚构样例）", "培训日期", "培训项目", "培训内容", "项目部", "负责人",
                     "签到人数", "签到与评估阶段" if include_progress else "状态", "效果评估",
                     *(["工作进度"] if include_progress else []), "记录编号", "版本", "更新时间", *extra])
    for item in items:
        event = item["termination"]
        facts = (["已终止", event["beforeVersion"], event["at"], _safe(event["role"]), _safe(event["reason"])]
                 if event else [""] * len(extra))
        writer.writerow([sid, item["date"], *(_safe(item[k]) for k in ("title", "content", "project", "owner")),
                         item["attendees"], stages[item["status"]], _safe(item["assessment"]),
                         *([WORK_STATUS.get(item["workStatus"], "未登记")] if include_progress else []),
                         item["id"], item["version"], item["updatedAt"], *facts])
    return f"{sid}-training-{period}.csv", "text/csv", "\ufeff" + output.getvalue()


def _certificate_scope(params):
    parts = []
    for key, label in (("project", "项目部"), ("department", "部门"), ("category", "证件类别")):
        if key in params:
            value = params[key].replace("『", "『『").replace("』", "』』")
            parts.append(f"{label}『{value}』")
    if "status" in params:
        parts.append(f"复审状态『{STATUS[params['status']]}』")
    if "urgent" in params:
        parts.append("7天内复审")
    if "reviewFrom" in params or "reviewTo" in params:
        start = f"自 {params['reviewFrom']}" if "reviewFrom" in params else ""
        end = f"至 {params['reviewTo']}" if "reviewTo" in params else ""
        parts.append("复审日" + " ".join(filter(None, (start, end))))
    if "person" in params:
        parts.append("人员关键词已筛选")
    if "personId" in params:
        parts.append("人员编号已筛选")
    return "、".join(parts) or "本站全部在册"


def _summary_csv(sid, as_of, items, params):
    output = io.StringIO(newline="")
    writer = csv.writer(output)
    group = params["groupBy"]
    scope = [_safe(_certificate_scope(params))] if "includeScope" in params else []
    keys = GROUPS[group]
    labels = {"category": "证件类别", "department": "部门", "project": "项目部",
              "personId": "人员编号", "person": "姓名"}
    writer.writerow(["电站（虚构样例）", "统计日期", *(labels[k] for k in keys),
                     *(["筛选范围"] if scope else []), "证件占比", "人数",
                     "证件数", "有效", "即将到期", "其中7天内", "已过期"])
    total = _totals(items)
    columns = ("people", "total", "valid", "due", "urgent", "expired")
    for row in _groups(items, *keys):
        tenths = (row["total"] * 2000 + total["total"]) // (2 * total["total"])
        writer.writerow([sid, as_of, *(_safe(row[k]) for k in keys), *scope, f'{tenths / 10:.1f}%',
                         *(row[k] for k in columns)])
    if items:
        writer.writerow([sid, as_of, "合计", *([""] * (len(keys) - 1)), *scope, "100%", *(total[k] for k in columns)])
    return f"{sid}-certificates-{group}-{as_of}.csv", "text/csv", "\ufeff" + output.getvalue()


def _csv(sid, as_of, items):
    output = io.StringIO(newline="")
    writer = csv.writer(output)
    writer.writerow(["电站（虚构样例）", "人员编号", "姓名", "部门", "项目部", "证件类别", "证件编号",
                     "复审日期", "统计日期", "剩余天数", "状态", "7天内复审"])
    for item in items:
        safe = [_safe(item[key]) for key in CERTIFICATE]
        writer.writerow([sid, *safe, as_of, item["daysToReview"], STATUS[item["status"]],
                         "是" if item["urgent"] else "否"])
    return f"{sid}-certificates-{as_of}.csv", "text/csv", "\ufeff" + output.getvalue()


def handle(db, method, sid, tail, query, role, body):
    check(station_allowed(db, role, sid), 403, "无该站权限")
    if method == "GET" and (not tail or tail in (["records"], ["records", "export"])):
        return _records(db, sid, query, len(tail) == 2)
    if method == "POST" and len(tail) == 3 and tail[0] == "records" and tail[2] == "terminate":
        check(role == "operator", 403, "仅运行员可终止培训后续填报")
        check(not query and isinstance(body, dict))
        return _terminate(db, sid, tail[1], body, role)
    if len(tail) == 3 and tail[0] == "records" and (method, tail[2]) in (
            ("GET", "originals"), ("POST", "pdfs")):
        check(not query, 400, "培训原件接口不接受查询参数")
        if method == "POST":
            check(role == "operator", 403, "仅运行员可追加培训 PDF")
        at = now()
        item = _get(db, sid, "records", tail[1], at[:10])
        if method == "POST":
            item = pdfs.append(db, item, body, at)
        detail = _detail(db, item, originals=True)
        if method == "GET":
            source = _termination_source(db, detail)
            detail["terminationEligible"] = source is not None
            if source is not None:
                detail["sourceDigest"] = report_snapshot(source)
        return detail
    if method == "GET" and len(tail) == 4 and tail[0] == "records" and tail[2] == "pdfs":
        check(not query, 400, "读取培训 PDF 不接受查询参数")
        return pdfs.download(db, sid, tail[1], tail[3])
    if len(tail) >= 3 and tail[0] == "records" and tail[2] == "photos":
        if method == "POST" and len(tail) == 3:
            check(role == "operator", 403, "仅运行员可追加培训图片")
            check(not query, 400, "追加培训图片不接受查询参数")
            at = now()
            item = _get(db, sid, "records", tail[1], at[:10])
            return _detail(db, photos.append(db, item, body, at))
        if method == "GET" and len(tail) == 4:
            check(not query, 400, "读取培训图片不接受查询参数")
            return photos.download(db, sid, tail[1], tail[3])
    if method == "GET" and tail in (["certificates"], ["certificates", "export"]):
        return _certificates(db, sid, query, len(tail) == 2)
    if method == "GET" and tail == ["certificates", "voided"]:
        check(not query)
        return _history(db, sid)
    if len(tail) == 3 and tail[0] == "certificates":
        if method == "GET" and tail[2] == "history":
            check(not query)
            return _history(db, sid, tail[1])
        if method == "POST" and tail[2] == "void":
            check(role == "operator", 403, "仅运行员可作废证件")
            check(not query and isinstance(body, dict))
            return _void(db, sid, tail[1], body, role)
    if tail and tail[0] in FIELDS:
        kind = tail[0]
        if method == "GET" and len(tail) == 2:
            check(not query)
            item = _get(db, sid, kind, tail[1], now()[:10])
            return _detail(db, item) if kind == "records" else item
        if (method == "POST" and len(tail) == 1) or (method == "PUT" and len(tail) == 2 and tail[1]):
            check(role == "operator", 403, "仅运行员可录入和修改")
            check(not query and isinstance(body, dict))
            return _save(db, sid, kind, tail[1] if len(tail) == 2 else None, body, role)
    raise Problem(404, "培训或持证资源不存在")
