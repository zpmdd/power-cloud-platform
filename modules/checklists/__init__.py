"""电力云平台 · 自定义检查项与月度填报。站点、项目部和种子数据均为虚构。"""
import json
import re
from uuid import uuid4

from database import IntegrityError
from domain import station_allowed, Problem, check, now, verify_version
from modules.sites import assigned_project

from . import department, draft_history, reviews
from .history import (ITEM_FILTERS, REVIEW_STATUSES, export_csv, history_view, matches_review,
                      matching_items, require_submitted)


def initialize(db):
    db.execute("""
        CREATE TABLE IF NOT EXISTS checklists_categories(
            stationId TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL,
            enabled INTEGER NOT NULL, version INTEGER NOT NULL,
            PRIMARY KEY(stationId,id), UNIQUE(stationId,name))""")
    db.execute("""
        CREATE TABLE IF NOT EXISTS checklists_items(
            stationId TEXT NOT NULL, id TEXT NOT NULL, categoryId TEXT NOT NULL,
            name TEXT NOT NULL, enabled INTEGER NOT NULL, version INTEGER NOT NULL,
            PRIMARY KEY(stationId,id), UNIQUE(stationId,categoryId,name),
            FOREIGN KEY(stationId,categoryId) REFERENCES checklists_categories(stationId,id))""")
    db.execute("""
        CREATE TABLE IF NOT EXISTS checklists_reports(
            stationId TEXT NOT NULL, id TEXT NOT NULL, project TEXT NOT NULL,
            month TEXT NOT NULL, status TEXT NOT NULL, version INTEGER NOT NULL,
            templateVersion INTEGER NOT NULL, snapshot TEXT NOT NULL, answers TEXT NOT NULL,
            createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL, submittedAt TEXT,
            PRIMARY KEY(stationId,id), UNIQUE(stationId,month))""")
    department.initialize(db)
    reviews.initialize(db)
    draft_history.initialize(db)
    seed_stations(db, ("S1", "S2"), initial=True)


def seed_stations(db, stations, *, initial=False):
    for sid in stations:
        db.executemany("INSERT INTO checklists_categories VALUES(?,?,?,?,1) ON CONFLICT DO NOTHING", [
            (sid, sid + "-CKC1", "资料归档", 1),
            (sid, sid + "-CKC2", "现场标识", 1),
        ])
        db.executemany("INSERT INTO checklists_items VALUES(?,?,?,?,?,1) ON CONFLICT DO NOTHING", [
            (sid, sid + "-CKI1", sid + "-CKC1", "月度目录与附件数量一致", 1),
            (sid, sid + "-CKI2", sid + "-CKC1", "交接记录填写完整", 1),
            (sid, sid + "-CKI3", sid + "-CKC2", "区域标识清晰可辨", 1),
            (sid, sid + "-CKI4", sid + "-CKC2", "临时标识登记完整", 0),
        ])
        if initial and not department.occupied(db, sid, "2026-10"):
            form = _preview(db, sid, "2026-10")
            answers = {item["id"]: {"result": "ok", "note": ""} for item in form["items"]}
            if sid == "S1":
                answers[sid + "-CKI2"] = {"result": "issue", "note": "交接索引缺一页（虚构）"}
            _insert(db, form, answers, "submitted", "2026-10-31T16:30:00+08:00")


def _text(value, limit, required=True):
    check(isinstance(value, str) and len(value) <= limit, 400, f"文本长度不能超过 {limit} 字")
    value = value.strip()
    check(not required or value, 400, "请填写必填内容")
    return value


def _month(value):
    check(isinstance(value, str) and re.fullmatch(r"[1-9][0-9]{3}-(0[1-9]|1[0-2])", value),
          400, "年月格式应为 YYYY-MM")
    return value


def _filters(query, *allowed):
    check(query.keys() <= set(allowed), 400, "查询条件无效")
    filters = {}
    for key, values in query.items():
        check(len(values) == 1, 400, "查询条件不能重复")
        filters[key] = _text(values[0], 120)
    return filters


def _categories(db, sid):
    rows = db.execute("""
        SELECT c.*,count(i.id) AS itemCount FROM checklists_categories c
        LEFT JOIN checklists_items i ON i.stationId=c.stationId AND i.categoryId=c.id
        WHERE c.stationId=? GROUP BY c.stationId,c.id,c.name,c.enabled,c.version,c.pc_order ORDER BY c.pc_order""", (sid,))
    return [dict(row, enabled=bool(row["enabled"])) for row in rows]


def _items(db, sid, filters):
    enabled = filters.get("enabled")
    check(enabled in (None, "true", "false"), 400, "启用条件无效")
    keyword = filters.get("q", "").casefold()
    rows = db.execute("""
        SELECT i.*,c.name AS category,c.enabled AS categoryEnabled,c.version AS categoryVersion
        FROM checklists_items i JOIN checklists_categories c
        ON c.stationId=i.stationId AND c.id=i.categoryId
        WHERE i.stationId=? ORDER BY c.pc_order,i.pc_order""", (sid,))
    items = []
    for row in rows:
        if "categoryId" in filters and filters["categoryId"] != row["categoryId"]:
            continue
        if keyword not in row["name"].casefold() and keyword not in row["category"].casefold():
            continue
        available = bool(row["enabled"] and row["categoryEnabled"])
        if enabled is not None and available != (enabled == "true"):
            continue
        items.append(dict(row, enabled=bool(row["enabled"]),
                          categoryEnabled=bool(row["categoryEnabled"]), available=available))
    return items


def _save_entry(db, sid, resource, entry_id, body):
    category = resource == "categories"
    fields = {"name", "enabled"} if category else {"name", "enabled", "categoryId"}
    if entry_id is not None:
        fields.add("version")
    check(body.keys() == fields, 400, "请核对名称、类别、启停和版本字段")
    name = _text(body["name"], 40 if category else 120)
    enabled = body["enabled"]
    check(type(enabled) is bool, 400, "启用状态须为布尔值")
    # 表名只取自路由白名单。
    table = "checklists_categories" if category else "checklists_items"
    if entry_id is not None:
        row = db.execute(f"SELECT version FROM {table} WHERE stationId=? AND id=?",
                         (sid, entry_id)).fetchone()
        check(row, 404, "类别或检查项不存在")
        verify_version(body, row["version"])
    if not category:
        category_id = _text(body["categoryId"], 64)
        check(db.execute("SELECT 1 FROM checklists_categories WHERE stationId=? AND id=?",
                         (sid, category_id)).fetchone(), 404, "检查类别不存在")
    try:
        if entry_id is None:
            entry_id = uuid4().hex
            if category:
                db.execute("INSERT INTO checklists_categories VALUES(?,?,?,?,1)",
                           (sid, entry_id, name, enabled))
            else:
                db.execute("INSERT INTO checklists_items VALUES(?,?,?,?,?,1)",
                           (sid, entry_id, category_id, name, enabled))
        elif category:
            db.execute("""UPDATE checklists_categories SET name=?,enabled=?,version=version+1
                          WHERE stationId=? AND id=?""", (name, enabled, sid, entry_id))
        else:
            db.execute("""UPDATE checklists_items SET categoryId=?,name=?,enabled=?,version=version+1
                          WHERE stationId=? AND id=?""", (category_id, name, enabled, sid, entry_id))
    except IntegrityError:
        raise Problem(400, "类别名称重复" if category else "该类别已有同名检查项") from None
    entries = _categories(db, sid) if category else _items(db, sid, {})
    return next(entry for entry in entries if entry["id"] == entry_id)


def _preview(db, sid, month):
    # 目录只新增或升版，停用也保留行。因此版本和随每次维护严格递增。
    categories = _categories(db, sid)
    items = _items(db, sid, {})
    revision = sum(entry["version"] for entry in categories + items)
    fields = ("id", "name", "version", "categoryId", "category", "categoryVersion")
    snapshot = [{key: item[key] for key in fields} for item in items if item["available"]]
    return dict(id=None, stationId=sid, project=assigned_project(db, sid), month=month,
                version=0, status="pending", templateVersion=revision, items=snapshot,
                createdAt=None, updatedAt=None, submittedAt=None)


def _by_month(db, sid, month):
    return db.execute("SELECT * FROM checklists_reports WHERE stationId=? AND month=?",
                      (sid, month)).fetchone()


def _by_id(db, sid, report_id):
    row = db.execute("SELECT * FROM checklists_reports WHERE stationId=? AND id=?",
                     (sid, report_id)).fetchone()
    check(row, 404, "月度填报记录不存在")
    return row


def _view(form, answers):
    items = form.pop("items")
    form["total"] = len(items)
    form["filled"] = sum(bool(answer["result"]) for answer in answers.values())
    form["issues"] = sum(answer["result"] == "issue" for answer in answers.values())
    form["items"] = [dict(item, **answers.get(item["id"], {"result": "", "note": ""}))
                     for item in items]
    return form


def _report(row):
    form = dict(row)
    form["items"] = json.loads(form.pop("snapshot"))
    return _view(form, json.loads(form.pop("answers")))


def _report_filters(query):
    filters = _filters(query, "month", "year", "status", "reviewStatus", "project", *ITEM_FILTERS)
    if "year" in filters:
        check("month" not in filters, 400, "请选择所属年份或月份其中一项")
        check(re.fullmatch(r"[1-9][0-9]{3}", filters["year"]), 400, "所属年份应为 1000 至 9999 的四位年份")
    if "month" in filters:
        _month(filters["month"])
    if "status" in filters:
        check(filters["status"] in ("draft", "withdrawn", "submitted"), 400, "填报状态无效")
    if "reviewStatus" in filters:
        check(filters["reviewStatus"] in REVIEW_STATUSES, 400, "复核阶段无效")
    return filters


def _reports(db, sid, filters, detail=False, include_reviews=True):
    where, params = ["stationId=?"], [sid]
    for key in ("project", "month", "status"):
        if key in filters:
            where.append(key + "=?")
            params.append(filters[key])
    if "year" in filters:
        where.append("month BETWEEN ? AND ?")
        params.extend((filters["year"] + "-01", filters["year"] + "-12"))
    rows = db.execute("SELECT * FROM checklists_reports WHERE " + " AND ".join(where)
                      + " ORDER BY month DESC", params)
    records = []
    last_by_id = reviews.latest(db, sid) if include_reviews else None
    filter_items = not detail and any(key in filters for key in ITEM_FILTERS)
    for row in rows:
        record = _report(row)
        if filter_items and not matching_items(record, filters):
            continue
        if include_reviews:
            reviews.describe(db, record, last_by_id)
        if not matches_review(record, filters):
            continue
        if not detail:
            record.pop("items", None)
        records.append(record)
    return records


def _insert(db, form, answers, status, at):
    report_id = uuid4().hex
    with department.reserve(db, form["stationId"], form["month"], report_id):
        db.execute("""INSERT INTO checklists_reports
                      (stationId,id,project,month,status,version,templateVersion,snapshot,answers,
                       createdAt,updatedAt,submittedAt)
                      VALUES(?,?,?,?,?,1,?,?,?,?,?,?)""",
                   (form["stationId"], report_id, form["project"], form["month"], status,
                    form["templateVersion"], json.dumps(form["items"]), json.dumps(answers), at, at,
                    at if status == "submitted" else None))
    return report_id


def _answers(snapshot, entries, previous=None):
    answers = dict(previous or {})
    ids = {item["id"] for item in snapshot}
    seen = set()
    check(isinstance(entries, list), 400, "请按项目填写检查结果")
    for answer in entries:
        check(isinstance(answer, dict) and answer.keys() == {"id", "result", "note"})
        item_id = _text(answer["id"], 64)
        check(item_id in ids and item_id not in seen, 400, "检查项重复或不属于本表")
        seen.add(item_id)
        check(answer["result"] in ("", "ok", "issue"), 400, "检查结果无效")
        answers[item_id] = dict(result=answer["result"], note=_text(answer["note"], 300, False))
    return answers


def _write_report(db, sid, report_id, body):
    fields = {"month", "templateVersion"} if report_id is None else {"version"}
    check(body.keys() == fields | {"action", "answers"}, 400, "填报字段无效")
    check(body["action"] in ("save", "submit"), 400, "填报动作无效")
    status = "submitted" if body["action"] == "submit" else "draft"
    if report_id is None:
        month = _month(body["month"])
        check(not _by_month(db, sid, month), 409, "本站该月已有记录，请刷新后查看")
        check(not department.occupied(db, sid, month), 409, department.OCCUPIED)
        form = _preview(db, sid, month)
        check(type(body["templateVersion"]) is int)
        check(form["templateVersion"] == body["templateVersion"], 409, "检查项已变更，请重新加载模板")
        check(form["items"], 409, "本站没有启用的检查项")
        snapshot, answers = form["items"], {}
    else:
        row = _by_id(db, sid, report_id)
        verify_version(body, row["version"])
        check(row["status"] != "withdrawn", 409, "草稿已撤回，请按原号核对最新整表和撤回记录")
        check(row["status"] == "draft", 409, "已提交的月度填报不可修改")
        snapshot, answers = json.loads(row["snapshot"]), json.loads(row["answers"])

    answers = _answers(snapshot, body["answers"], answers)
    if status == "submitted":
        check(all(answers.get(item["id"], {}).get("result") for item in snapshot), 400, "请逐项填写检查结果后提交")

    at = now()
    if report_id is None:
        report_id = _insert(db, form, answers, status, at)
    else:
        db.execute("""UPDATE checklists_reports SET status=?,version=version+1,answers=?,
                      updatedAt=?,submittedAt=? WHERE stationId=? AND id=?""",
                   (status, json.dumps(answers), at, at if status == "submitted" else None,
                    sid, report_id))
    return reviews.describe(db, _report(_by_id(db, sid, report_id)))


def _change_draft(db, sid, report_id, role, body):
    current = _report(_by_id(db, sid, report_id))
    view = draft_history.read(db, current, role)
    reason = draft_history.validate(view, body)
    answers = None
    if body["action"] == "refill":
        # 首次重填只沿用原模板，未填项的结果和备注都从空白起。
        answers = _answers(current["items"], body["answers"])
        check(any(a["result"] or a["note"] for a in answers.values()), 400, "请先填写本次检查结果或备注")
    if draft_history.already_saved(view, body, reason, answers):
        return view

    at = now()
    if answers is None:
        draft_history.append(db, view, body, role, at, reason, current)
        update, values = "status='withdrawn'", ()
    else:
        update, values = "status='draft',answers=?", (json.dumps(answers),)
    changed = db.execute(f"""UPDATE checklists_reports SET {update},version=version+1,updatedAt=?
                             WHERE stationId=? AND id=? AND month=? AND templateVersion=?
                             AND version=? AND status=? AND submittedAt IS NULL""",
                         (*values, at, sid, report_id, current["month"], current["templateVersion"],
                          current["version"], current["status"]))
    check(changed.rowcount == 1, 409, "月检记录已变化，请重新核对")
    saved = _report(_by_id(db, sid, report_id))
    if answers is not None:
        draft_history.append(db, view, body, role, at, None, saved)
    return draft_history.read(db, saved, role)


def handle(db, method, sid, tail, query, role, body):
    check(station_allowed(db, role, sid), 403, "无该站权限")
    if len(tail) == 3 and tail[0] == "reports" and tail[2] == "draft-history":
        check(not query)
        if method == "GET":
            return draft_history.read(db, _report(_by_id(db, sid, tail[1])), role)
        check(method == "POST", 405, "月检草稿履历仅支持查询、撤回与首次重填")
        check(role == "operator", 403, "仅运行员可撤回或重填月检草稿")
        check(isinstance(body, dict))
        with department.report_change(db):
            return _change_draft(db, sid, tail[1], role, body)
    if len(tail) == 3 and tail[0] == "reports" and tail[2] == "review":
        check(method in ("GET", "POST"), 405, "月检复核仅支持查询和追加")
        check(not query and (method == "GET" or isinstance(body, dict)))
        report = _report(_by_id(db, sid, tail[1]))
        return reviews.review(db, report, role, body if method == "POST" else None)
    if method == "GET":
        if tail == ["department"]:
            month = _month(_filters(query, "month").get("month"))
            return department.availability(db, sid, month)
        if not tail or tail == ["form"]:
            month = _month(_filters(query, "month").get("month", "2026-11"))
            row = _by_month(db, sid, month)
            return reviews.describe(db, _report(row)) if row else _view(_preview(db, sid, month), {})
        if tail == ["categories"]:
            check(not query)
            return _categories(db, sid)
        if tail == ["items"]:
            return _items(db, sid, _filters(query, "q", "categoryId", "enabled"))
        if tail == ["reports"]:
            return _reports(db, sid, _report_filters(query))
        if tail == ["history"]:
            filters = _report_filters(query)
            scope = {"year": filters["year"]} if "year" in filters else {}
            return history_view(sid, _reports(db, sid, scope, detail=True), filters)
        if tail == ["export"]:
            params = query.copy()
            requested = params.pop("snapshot", None)
            filters = _report_filters(params)
            # 保留用户原选条件，只有取数时才限定已提交，避免混淆未筛状态与显式筛选。
            reports = [] if filters.get("status") in ("draft", "withdrawn") else _reports(
                db, sid, dict(filters, status="submitted"), detail=True, include_reviews="reviewStatus" in filters)
            return export_csv(sid, reports, filters, requested)
        if len(tail) == 3 and tail[0] == "reports" and tail[2] == "export":
            check(not query)
            record = _report(_by_id(db, sid, tail[1]))
            require_submitted(record["status"])
            return export_csv(sid, [record], {"month": record["month"]})
        if len(tail) == 2 and tail[0] == "reports":
            check(not query)
            return reviews.describe(db, _report(_by_id(db, sid, tail[1])))
    if (method == "POST" and len(tail) == 1) or (method == "PUT" and len(tail) == 2):
        check(role == "operator", 403, "仅运行员可维护检查项和填报月报")
        check(not query and isinstance(body, dict))
        entry_id = tail[1] if method == "PUT" else None
        if tail[0] in ("categories", "items"):
            return _save_entry(db, sid, tail[0], entry_id, body)
        if tail[0] == "reports":
            return _write_report(db, sid, entry_id, body)
    raise Problem(404, "检查项或月度填报路径不存在")
