"""电力云平台 · 两个细则考核。考核项和奖惩均为虚构样例，不用于结算。"""

import re
from uuid import uuid4

from domain import SCOPES, STATIONS, Problem, check, note, now, verify_version

from .exports import annual_csv, records_csv

NOTICE = "本机虚构台账，金额仅供核对，不参与结算"
YEAR_FIELDS = {"year", "startMonth", "endMonth"}


def _items(sid):
    return [
        {"id": sid + "-I1", "name": "数据报送", "unit": "次"},
        {"id": sid + "-I2", "name": "调节响应", "unit": "分钟"},
        {"id": sid + "-I3", "name": "预测复核", "unit": "项"},
    ]


def initialize(db):
    db.execute("""
        CREATE TABLE IF NOT EXISTS assessments_records (
            stationId TEXT NOT NULL, id TEXT NOT NULL, month TEXT NOT NULL,
            itemId TEXT NOT NULL, itemName TEXT NOT NULL, unit TEXT NOT NULL,
            value INTEGER NOT NULL, kind TEXT NOT NULL, amountFen INTEGER NOT NULL,
            status TEXT NOT NULL, version INTEGER NOT NULL, registeredAt TEXT NOT NULL,
            PRIMARY KEY(stationId, id))""")
    db.execute("""
        CREATE TABLE IF NOT EXISTS assessments_history (
            stationId TEXT NOT NULL, recordId TEXT NOT NULL, version INTEGER NOT NULL,
            action TEXT NOT NULL, role TEXT NOT NULL, at TEXT NOT NULL, note TEXT NOT NULL,
            PRIMARY KEY(stationId, recordId, version),
            FOREIGN KEY(stationId, recordId) REFERENCES assessments_records(stationId, id))""")
    db.execute("""CREATE INDEX IF NOT EXISTS assessments_month
                  ON assessments_records(stationId, month, status)""")
    for site in STATIONS:
        sid = site["id"]
        items = _items(sid)
        for month, penalty in (("2026-10", 18025), ("2026-11", 20705), ("2026-12", 12200)):
            for day, item, kind, value, amount, remark in (
                ("03", items[0], "reward", 3, 125050 if sid == "S1" else 90600, "按时完成三次报送"),
                ("05", items[1], "penalty", 8, penalty, "记录一次响应延迟"),
                ("07", items[2], "reward", 2, 40000, "完成两项预测复核"),
            ):
                rid = f"{sid}-{month}-{day}"
                inserted = _register(db, sid, rid, month, item, value, kind, amount,
                                     "operator", f"{month}-{day}T09:00:00+08:00",
                                     "虚构样例 · " + remark)
                if inserted and day == "03":
                    _confirm(db, sid, rid, 1, "reviewer", f"{month}-04T10:00:00+08:00",
                             "虚构样例 · 已核对报送记录及登记金额")


def _month(value):
    check(isinstance(value, str) and re.fullmatch(r"[1-9][0-9]{3}-(0[1-9]|1[0-2])", value),
          400, "考核月份应为 YYYY-MM")
    return value


def _filters(query, allowed):
    check(query.keys() <= allowed and all(len(v) == 1 for v in query.values()),
          400, "筛选项无效或重复")
    return {key: values[0] for key, values in query.items()}


def _year(value):
    check(isinstance(value, str) and re.fullmatch(r"[1-9][0-9]{3}", value),
          400, "考核年度应为四位年份")
    return value


def _month_number(value, label):
    check(isinstance(value, str) and re.fullmatch(r"0?[1-9]|1[0-2]", value),
          400, f"{label}应为 1 至 12 月")
    return int(value)


def _period(filters, *, annual=False):
    """明细、汇总和下载共用同一对闭区间边界，保留旧入口的默认月份与年度。"""
    if "month" in filters or (not annual and not YEAR_FIELDS.intersection(filters)):
        check(not YEAR_FIELDS.intersection(filters), 400, "单月不能与年度或月份范围同时查询")
        month = _month(filters.get("month", "2026-11"))
        return dict(periodType="month", month=month), month, month
    if "startMonth" in filters or "endMonth" in filters:
        check(YEAR_FIELDS.issubset(filters), 400, "月份范围须同时指定年度、起始月份和截止月份")
        year = _year(filters["year"])
        start = _month_number(filters["startMonth"], "起始月份")
        end = _month_number(filters["endMonth"], "截止月份")
        check(start <= end, 400, "起始月份不能晚于截止月份")
        period = dict(periodType="range", year=year, startMonth=start, endMonth=end)
        return period, f"{year}-{start:02}", f"{year}-{end:02}"
    year = _year(filters.get("year", "2026"))
    return dict(periodType="year", year=year), year + "-01", year + "-12"


def _list(db, sid, query):
    filters = _filters(query, YEAR_FIELDS | {"month", "status", "unit", "kind"})
    period, start, end = _period(filters)
    items = _items(sid)
    # 已登记的单位取自记录快照，考核项调整后仍可筛选历史单位。
    units = {item["unit"] for item in items}
    units.update(row[0] for row in db.execute(
        "SELECT DISTINCT unit FROM assessments_records WHERE stationId=?", (sid,)))
    sql = "SELECT * FROM assessments_records WHERE stationId=? AND month BETWEEN ? AND ?"
    params = [sid, start, end]
    for field, allowed, message in (("status", ("pending", "confirmed"), "处理状态无效"),
                                    ("kind", ("reward", "penalty"), "奖惩类型无效"),
                                    ("unit", units, "考核单位无效")):
        if field in filters:
            check(filters[field] in allowed, 400, message)
            sql += f" AND {field}=?"
            params.append(filters[field])
    rows = [dict(r) for r in db.execute(sql + " ORDER BY registeredAt DESC, rowid DESC", params)]
    return dict(stationId=sid, **period, notice=NOTICE, items=items, availableUnits=sorted(units), records=rows,
                rewardFen=sum(r["amountFen"] for r in rows if r["kind"] == "reward"),
                penaltyFen=sum(r["amountFen"] for r in rows if r["kind"] == "penalty"))


def _empty_summary(**dimensions):
    return dict(**dimensions, count=0, rewardCount=0, penaltyCount=0, rewardFen=0,
                penaltyFen=0, pendingCount=0, confirmedCount=0)


def _annual(db, sid, filters):
    period, start, end = _period(filters, annual=True)
    year = period["year"]
    months = {f"{year}-{i:02}": _empty_summary(month=f"{year}-{i:02}")
              for i in range(period.get("startMonth", 1), period.get("endMonth", 12) + 1)}
    units = {}
    total = _empty_summary()
    groups = db.execute("""
        SELECT month, unit, kind, status, count(*) AS n, sum(amountFen) AS fen
        FROM assessments_records WHERE stationId=? AND month BETWEEN ? AND ?
        GROUP BY month, unit, kind, status""", (sid, start, end))
    for row in groups:
        unit = row["unit"]
        if unit not in units:
            units[unit] = _empty_summary(unit=unit)
        for group in (months[row["month"]], units[unit], total):
            group["count"] += row["n"]
            group[row["kind"] + "Count"] += row["n"]
            group[row["kind"] + "Fen"] += row["fen"]
            group[row["status"] + "Count"] += row["n"]
    return dict(stationId=sid, **period, notice=NOTICE, total=total,
                months=list(months.values()), units=[units[key] for key in sorted(units)])


def _record(db, sid, rid):
    row = db.execute("SELECT * FROM assessments_records WHERE stationId=? AND id=?",
                     (sid, rid)).fetchone()
    check(row, 404, "考核记录不存在")
    return dict(row)


def _detail(db, sid, rid):
    record = _record(db, sid, rid)
    record["notice"] = NOTICE
    record["history"] = [dict(r) for r in db.execute("""
        SELECT version, action, role, at, note FROM assessments_history
        WHERE stationId=? AND recordId=? ORDER BY version""", (sid, rid))]
    return record


def _register(db, sid, rid, month, item, value, kind, amount, role, at, remark):
    result = db.execute("""
        INSERT INTO assessments_records
            (stationId,id,month,itemId,itemName,unit,value,kind,amountFen,status,version,registeredAt)
        VALUES (?,?,?,?,?,?,?,?,?,'pending',1,?)
        ON CONFLICT(stationId,id) DO NOTHING""",
        (sid, rid, month, item["id"], item["name"], item["unit"], value, kind, amount, at))
    if result.rowcount:
        db.execute("INSERT INTO assessments_history VALUES (?,?,1,'register',?,?,?)",
                   (sid, rid, role, at, remark))
    return result.rowcount


def _create(db, sid, role, body):
    check(body.keys() <= {"month", "itemId", "value", "kind", "amountFen", "note"})
    month = _month(body.get("month"))
    item_id = body.get("itemId")
    check(isinstance(item_id, str) and item_id.strip(), 400, "请选择考核项")
    item = next((i for i in _items(sid) if i["id"] == item_id), None)
    check(item, 404, "考核项不存在")
    value, amount = body.get("value"), body.get("amountFen")
    check(type(value) is int and 1 <= value <= 999999999, 400, "考核值应为 1 至 999999999 的整数")
    check(type(amount) is int and 1 <= amount <= 999999999, 400, "金额应为 1 至 999999999 的整数分")
    kind = body.get("kind")
    check(kind in ("reward", "penalty"), 400, "请选择奖励或惩罚")
    rid = uuid4().hex
    inserted = _register(db, sid, rid, month, item, value, kind, amount, role, now(), note(body))
    check(inserted, 409, "登记编号已存在，请刷新")
    return _detail(db, sid, rid)


def _confirm(db, sid, rid, version, role, at, remark):
    changed = db.execute("""
        UPDATE assessments_records SET status='confirmed', version=version+1
        WHERE stationId=? AND id=? AND status='pending' AND version=?""", (sid, rid, version))
    check(changed.rowcount == 1, 409, "记录已变更或已确认，请刷新")
    db.execute("INSERT INTO assessments_history VALUES (?,?,?,'confirm',?,?,?)",
               (sid, rid, version + 1, role, at, remark))


def handle(db, method, sid, tail, query, role, body):
    check(sid in SCOPES.get(role, ()), 403, "无该站权限")
    if method == "GET" and tail in ([], ["export"]):
        report = _list(db, sid, query)
        return records_csv(report) if tail else report
    if method == "GET" and tail in (["annual"], ["annual", "export"]):
        export = len(tail) == 2
        filters = _filters(query, YEAR_FIELDS | {"group"} if export else YEAR_FIELDS)
        group = filters.get("group", "month")
        check(group in ("month", "unit"), 400, "汇总方式无效")
        annual = _annual(db, sid, filters)
        return annual_csv(annual, group) if export else annual
    check(not query, 400, "该操作不接受筛选项")
    if method == "GET" and len(tail) == 1:
        return _detail(db, sid, tail[0])
    if method == "POST":
        if not tail:
            check(role == "operator", 403, "仅运行员可登记")
            return _create(db, sid, role, body)
        if len(tail) == 2 and tail[1] == "confirm":
            check(role == "reviewer", 403, "仅审核员可确认处理")
            check(body.keys() <= {"version", "note"})
            record = _record(db, sid, tail[0])
            verify_version(body, record["version"])
            _confirm(db, sid, tail[0], record["version"], role, now(), note(body))
            return _detail(db, sid, tail[0])
    raise Problem(404, "资源不存在")
