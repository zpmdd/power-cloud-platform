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
    db.execute("""
        CREATE TABLE IF NOT EXISTS generation_plan_withdrawals(
            station TEXT NOT NULL, period TEXT NOT NULL, version INTEGER NOT NULL,
            reason TEXT NOT NULL, role TEXT NOT NULL, at TEXT NOT NULL,
            PRIMARY KEY(station, period, version),
            FOREIGN KEY(station, period, version) REFERENCES generation_history(station, period, version))
    """)


def active_plan_sql(db):
    """按本站月份取现值，先核原最大版，再排除该版已撤的月份。"""
    tables = db.tables()
    version = "1"
    if "generation_history" in tables:
        version = """COALESCE((SELECT MAX(h.version) FROM generation_history h
                               WHERE h.station=p.station AND h.period=p.month), 1)"""
    source = f"""SELECT p.month, p.kwh, {version} AS version FROM plans p
                 WHERE p.station=:sid AND p.month BETWEEN :first AND :last AND p.kwh IS NOT NULL"""
    if "generation_plan_withdrawals" not in tables:
        return source
    return f"""SELECT r.month, r.kwh, r.version FROM ({source}) r
               WHERE NOT EXISTS (SELECT 1 FROM generation_plan_withdrawals w
                                 WHERE w.station=:sid AND w.period=r.month AND w.version=r.version)"""


def active_plans(db, sid, first, last):
    rows = db.execute(active_plan_sql(db), dict(sid=sid, first=first, last=last))
    return {month: (kwh, version) for month, kwh, version in rows}


def _plan(db, sid, month):
    return active_plans(db, sid, month, month).get(month, (None, 0))


def _state(db, sid, month):
    plan, version = _plan(db, sid, month)
    reported = {row[0] for row in db.execute("""
        SELECT day FROM daily WHERE station = ? AND day BETWEEN ? AND ?
    """, (sid, month + "-01", month + "-31"))}
    count = calendar.monthrange(int(month[:4]), int(month[5:]))[1]
    dates = (f"{month}-{d:02d}" for d in range(1, count + 1))
    return dict(stationId=sid, month=month, planKwh=plan, planVersion=version,
                missingDates=[day for day in dates if day not in reported])


def _entries(db, sid, period):
    return [dict(r) for r in db.execute("""
        SELECT version, beforeKwh, kwh, reason, role, at FROM generation_history
        WHERE station = ? AND period = ? ORDER BY version
    """, (sid, period))]


def _stored_plan(db, sid, period):
    row = db.execute("SELECT kwh FROM plans WHERE station=? AND month=?", (sid, period)).fetchone()
    return row[0] if row else None


def _plan_versions(current, entries):
    # 只有 V2 前值能还原旧计划 V1。初始化值没有人工首录凭据。
    if entries and entries[0]["version"] != 2:
        return entries
    original = entries[0]["beforeKwh"] if entries else current
    if original is None:
        return entries
    return [dict(version=1, beforeKwh=None, kwh=original, reason=None, role=None, at=None), *entries]


def _history(db, sid, period, is_plan):
    entries = _entries(db, sid, period)
    if is_plan:
        return _plan_versions(None if entries else _stored_plan(db, sid, period), entries)
    entries.extend(dict(r) for r in db.execute("""
        SELECT version, beforeKwh, kwh, reason, role, at FROM revisions
        WHERE station = ? AND day = ? ORDER BY version
    """, (sid, period)))
    return entries


def _plan_trace(sid, period, current, entries, role):
    from modules import metering

    rows = _plan_versions(current, entries)
    trace = metering._plan_trace(sid, period, rows, role, source="generation")
    before = None
    matched = not rows or (current is not None and rows[-1]["kwh"] == current)
    for row in rows:
        matched = matched and row["beforeKwh"] == before
        before = None if row.get("withdrawn_version") is not None else row["kwh"]
    if not matched:
        # 保留可见现值与原履历，不据不相符的前后值认定首版或人工依据。
        trace.update(firstVersion=None, firstKwh=None, manualHistoryVerified=False,
                     withdrawalCandidate=False, reentryOf=None)
        if current is None:
            trace["activeVersion"] = None
        trace["activeKwh"] = current if trace["activeVersion"] is not None else None
    return trace


def _read_plan_trace(db, sid, period, role):
    entries = _entries(db, sid, period)
    supported = "generation_plan_withdrawals" in db.tables()
    if supported:
        marks = {version: dict(withdrawn_version=version, withdrawn_reason=reason,
                               withdrawn_role=actor, withdrawn_at=at)
                 for version, reason, actor, at in db.execute("""
                     SELECT version, reason, role, at FROM generation_plan_withdrawals
                     WHERE station=? AND period=?""", (sid, period))}
        for entry in entries:
            entry.update(marks.get(entry["version"], {}))
    trace = _plan_trace(sid, period, _stored_plan(db, sid, period), entries, role)
    if not supported:
        trace.update(supportsWithdrawalAndReentry=False, withdrawalCandidate=False)
    return trace


def _record(db, sid, period, version, before, kwh, reason, role, *, at=None):
    change = db.execute("""
        INSERT INTO generation_history(station, period, version, beforeKwh, kwh, reason, role, at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(station, period, version) DO NOTHING
    """, (sid, period, version, before, kwh, reason, role, at or now()))
    check(change.rowcount == 1, 409, "记录已变更，请刷新")


def _save_plan(db, sid, month, role, version, kwh, reason):
    check(type(version) is int and version >= 0, 400, "请提供非负整数版本号")
    before, current = _plan(db, sid, month)
    if not current:
        retained = db.execute("SELECT 1 FROM generation_history WHERE station=? AND period=? LIMIT 1",
                              (sid, month)).fetchone()
        check(not retained, 409, "该月发电计划已有留痕，请核对原月份记录")
    check(version == current, 409, "发电计划已变更，请刷新")
    check(kwh != before, 400, "发电计划未变化")
    _record(db, sid, month, current + 1, before, kwh, reason, role)
    if current:
        db.execute("UPDATE plans SET kwh = ? WHERE station = ? AND month = ?", (kwh, sid, month))
    else:
        db.execute("INSERT INTO plans(station, month, kwh) VALUES (?, ?, ?)", (sid, month, kwh))


def _reenter_plan(db, event, previous):
    sid, month, kwh = event["stationId"], event["period"], event["after"]["kwh"]
    # 原月仍保存被撤数值。同值重录也须从空前值起新段，无需改写相同的现值。
    _record(db, sid, month, event["version"], None, kwh, event["reason"], event["role"], at=event["at"])
    if kwh != previous:
        changed = db.execute("UPDATE plans SET kwh=? WHERE station=? AND month=? AND kwh=?",
                             (kwh, sid, month, previous))
        check(changed.rowcount == 1, 409, "发电计划已变更，请刷新")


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

    check((len(tail) == 2 or tail[2:] == ["history"]
           or (tail[0] == "plans" and tail[2:] in (["trace"], ["withdraw"], ["reentry"])))
          and tail[0] in ("plans", "days"),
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
        if tail[2] in ("withdraw", "reentry"):
            from modules import metering

            check(method == "POST", 405, "请提交发电月计划办理确认")
            return metering._plan_change(db, sid, period, role, tail[2], body, source="generation")
        check(method == "GET", 405, "历史记录仅支持查询")
        if tail[2] == "trace":
            return _read_plan_trace(db, sid, period, role)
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
