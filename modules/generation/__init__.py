"""发电月计划和日报补录。当前值沿用 plans、daily，操作记录按站和期间追加。"""
import calendar
import re
from datetime import date

from domain import station_allowed, Problem, check, now


MONTH = r"[1-9][0-9]{3}-(?:0[1-9]|1[0-2])"


def initialize(db):
    # 月计划期间为 YYYY-MM，补录期间为 YYYY-MM-DD。旧计划没有可追溯的录入人和时间。
    db.execute("""
        CREATE TABLE IF NOT EXISTS generation_history(
            station TEXT NOT NULL, period TEXT NOT NULL, version INTEGER NOT NULL,
            beforeKwh INTEGER, kwh INTEGER NOT NULL, reason TEXT NOT NULL,
            role TEXT NOT NULL, at TEXT NOT NULL,
            PRIMARY KEY(station, period, version))
    """)


def _plan(db, sid, month):
    row = db.execute("""
        SELECT p.kwh, COALESCE((
            SELECT MAX(version) FROM generation_history
            WHERE station = p.station AND period = p.month
        ), 1)
        FROM plans AS p WHERE p.station = ? AND p.month = ?
    """, (sid, month)).fetchone()
    return (row[0], row[1]) if row else (None, 0)


def _state(db, sid, month):
    plan, version = _plan(db, sid, month)
    reported = {row[0] for row in db.execute("""
        SELECT day FROM daily WHERE station = ? AND day BETWEEN ? AND ?
    """, (sid, month + "-01", month + "-31"))}
    count = calendar.monthrange(int(month[:4]), int(month[5:]))[1]
    dates = (f"{month}-{d:02d}" for d in range(1, count + 1))
    return dict(stationId=sid, month=month, planKwh=plan, planVersion=version,
                missingDates=[day for day in dates if day not in reported])


def _history(db, sid, period, is_plan):
    entries = [dict(r) for r in db.execute("""
        SELECT version, beforeKwh, kwh, reason, role, at FROM generation_history
        WHERE station = ? AND period = ? ORDER BY version
    """, (sid, period))]
    if not is_plan:
        entries.extend(dict(r) for r in db.execute("""
            SELECT version, beforeKwh, kwh, reason, role, at FROM revisions
            WHERE station = ? AND day = ? ORDER BY version
        """, (sid, period)))
    elif not entries or entries[0]["version"] > 1:
        # 旧计划首次修订前取原表，之后从首次修订的前值恢复初版，不伪造操作。
        original = entries[0]["beforeKwh"] if entries else _plan(db, sid, period)[0]
        if original is not None:
            entries.insert(0, dict(version=1, beforeKwh=None, kwh=original,
                                   reason=None, role=None, at=None))
    return entries


def _record(db, sid, period, version, before, kwh, reason, role):
    change = db.execute("""
        INSERT INTO generation_history(station, period, version, beforeKwh, kwh, reason, role, at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(station, period, version) DO NOTHING
    """, (sid, period, version, before, kwh, reason, role, now()))
    check(change.rowcount == 1, 409, "记录已变更，请刷新")


def _save_plan(db, sid, month, role, version, kwh, reason):
    check(type(version) is int and version >= 0, 400, "请提供非负整数版本号")
    before, current = _plan(db, sid, month)
    check(version == current, 409, "发电计划已变更，请刷新")
    check(kwh != before, 400, "发电计划未变化")
    _record(db, sid, month, current + 1, before, kwh, reason, role)
    if current:
        db.execute("UPDATE plans SET kwh = ? WHERE station = ? AND month = ?", (kwh, sid, month))
    else:
        db.execute("INSERT INTO plans(station, month, kwh) VALUES (?, ?, ?)", (sid, month, kwh))


def _add_day(db, sid, day, role, kwh, reason):
    change = db.execute("""
        INSERT INTO daily(station, day, kwh, version) VALUES (?, ?, ?, 1)
        ON CONFLICT(station, day) DO NOTHING
    """, (sid, day, kwh))
    check(change.rowcount == 1, 409, "当日日报已存在，请刷新后使用日报修订")
    _record(db, sid, day, 1, None, kwh, reason, role)


def handle(db, method, sid, tail, query, role, body):
    check(station_allowed(db, role, sid), 403, "无该站权限")
    if not tail:
        check(method == "GET", 405, "月度状态仅支持查询")
        values = query.get("month", ["2026-11"])
        check(set(query) <= {"month"} and len(values) == 1 and re.fullmatch(MONTH, values[0]),
              400, "请提供单个有效月份 YYYY-MM")
        return _state(db, sid, values[0])

    check((len(tail) == 2 or tail[2:] == ["history"]) and tail[0] in ("plans", "days"),
          404, "发电记录路径不存在")
    check(not query, 400, "该路径不接受查询参数")
    kind, period = tail[:2]
    is_plan = kind == "plans"
    if is_plan:
        check(re.fullmatch(MONTH, period), 400, "计划月份应为 YYYY-MM")
    else:
        check(re.fullmatch(MONTH + r"-[0-9]{2}", period), 400, "日报日期应为 YYYY-MM-DD")
        try:
            date.fromisoformat(period)
        except ValueError:
            raise Problem(400, "日报日期无效") from None
    if len(tail) == 3:
        check(method == "GET", 405, "历史记录仅支持查询")
        return _history(db, sid, period, is_plan)

    check(method == ("PUT" if is_plan else "POST"), 405, "计划请用 PUT，补录请用 POST")
    check(role == "operator", 403, "仅运行员可维护发电计划和补录日报")
    fields = {"kwh", "reason", "version"} if is_plan else {"kwh", "reason"}
    check(isinstance(body, dict) and body.keys() == fields, 400, "请核对请求字段")
    kwh, reason = body["kwh"], body["reason"]
    check(type(kwh) is int and 0 <= kwh <= 10**9, 400, "电量应为 0 至 1000000000 的整数 kWh")
    check(isinstance(reason, str) and reason.strip() and len(reason) <= 1000,
          400, "请填写 1 至 1000 字的原因")
    if is_plan:
        _save_plan(db, sid, period, role, body["version"], kwh, reason.strip())
    else:
        _add_day(db, sid, period, role, kwh, reason.strip())
    return _state(db, sid, period[:7])
