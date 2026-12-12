"""电力云平台 · 多口径电量。发电量只读，其他读数和上网计划独立留存。"""
import calendar
import re
from datetime import date
from decimal import Decimal, ROUND_HALF_UP
from random import Random

from domain import SCOPES, Problem, check, now

YEAR = r"[1-9][0-9]{3}"
MONTH = YEAR + r"-(?:0[1-9]|1[0-2])"
TYPES = ("generation", "export", "import", "auxiliary")
FIELDS = {
    "plans": ("kwh",),
    "daily": ("exportKwh", "importKwh", "auxiliaryKwh", "limited", "curtailedKwh", "faultLossKwh"),
}


def initialize(db):
    """一条记录只追加新版本。虚构初值无操作人，不写入用户操作历史。"""
    db.execute("""
        CREATE TABLE IF NOT EXISTS metering_plans(
            station TEXT NOT NULL, period TEXT NOT NULL, version INTEGER NOT NULL,
            kwh INTEGER NOT NULL, reason TEXT, role TEXT, at TEXT,
            PRIMARY KEY(station, period, version))
    """)
    db.execute("""
        CREATE TABLE IF NOT EXISTS metering_daily(
            station TEXT NOT NULL, period TEXT NOT NULL, version INTEGER NOT NULL,
            exportKwh INTEGER, importKwh INTEGER, auxiliaryKwh INTEGER,
            limited INTEGER, curtailedKwh INTEGER, faultLossKwh INTEGER,
            reason TEXT, role TEXT, at TEXT,
            PRIMARY KEY(station, period, version))
    """)
    # 独立虚构的月计划和表计读数，初始化不查询发电表，也不以读数推算别的电量。
    for sid, targets, lower, upper in (
        ("S1", (5510231, 5250000, 5300220), 117000, 214000),
        ("S2", (4000552, 3921183, 3988700), 88000, 167000),
    ):
        for m, target in enumerate(targets, 10):
            month = f"2026-{m}"
            db.execute("""INSERT OR IGNORE INTO metering_plans(station, period, version, kwh)
                          VALUES (?, ?, 1, ?)""", (sid, month, target))
            samples = []
            for d in range(1, calendar.monthrange(2026, m)[1] + 1):
                day = f"{month}-{d:02}"
                rng = Random(sid + day)
                limited = d in (5, 17, 24)
                samples.append((sid, day, rng.randint(lower, upper),
                                0 if d == 1 else rng.randint(180, 715),
                                None if d == 9 else rng.randint(1550, 3200),
                                limited, rng.randint(780, 3210) if limited else 0,
                                rng.randint(510, 985) if d in (8, 24) else 0))
            db.executemany("""
                INSERT OR IGNORE INTO metering_daily
                    (station, period, version, exportKwh, importKwh, auxiliaryKwh,
                     limited, curtailedKwh, faultLossKwh)
                VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?)
            """, samples)


def _values(kind, row):
    values = {field: row[field] if row else None for field in FIELDS[kind]}
    if values.get("limited") is not None:
        values["limited"] = bool(values["limited"])
    return values


def _current(db, sid, kind, first, last):
    # kind 仅来自 FIELDS 的固定键。按站、期间取最新版本，历史绝不参与求和。
    return {row["period"]: row for row in db.execute(f"""
        SELECT r.* FROM metering_{kind} AS r
        JOIN (SELECT station, period, MAX(version) AS version FROM metering_{kind}
              WHERE station = ? AND period BETWEEN ? AND ? GROUP BY station, period)
        USING (station, period, version)
    """, (sid, first, last))}


def _history(db, sid, kind, period):
    result, previous = [], None
    for row in db.execute(f"""SELECT * FROM metering_{kind}
            WHERE station=? AND period=? ORDER BY version""", (sid, period)):
        values = _values(kind, row)
        if row["role"]:
            result.append(dict(before=previous, after=values, version=row["version"],
                               reason=row["reason"], role=row["role"], at=row["at"]))
        previous = values
    check(previous is not None, 404, "记录不存在")
    return result


def _save(db, sid, kind, period, role, method, body):
    check(role == "operator", 403, "无电量录入权限")
    fields = FIELDS[kind]
    check(set(body) <= set(fields) | {"reason", "version"} and set(body).intersection(fields),
          400, "请选择可修订的电量字段")
    version = body.get("version")
    check(type(version) is int and version >= 0, 400, "请提供记录版本")
    reason = body.get("reason")
    check(isinstance(reason, str) and reason.strip() and len(reason) <= 1000,
          400, "请填写 1 至 1000 字的依据")
    current = _current(db, sid, kind, period, period).get(period)
    if method == "POST":
        check(not current, 409, "记录已存在，请刷新")
    else:
        check(current, 404, "记录不存在")
    check(version == (current["version"] if current else 0), 409, "记录已变更，请刷新")
    before = _values(kind, current)
    values = {field: body.get(field, before[field]) for field in fields}
    for field, value in values.items():
        if kind == "daily" and value is None:
            continue
        if field == "limited":
            check(type(value) is bool, 400, "限电状态无效")
        else:
            check(type(value) is int and 0 <= value <= 10**9,
                  400, "电量应为 0 至 1000000000 的整数 kWh")
    check(any(v is not None for v in values.values()), 400, "请至少保留一项读数或限电状态")
    check(values != before, 400, "记录内容未变化")
    args = (sid, period, version + 1, *values.values(), reason.strip(), role, now())
    db.execute(f"""INSERT INTO metering_{kind}
        (station, period, version, {','.join(fields)}, reason, role, at)
        VALUES ({','.join('?' for _ in args)})""", args)
    return dict(stationId=sid, period=period, version=version + 1, **values)


def _sum(values):
    present = [value for value in values if value is not None]
    return sum(present) if present else None


def _metric(plan, actual, days, comparable=True):
    comparable = comparable and plan is not None and actual is not None
    rate = None
    if comparable and plan > 0:
        rate = float((Decimal(actual) * 100 / plan).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))
    return dict(planKwh=plan, actualKwh=actual, dayCount=days,
                deviationKwh=actual - plan if comparable else None, completionRate=rate)


def _month_data(db, sid, months):
    first, last = months[0], months[-1]
    start, end = first + "-01", last + "-31"
    plans = dict(db.execute("SELECT month, kwh FROM plans WHERE station=? AND month BETWEEN ? AND ?",
                            (sid, first, last)))
    generation = {r["day"]: r for r in db.execute(
        "SELECT day, kwh, version FROM daily WHERE station=? AND day BETWEEN ? AND ?",
        (sid, start, end))}
    targets = _current(db, sid, "plans", first, last)
    readings = _current(db, sid, "daily", start, end)
    grouped = {month: [] for month in months}
    for day in sorted(generation.keys() | readings.keys()):
        gen, reading = generation.get(day), readings.get(day)
        grouped[day[:7]].append(dict(
            date=day, generationKwh=gen["kwh"] if gen else None,
            generationVersion=gen["version"] if gen else None,
            version=reading["version"] if reading else None, **_values("daily", reading)))

    rows = []
    for month, days in grouped.items():
        target = targets.get(month)
        plan = {"generation": plans.get(month), "export": target["kwh"] if target else None}
        metrics = {}
        for kind in TYPES:
            values = [day[kind + "Kwh"] for day in days if day[kind + "Kwh"] is not None]
            metrics[kind] = _metric(plan.get(kind), _sum(values), len(values))
        flags = [day["limited"] for day in days if day["limited"] is not None]
        analysis = dict(limitedDays=_sum(flags), flagDays=len(flags),
                        curtailedKwh=_sum(day["curtailedKwh"] for day in days),
                        curtailedDays=sum(day["curtailedKwh"] is not None for day in days),
                        faultLossKwh=_sum(day["faultLossKwh"] for day in days),
                        faultLossDays=sum(day["faultLossKwh"] is not None for day in days))
        rows.append(dict(month=month, metrics=metrics, analysis=analysis,
                         calendarDays=calendar.monthrange(int(month[:4]), int(month[5:]))[1],
                         exportPlanVersion=target["version"] if target else None))
    return rows, grouped


def _total(rows):
    metrics = {}
    for kind in TYPES:
        parts = [row["metrics"][kind] for row in rows]
        # 参考单口径月报规则，跨月不将只有计划与只有实绩的月份凑成一对。
        comparable = all((p["planKwh"] is None) == (p["actualKwh"] is None) for p in parts)
        metrics[kind] = _metric(_sum(p["planKwh"] for p in parts),
                                _sum(p["actualKwh"] for p in parts),
                                sum(p["dayCount"] for p in parts), comparable)
    return dict(metrics=metrics, calendarDays=sum(row["calendarDays"] for row in rows),
                analysis={k: _sum(row["analysis"][k] for row in rows) for k in rows[0]["analysis"]})


def _param(query, key, default, pattern):
    values = query.get(key, [default])
    check(len(values) == 1 and re.fullmatch(pattern, values[0]), 400, f"{key} 参数无效")
    return values[0]


def handle(db, method, sid, tail, query, role, body):
    check(sid in SCOPES.get(role, ()), 403, "无该站权限")
    if not tail:
        check(method == "GET", 405, "月报仅支持查询")
        check(set(query) <= {"month"})
        month = _param(query, "month", "2026-11", MONTH)
        rows, grouped = _month_data(db, sid, [month])
        return dict(stationId=sid, **rows[0], days=grouped[month])
    if tail == ["annual"]:
        check(method == "GET", 405, "年报仅支持查询")
        check(set(query) <= {"year", "startMonth", "endMonth"})
        year = _param(query, "year", "2026", YEAR)
        start = int(_param(query, "startMonth", "1", r"0?[1-9]|1[0-2]"))
        end = int(_param(query, "endMonth", "12", r"0?[1-9]|1[0-2]"))
        check(start <= end, 400, "起始月不能晚于结束月")
        months = [f"{year}-{m:02}" for m in range(start, end + 1)]
        rows, _ = _month_data(db, sid, months)
        return dict(stationId=sid, year=year, months=rows, total=_total(rows))
    if tail[0] in FIELDS and (len(tail) == 2 or tail[2:] == ["history"]):
        check(not query)
        kind, period = tail[:2]
        if kind == "plans":
            check(re.fullmatch(MONTH, period), 400, "计划月份无效")
        else:
            check(re.fullmatch(MONTH + r"-[0-9]{2}", period), 400, "日报日期无效")
            try:
                date.fromisoformat(period)
            except ValueError:
                raise Problem(400, "日报日期无效") from None
        if len(tail) == 3:
            check(method == "GET", 405, "历史仅支持查询")
            return _history(db, sid, kind, period)
        check(method in ("POST", "PUT"), 405, "请新增或修订记录")
        return _save(db, sid, kind, period, role, method, body)
    raise Problem(404, "资源不存在")
