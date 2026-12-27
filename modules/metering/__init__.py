"""电力云平台 · 多口径电量。发电量只读，其他读数和上网计划独立留存。"""
import calendar
import csv
import io
import json
import re
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP
from random import Random

from domain import station_allowed, Problem, check, check_snapshot, now, report_snapshot
from modules import generation
from modules.production.csv_io import _cell as _csv_cell
from modules.sites import _text

from . import plan_notes

YEAR = r"[1-9][0-9]{3}"
MONTH = YEAR + r"-(?:0[1-9]|1[0-2])"
MAX_DAILY_DAYS = 366
LIMITED_FILTERS = {"true": True, "false": False, "null": None}
TYPES = ("generation", "export", "import", "auxiliary")
FIELDS = {
    "plans": ("kwh",),
    "daily": ("exportKwh", "importKwh", "auxiliaryKwh", "limited", "curtailedKwh", "faultLossKwh"),
}
# 非零十分位只随同版明细保存，不属于公开的 details 字段。
GRID_TENTHS = {"exportKwh": "_exportTenth", "importKwh": "_importTenth"}

BASE_DETAIL_COLUMNS = {
    "weather": "天气情况",
    "irradiationMethod": "总辐射量计量方式",
    "irradiationMJPerM2": "日总辐射量（MJ/m²）",
    "averageWindMs": "日平均风速（m/s）",
    "peakLoadMW": "日最高负荷（MW）",
    "externalLossKwh": "日外部原因及计划检修损失电量",
    "onDuty": "出勤人员",
    "brief": "日生产简报",
    "note": "备注",
}
LOSS_COLUMNS = {
    "dispatchLimitLossKwh": "日调度限负荷损失电量",
    "equipmentFaultLossKwh": "日设备故障损失电量",
}
DETAIL_COLUMNS = {**BASE_DETAIL_COLUMNS, **LOSS_COLUMNS}
KWH_DETAILS = {"externalLossKwh", *LOSS_COLUMNS}
TEXT_LIMITS = {"weather": 100, "irradiationMethod": 100, "onDuty": 500, "brief": 1000, "note": 1000}


def initialize(db):
    """一条记录只追加新版本。虚构初值无操作人，不写入用户操作历史。"""
    db.execute("""
        CREATE TABLE IF NOT EXISTS metering_plans(
            station TEXT NOT NULL, period TEXT NOT NULL, version INTEGER NOT NULL,
            kwh INTEGER NOT NULL, reason TEXT, role TEXT, at TEXT,
            PRIMARY KEY(station, period, version))
    """)
    db.execute("""
        CREATE TABLE IF NOT EXISTS metering_plan_withdrawals(
            station TEXT NOT NULL, period TEXT NOT NULL, version INTEGER NOT NULL,
            reason TEXT NOT NULL, role TEXT NOT NULL, at TEXT NOT NULL,
            PRIMARY KEY(station, period, version),
            FOREIGN KEY(station, period, version) REFERENCES metering_plans(station, period, version))
    """)
    db.execute("""
        CREATE TABLE IF NOT EXISTS metering_daily(
            station TEXT NOT NULL, period TEXT NOT NULL, version INTEGER NOT NULL,
            exportKwh INTEGER, importKwh INTEGER, auxiliaryKwh INTEGER,
            limited INTEGER, curtailedKwh INTEGER, faultLossKwh INTEGER,
            reason TEXT, role TEXT, at TEXT,
            PRIMARY KEY(station, period, version))
    """)
    db.execute("""
        CREATE TABLE IF NOT EXISTS metering_daily_details(
            station TEXT NOT NULL, period TEXT NOT NULL, version INTEGER NOT NULL, detail TEXT NOT NULL,
            PRIMARY KEY(station, period, version),
            FOREIGN KEY(station, period, version) REFERENCES metering_daily(station, period, version))
    """)
    # 撤回只引用当时的末版，原数值与同版明细不动，也不插入一份空日报。
    db.execute("""
        CREATE TABLE IF NOT EXISTS metering_daily_withdrawals(
            station TEXT NOT NULL, period TEXT NOT NULL, version INTEGER NOT NULL,
            reason TEXT NOT NULL, role TEXT NOT NULL, at TEXT NOT NULL,
            PRIMARY KEY(station, period, version),
            FOREIGN KEY(station, period, version) REFERENCES metering_daily(station, period, version))
    """)
    plan_notes.initialize(db)
    # 独立虚构的月计划和表计读数，初始化不查询发电表，也不以读数推算别的电量。
    for sid, targets, lower, upper in (
        ("S1", (5510231, 5250000, 5300220), 117000, 214000),
        ("S2", (4000552, 3921183, 3988700), 88000, 167000),
    ):
        for m, target in enumerate(targets, 10):
            month = f"2026-{m}"
            db.execute("""INSERT INTO metering_plans(station, period, version, kwh)
                          VALUES (?, ?, 1, ?) ON CONFLICT DO NOTHING""", (sid, month, target))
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
                INSERT INTO metering_daily
                    (station, period, version, exportKwh, importKwh, auxiliaryKwh,
                     limited, curtailedKwh, faultLossKwh)
                VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING
            """, samples)


def _values(kind, row):
    values = {field: row[field] if row else None for field in FIELDS[kind]}
    if values.get("limited") is not None:
        values["limited"] = bool(values["limited"])
    if kind == "daily" and row and row["detail"] is not None:
        details = json.loads(row["detail"])
        for field, key in GRID_TENTHS.items():
            if key in details:
                digit = details.pop(key)
                check(type(digit) is int and 1 <= digit <= 9 and type(values[field]) is int
                      and 0 <= values[field] < 10**9, 500, "请核对上下网电量与同版日报明细")
                values[field] = (values[field] * 10 + digit) / 10
        if details:
            values["details"] = details
    return values


def _select(kind):
    # 明细是该版的完整副本。没有匹配行时不能从旧版补回已清除的字段。
    if kind == "daily":
        return """SELECT r.*, d.detail, w.version AS withdrawn_version, w.reason AS withdrawn_reason,
                         w.role AS withdrawn_role, w.at AS withdrawn_at
                  FROM metering_daily r
                  LEFT JOIN metering_daily_details d
                  ON d.station=r.station AND d.period=r.period AND d.version=r.version
                  LEFT JOIN metering_daily_withdrawals w
                  ON w.station=r.station AND w.period=r.period AND w.version=r.version"""
    return """SELECT r.*, w.version AS withdrawn_version, w.reason AS withdrawn_reason,
                     w.role AS withdrawn_role, w.at AS withdrawn_at
              FROM metering_plans r
              LEFT JOIN metering_plan_withdrawals w
              ON w.station=r.station AND w.period=r.period AND w.version=r.version"""


def _latest(db, sid, kind, first, last):
    # 先取原最大版。撤回不能让旧版重新生效，写入也不能把有历史的日期当作首次填报。
    return {row["period"]: dict(row) for row in db.execute(f"""
        {_select(kind)}
        JOIN (SELECT station, period, MAX(version) AS version FROM metering_{kind}
              WHERE station = ? AND period BETWEEN ? AND ? GROUP BY station, period) latest
        ON r.station=latest.station AND r.period=latest.period AND r.version=latest.version
    """, (sid, first, last))}


def _versions(db, sid, kind, period):
    return [dict(row) for row in db.execute(f"""{_select(kind)}
            WHERE r.station=? AND r.period=? ORDER BY r.version""", (sid, period))]


def _history(db, sid, kind, period, *, current_only=False):
    rows = _versions(db, sid, kind, period)
    check(rows, 404, "记录不存在")
    result, previous = [], None
    for row in rows:
        values = _values(kind, row)
        if row["role"]:
            result.append(dict(before=previous, after=values, version=row["version"],
                               reason=row["reason"], role=row["role"], at=row["at"]))
        if row.get("withdrawn_version") is not None:
            previous = None
            if current_only:
                result.clear()
        else:
            previous = values
    return result


def _valid_kwh(value):
    return type(value) is int and 0 <= value <= 10**9


def _check_kwh(value):
    check(_valid_kwh(value), 400, "电量应为 0 至 1000000000 的整数 kWh")


def _grid_parts(value):
    message = "上下网电量应为 0 至 1000000000 kWh，最多一位小数"
    check(type(value) in (int, float) and 0 <= value <= 10**9, 400, message)
    scaled = Decimal(str(value)) * 10
    check(scaled == scaled.to_integral_value(), 400, message)
    return divmod(int(scaled), 10)


def _details(previous, changes):
    check(isinstance(changes, dict) and changes.keys() <= DETAIL_COLUMNS.keys(),
          400, "请提供有效的生产日报明细对象")
    result = previous.copy()
    for key, value in changes.items():
        if value is None:
            result.pop(key, None)
            continue
        label = DETAIL_COLUMNS[key]
        if key in TEXT_LIMITS:
            value = _text(value, label, TEXT_LIMITS[key], multiline=key in ("onDuty", "brief", "note"))
        elif key in KWH_DETAILS:
            _check_kwh(value)
        else:
            check(type(value) in (int, float) and 0 <= value < float("inf")
                  and Decimal(str(value)).as_tuple().exponent >= -6,
                  400, f"{label}应为非负数，最多保留六位小数")
        result[key] = value
    return result


def _reason(body):
    reason = body.get("reason")
    check(isinstance(reason, str) and reason.strip() and len(reason) <= 1000,
          400, "请填写 1 至 1000 字的依据")
    return reason.strip()


def _reading_values(kind, body, current):
    fields = FIELDS[kind]
    before = _values(kind, current)
    values = {field: body.get(field, before[field]) for field in fields}
    stored = values.copy()
    extra = {}
    for field, value in values.items():
        if kind == "daily" and value is None:
            continue
        if field == "limited":
            check(type(value) is bool, 400, "限电状态无效")
        elif field in GRID_TENTHS:
            stored[field], digit = _grid_parts(value)
            if digit:
                extra[GRID_TENTHS[field]] = digit
            else:
                values[field] = stored[field]
        else:
            _check_kwh(value)
    if kind == "daily":
        details = _details(before.get("details", {}), body.get("details", {}))
        if details:
            values["details"] = details
            extra.update(details)
    check(any(v is not None for v in values.values()), 400, "请至少保留一项读数、限电状态或日报明细")
    check(values != before, 400, "记录内容未变化")
    return values, stored, extra


def _append_values(db, kind, record, body, current):
    values, stored, extra = _reading_values(kind, body, current)
    fields = FIELDS[kind]
    key = (record["stationId"], record["period"], record["version"])
    args = (*key, *(stored[field] for field in fields), record["reason"], record["role"], record["at"])
    db.execute(f"""INSERT INTO metering_{kind}
        (station, period, version, {','.join(fields)}, reason, role, at)
        VALUES ({','.join('?' for _ in args)})""", args)
    if extra:
        db.execute("""INSERT INTO metering_daily_details(station, period, version, detail)
                      VALUES (?, ?, ?, ?)""",
                   (*key, json.dumps(extra, ensure_ascii=False, allow_nan=False)))
    return values


def _save(db, sid, kind, period, role, method, body):
    check(role == "operator", 403, "无电量录入权限")
    writable = set(FIELDS[kind])
    if kind == "daily":
        writable.add("details")
    check(body.keys() <= writable | {"reason", "version"} and body.keys() & writable,
          400, "请选择可修订的电量字段")
    version = body.get("version")
    check(type(version) is int and version >= 0, 400, "请提供记录版本")
    reason = _reason(body)
    if not db.in_transaction:
        db.begin_write()
    current = _latest(db, sid, kind, period, period).get(period)
    check(not current or current.get("withdrawn_version") is None, 409,
          "该日独立日报已撤回，请核对原日期留痕" if kind == "daily" else "该月上网计划已撤回，请核对原月份留痕")
    if method == "POST":
        check(not current, 409, "记录已存在，请刷新")
    else:
        check(current, 404, "记录不存在")
    check(version == (current["version"] if current else 0), 409, "记录已变更，请刷新")
    record = dict(stationId=sid, period=period, version=version + 1, reason=reason, role=role, at=now())
    values = _append_values(db, kind, record, body, current)
    return dict(stationId=sid, period=period, version=version + 1, **values)


def _sum(values):
    # 汇总过程中只在上下网出现小数时转为十进制，保留整数读数和缺报的原有语义。
    present = [Decimal(str(v)) if type(v) is float else v for v in values if v is not None]
    return sum(present) if present else None


def _json_kwh(value):
    if not isinstance(value, Decimal):
        return value
    return int(value) if value == value.to_integral_value() else float(value)


def _metric(months, days):
    """按同一口径的逐月 (计划, 实绩) 汇总，单月沿用相同规则。"""
    plan = _sum(p for p, _ in months)
    actual = _sum(a for _, a in months)
    # 偏差要求全区间逐月配对，完成率只取有正计划且已报的月份。
    paired = all((p is None) == (a is None) for p, a in months)
    comparable = [(p, a) for p, a in months if p is not None and p > 0 and a is not None]
    rate = None
    if comparable:
        percent = Decimal(_sum(a for _, a in comparable)) * 100 / sum(p for p, _ in comparable)
        rate = float(percent.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))
    deviation = actual - plan if paired and plan is not None else None
    return dict(planKwh=plan, actualKwh=_json_kwh(actual), dayCount=days,
                deviationKwh=_json_kwh(deviation), completionRate=rate)


def _daily_rows(db, sid, start, end):
    """两个来源在站内按自然日取并集，缺一侧时保持空值和空版本。"""
    generation = {r["day"]: r for r in db.execute(
        "SELECT day, kwh, version FROM daily WHERE station=? AND day BETWEEN ? AND ?",
        (sid, start, end))}
    return _merge_days(generation, _latest(db, sid, "daily", start, end))


def _active_versions(latest):
    return {period: row for period, row in latest.items() if row.get("withdrawn_version") is None}


def _merge_days(generation, latest):
    readings = _active_versions(latest)
    for day in sorted(generation.keys() | readings.keys()):
        gen, reading = generation.get(day), readings.get(day)
        yield dict(
            date=day, generationKwh=gen["kwh"] if gen else None,
            generationVersion=gen["version"] if gen else None,
            version=reading["version"] if reading else None, **_values("daily", reading))


def period_versions(db, sid, first, last):
    """读取已授权站点在起止月（含首尾）的日报版本，按日期排列，缺报的一侧保留空值。"""
    check(all(isinstance(m, str) and re.fullmatch(MONTH, m) for m in (first, last)) and first <= last,
          400, "请提供有效的起止月份")
    return daily_versions(_daily_rows(db, sid, first + "-01", last + "-31"))


def daily_versions(days):
    return [dict(date=row["date"], generationVersion=row["generationVersion"], version=row["version"])
            for row in days]


def _daily_detail(db, sid, day):
    record = next(_daily_rows(db, sid, day, day), None)
    check(record, 404, "该日暂无生产日报")
    generation = independent = None
    if record["generationVersion"] is not None:
        changes = [dict(before={"generationKwh": row["beforeKwh"]}, after={"generationKwh": row["kwh"]},
                        version=row["version"], role=row["role"], reason=row["reason"], at=row["at"])
                   for row in db.execute("""
                       SELECT beforeKwh,kwh,version,role,reason,at FROM revisions
                       WHERE station=? AND day=? ORDER BY version
                   """, (sid, day))]
        generation = dict(name="发电日报", history=changes)
    if record["version"] is not None:
        independent = dict(name="独立电量日报", history=_history(db, sid, "daily", day, current_only=True))
    return dict(stationId=sid, day=record, sources=dict(generation=generation, independent=independent))


TIME_COLUMNS = {
    "generationFirstAt": "发电日报首次填报（东八区）",
    "generationRevisedAt": "发电日报最近修订（东八区）",
    "independentFirstAt": "独立电量日报首次填报（东八区）",
    "independentRevisedAt": "独立电量日报最近修订（东八区）",
}


def _local_time(at):
    if not at:
        return None
    try:
        stamp = datetime.fromisoformat(at.replace("Z", "+00:00"))
        if stamp.tzinfo:
            return stamp.astimezone(timezone(timedelta(hours=8))).strftime("%Y-%m-%d %H:%M:%S")
    except (ValueError, OverflowError):
        pass
    return None


def _manual_entry(role, reason, at):
    return (role == "operator" and isinstance(reason, str) and bool(reason.strip()) and len(reason) <= 1000
            and isinstance(at, str) and _local_time(at) is not None)


def _complete_reading(row, values):
    # 每版可只报一项，实报零、明确不限电和单独填报的明细均有效。
    if not any(value is not None for value in values.values()) or row["limited"] not in (None, 0, 1):
        return False
    try:
        for field in FIELDS["daily"]:
            if field != "limited" and row[field] is not None:
                _check_kwh(row[field])
        details = values.get("details", {})
        return _details({}, details) == details
    except Problem:
        return False


def _value_trace(kind, sid, period, rows, role):
    """读取原数值链及其边界。撤回以所指末版为键，续号首报另列，不作为普通修订。"""
    versions, events = [], []
    complete = verified = bool(rows)
    first = withdrawn = None
    latest = 0
    for expected, row in enumerate(rows, 1):
        latest = row["version"]
        values = _values(kind, row)
        entry = dict(version=latest, reason=row["reason"], role=row["role"], at=row["at"])
        versions.append(dict(entry, values=values))
        complete = complete and latest == expected
        if kind == "plans":
            complete = complete and _valid_kwh(row["kwh"])
        verified = (verified and complete and _manual_entry(row["role"], row["reason"], row["at"])
                    and (kind == "plans" or _complete_reading(row, values)))
        if latest == 1:
            first = latest
        elif withdrawn == latest - 1:
            first = latest
            events.append(dict(entry, action="reentry", reentryOf=withdrawn, before=None, after=values))
        if row.get("withdrawn_version") is not None:
            withdrawn = latest
            first = None
            reason, withdrawn_role, at = row["withdrawn_reason"], row["withdrawn_role"], row["withdrawn_at"]
            verified = verified and _manual_entry(withdrawn_role, reason, at)
            events.append(dict(action="withdraw", version=latest, reason=reason, role=withdrawn_role,
                               at=at, before=values, after=None))
    active = latest if latest and latest != withdrawn else None
    # 初始化上网计划有可核的数值首版，但没有人工首录依据。跨段还须核实撤回及续报履历。
    if kind == "plans" and (not complete or (withdrawn is not None and not verified)):
        first = None
    return dict(stationId=sid, period=period,
                latestVersion=latest, activeVersion=active,
                firstVersion=first, manualHistoryVerified=verified,
                withdrawalCandidate=verified and active is not None and role == "operator",
                reentryOf=withdrawn if verified and withdrawn == latest else None,
                versions=versions, events=events)


def _daily_trace(sid, period, rows, role):
    return dict(_value_trace("daily", sid, period, rows, role), source="independent",
                supportsWithdrawalAndReentry=True)


def _plan_trace(sid, period, rows, role, *, source="export"):
    trace = _value_trace("plans", sid, period, rows, role)
    first = trace["firstVersion"]
    return dict(trace, source=source, supportsWithdrawalAndReentry=True,
                originalKwh=rows[0]["kwh"] if rows and rows[0]["version"] == 1 else None,
                firstKwh=rows[first - 1]["kwh"] if first is not None else None,
                activeKwh=rows[-1]["kwh"] if trace["activeVersion"] is not None else None,
                lastWithdrawal=next((e for e in reversed(trace["events"]) if e["action"] == "withdraw"), None))


def _plan_event_reference(trace, action, body):
    """只接受当月本源的数值版。已撤月的有效版为空，重录仍须指明原末版。"""
    fields = {"stationId", "period", "source", "version", "confirmed", "reason"}
    fields.update(("firstVersion", "activeKwh") if action == "withdraw" else ("reentryOf", "kwh"))
    check(isinstance(body, dict) and body.keys() == fields and body["confirmed"] is True,
          400, "请明确确认所选单月、单种计划并填写依据")
    check(all(body[key] == trace[key] for key in ("stationId", "period", "source")),
          409, "电站、月份或计划种类已变化，请刷新核对")
    version = trace["latestVersion"]
    check(trace["supportsWithdrawalAndReentry"] and trace["manualHistoryVerified"]
          and type(body["version"]) is int and body["version"] == version and version > 0,
          409, "月计划版本已变更或人工履历不完整，请核对原月留痕")
    ref = dict(stationId=trace["stationId"], period=trace["period"], source=trace["source"],
               action=action, reason=_reason(body))
    if action == "withdraw":
        check(trace["withdrawalCandidate"] and trace["activeVersion"] == version
              and type(body["firstVersion"]) is int and body["firstVersion"] == trace["firstVersion"]
              and _valid_kwh(body["activeKwh"]) and body["activeKwh"] == trace["activeKwh"],
              409, "该月计划已无可撤回记录，或本段首版、原值已变化，请刷新核对")
        return dict(ref, version=version, before={"kwh": trace["activeKwh"]}, after=None)
    check(action == "reentry" and trace["activeVersion"] is None and trace["lastWithdrawal"]
          and type(body["reentryOf"]) is int
          and body["reentryOf"] == trace["reentryOf"] == trace["lastWithdrawal"]["version"] == version,
          409, "该月已无待重录的计划或撤回依据已变化，请核对原月留痕")
    _check_kwh(body["kwh"])
    return dict(ref, version=version + 1, reentryOf=version, before=None, after={"kwh": body["kwh"]})


def _plan_change(db, sid, period, role, action, body, *, source):
    check(role == "operator", 403, "仅运行员可撤回或重新填报月计划")
    if not db.in_transaction:
        db.begin_write()
    # 来源由两条原计划路径确定，不按请求内容选择表。
    if source == "generation":
        trace = generation._read_plan_trace(db, sid, period, role)
        table = "generation_plan_withdrawals"
    else:
        trace = _plan_trace(sid, period, _versions(db, sid, "plans", period), role)
        table = "metering_plan_withdrawals"
    event = _plan_event_reference(trace, action, body)
    event.update(role=role, at=now())
    if action == "withdraw":
        saved = db.execute(f"""INSERT INTO {table}(station, period, version, reason, role, at)
                              VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(station, period, version) DO NOTHING""",
                           (sid, period, event["version"], event["reason"], role, event["at"]))
        check(saved.rowcount == 1, 409, "月计划已变化，请刷新核对")
    elif source == "generation":
        generation._reenter_plan(db, event, trace["lastWithdrawal"]["before"]["kwh"])
    else:
        _append_values(db, "plans", event, body, current=None)
    return event


def _event_reference(trace, action, body):
    required = {"stationId", "period", "source", "version", "confirmed", "reason"}
    if action == "withdraw":
        check(body.keys() == required | {"firstVersion"}, 400, "请核对整份独立日报和本段首版")
    else:
        check(action == "reentry" and body.keys() - {*FIELDS["daily"], "details"} == required | {"reentryOf"},
              400, "请核对原撤回依据和重新填报内容")
    check(body["confirmed"] is True and body["source"] == trace["source"],
          400, "请明确确认仅办理独立日报")
    check(body["stationId"] == trace["stationId"] and body["period"] == trace["period"],
          409, "电站或日报日期已变化，请刷新核对")
    version = trace["latestVersion"]
    check(type(body["version"]) is int and body["version"] == version and trace["manualHistoryVerified"],
          409, "独立日报版本已变化或人工首录履历不完整，请核对原日期留痕")
    ref = dict(stationId=trace["stationId"], period=trace["period"], source=trace["source"], action=action)
    if action == "withdraw":
        check(trace["withdrawalCandidate"] and trace["activeVersion"] == version
              and type(body["firstVersion"]) is int and body["firstVersion"] == trace["firstVersion"],
              409, "该日已无可撤回的独立日报或本段首版已变化，请刷新核对")
        return dict(ref, version=version)
    # 站点、原日和被撤回版唯一指向一次撤回，续号后该依据随即失效。
    check(trace["activeVersion"] is None and type(body["reentryOf"]) is int
          and body["reentryOf"] == trace["reentryOf"] == version,
          409, "该日已无待重录的撤回记录，请刷新核对")
    return dict(ref, version=version + 1, reentryOf=version)


def _daily_change(db, sid, period, role, action, body):
    check(role == "operator", 403, "无电量录入权限")
    if not db.in_transaction:
        db.begin_write()
    trace = _daily_trace(sid, period, _versions(db, sid, "daily", period), role)
    event = _event_reference(trace, action, body)
    event.update(reason=_reason(body), role=role, at=now())
    if action == "withdraw":
        db.execute("""INSERT INTO metering_daily_withdrawals(station, period, version, reason, role, at)
                      VALUES (?, ?, ?, ?, ?, ?)""",
                   (sid, period, event["version"], event["reason"], role, event["at"]))
    else:
        # 重录沿原键续号，但读数和明细都从空白开始，允许与被撤回的原值相同。
        _append_values(db, "daily", event, body, current=None)
    return event


def _project_times(days, generation, independent, first_versions=None):
    # 首报须有本段首版的时间。不能把最早可见的修订或撤回前的首报当作本段首报。
    first_versions = first_versions or {}
    versions = {day["date"]: day for day in days}
    times = {day: dict.fromkeys(TIME_COLUMNS) for day in versions}
    for history, source, field in ((generation, "generation", "generationVersion"),
                                   (independent, "independent", "version")):
        for day, version, at in history:
            current = versions.get(day, {}).get(field)
            first = first_versions.get(day, 1) if source == "independent" else 1
            if current is not None and first <= current and version in (first, current):
                key = "FirstAt" if version == first else "RevisedAt"
                times[day][source + key] = _local_time(at)
    return times


def _daily_times(db, sid, days):
    if not days:
        return {}
    bounds = (sid, days[0]["date"], days[-1]["date"])
    generation = []
    if "generation_history" in db.tables():
        generation.extend(db.execute("""
            SELECT period, version, at FROM generation_history
            WHERE station=? AND period BETWEEN ? AND ? AND version=1 AND beforeKwh IS NULL
        """, bounds))
    generation.extend(db.execute("""
        SELECT r.day, r.version, r.at FROM revisions r
        JOIN daily d ON d.station=r.station AND d.day=r.day AND d.version=r.version
        WHERE r.station=? AND r.day BETWEEN ? AND ? AND r.version>1
    """, bounds))
    independent = db.execute("""
        SELECT r.period, r.version, r.at, COALESCE(w.last_version, 0)+1 FROM metering_daily r
        LEFT JOIN (SELECT station, period, MAX(version) AS last_version FROM metering_daily_withdrawals
                   WHERE station=? AND period BETWEEN ? AND ? GROUP BY station, period) w
        ON w.station=r.station AND w.period=r.period
        WHERE r.station=? AND r.period BETWEEN ? AND ? AND r.role IS NOT NULL
          AND (r.version=COALESCE(w.last_version, 0)+1 OR r.version=(SELECT MAX(m.version)
               FROM metering_daily m WHERE m.station=r.station AND m.period=r.period))
    """, bounds + bounds).fetchall()
    first_versions = {day: first for day, _, _, first in independent}
    return _project_times(days, generation, (row[:3] for row in independent), first_versions)


def _daily_export(sid, rows, label, unit, times=None):
    def amount(value):
        if value is None or unit == "kwh":
            return value
        precision = 5 if type(value) is float else 4
        return f"{Decimal(str(value)) / 10000:.{precision}f}"

    suffix = "（万 kWh）" if unit == "wan" else "（kWh）"
    output = io.StringIO(newline="")
    writer = csv.writer(output)
    header = ["电站（虚构样例）", "日期", "发电量" + suffix, "上网电量" + suffix,
              "下网电量" + suffix, "综合厂用电量" + suffix, "限电状态",
              "限电量" + suffix, "故障损失电量" + suffix, "发电日报版本", "独立电量日报版本"]
    # 只在结果含有新损失项时追加两列，保留旧日报的列数和顺序。实报零也算已填。
    keys = {key for row in rows for key in row.get("details", {})}
    columns = BASE_DETAIL_COLUMNS if keys else {}
    if keys.intersection(LOSS_COLUMNS):
        columns = DETAIL_COLUMNS
    header.extend(title + suffix if key in KWH_DETAILS else title for key, title in columns.items())
    if times is not None:
        header[1] = "填报日期（日报所属日，东八区）"
        header.extend(TIME_COLUMNS.values())
    writer.writerow(header)
    for row in rows:
        details = row.get("details", {})
        extra = [amount(details.get(key)) if key in KWH_DETAILS else _csv_cell(details.get(key))
                 for key in columns]
        if times is not None:
            extra.extend(times[row["date"]][key] for key in TIME_COLUMNS)
        writer.writerow([sid, row["date"], amount(row["generationKwh"]), amount(row["exportKwh"]),
                         amount(row["importKwh"]), amount(row["auxiliaryKwh"]),
                         {True: "限电", False: "未限电", None: ""}[row["limited"]],
                         amount(row["curtailedKwh"]), amount(row["faultLossKwh"]),
                         row["generationVersion"], row["version"], *extra])
    return f"{sid}-{label}-{unit}.csv", "text/csv", "\ufeff" + output.getvalue()


def _group_days(months, days):
    grouped = {month: [] for month in months}
    for day in days:
        grouped[day["date"][:7]].append(day)
    return grouped


def _export_plans(db, sid, first, last):
    return _active_versions(_latest(db, sid, "plans", first, last))


def _plans(db, sid, first, last):
    return generation.active_plans(db, sid, first, last), _export_plans(db, sid, first, last)


def _month_data(db, sid, months):
    first, last = months[0], months[-1]
    plans, targets = _plans(db, sid, first, last)
    grouped = _group_days(months, _daily_rows(db, sid, first + "-01", last + "-31"))

    rows = []
    for month, days in grouped.items():
        target = targets.get(month)
        kwh, version = plans.get(month, (None, 0))
        plan = {"generation": kwh, "export": target["kwh"] if target else None}
        metrics = {}
        for kind in TYPES:
            values = [day[kind + "Kwh"] for day in days if day[kind + "Kwh"] is not None]
            metrics[kind] = _metric([(plan.get(kind), _sum(values))], len(values))
        flags = [day["limited"] for day in days if day["limited"] is not None]
        analysis = dict(limitedDays=_sum(flags), flagDays=len(flags),
                        curtailedKwh=_sum(day["curtailedKwh"] for day in days),
                        curtailedDays=sum(day["curtailedKwh"] is not None for day in days),
                        faultLossKwh=_sum(day["faultLossKwh"] for day in days),
                        faultLossDays=sum(day["faultLossKwh"] is not None for day in days))
        rows.append(dict(month=month, metrics=metrics, analysis=analysis,
                         calendarDays=calendar.monthrange(int(month[:4]), int(month[5:]))[1],
                         generationPlanVersion=version, exportPlanVersion=target["version"] if target else None))
    return rows, grouped


def metric_total(parts):
    """计量年报和按完成情况筛选后的报表共用同一口径。"""
    return _metric([(p["planKwh"], p["actualKwh"]) for p in parts],
                   sum(p["dayCount"] for p in parts))


def _total(rows):
    metrics = {kind: metric_total([row["metrics"][kind] for row in rows]) for kind in TYPES}
    return dict(metrics=metrics, calendarDays=sum(row["calendarDays"] for row in rows),
                analysis={k: _sum(row["analysis"][k] for row in rows) for k in rows[0]["analysis"]})


def _param(query, key, default, pattern):
    values = query.get(key, [default])
    check(len(values) == 1 and re.fullmatch(pattern, values[0]), 400, f"{key} 参数无效")
    return values[0]


def _report_date(value):
    check(re.fullmatch(MONTH + r"-[0-9]{2}", value), 400, "日报日期无效，请使用 YYYY-MM-DD")
    try:
        return date.fromisoformat(value)
    except ValueError:
        raise Problem(400, "日报日期无效") from None


def _monthly(db, sid, query):
    check(set(query) <= {"month"})
    month = _param(query, "month", "2026-11", MONTH)
    rows, grouped = _month_data(db, sid, [month])
    return monthly_report(sid, rows[0], grouped[month])


def monthly_report(sid, row, days):
    report = dict(stationId=sid, **row, days=days)
    report["snapshot"] = report_snapshot(report)
    return report


def _annual(db, sid, query):
    check(set(query) <= {"year", "startMonth", "endMonth"})
    year = _param(query, "year", "2026", YEAR)
    start = int(_param(query, "startMonth", "1", r"0?[1-9]|1[0-2]"))
    end = int(_param(query, "endMonth", "12", r"0?[1-9]|1[0-2]"))
    check(start <= end, 400, "起始月不能晚于结束月")
    months = [f"{year}-{m:02}" for m in range(start, end + 1)]
    rows, grouped = _month_data(db, sid, months)
    return dict(stationId=sid, year=year, months=rows, total=_total(rows)), grouped


def _annual_plans(db, sid):
    """只按计划确定有记录的年份，跨年列表不取日报。"""
    plans, targets = _plans(db, sid, "1000-01", "9999-12")
    result = _plan_rows(sid, {month: kwh for month, (kwh, _) in plans.items()}, targets)
    notes = plan_notes.read_years(db, sid, [row["year"] for row in result])
    for row in result:
        row["planNotes"] = notes[row["year"]]
    return dict(stationId=sid, years=result)


def _plan_rows(sid, plans, targets):
    years = sorted({m[:4] for m in plans.keys() | targets.keys() if re.fullmatch(MONTH, m)}, reverse=True)
    result = []
    for year in years:
        months = []
        for number in range(1, 13):
            month = f"{year}-{number:02}"
            target = targets.get(month)
            metrics = dict(generation=dict(planKwh=plans.get(month)),
                           export=dict(planKwh=target["kwh"] if target else None))
            months.append(dict(month=month, exportPlanVersion=target["version"] if target else None,
                               metrics=metrics))
        totals = {kind: dict(planKwh=_sum(row["metrics"][kind]["planKwh"] for row in months))
                  for kind in plan_notes.KINDS}
        result.append(dict(stationId=sid, year=year, months=months, total=dict(metrics=totals)))
    return result


def annual_with_days(db, sid, query, role):
    """供站内报表在本次读取中复用逐日来源，年报接口仍只返回汇总。"""
    check(station_allowed(db, role, sid), 403, "无该站权限")
    return _annual(db, sid, query)


def _daily_range(db, sid, query):
    check("month" not in query, 400, "日报区间查询和限电筛选不能与月份混用")
    check(set(query) <= {"startDate", "endDate", "curtailed"}, 400, "日报区间查询参数无效")
    check(len(query.get("startDate", ())) == len(query.get("endDate", ())) == 1,
          400, "请各提供一次起止日报日期 startDate 和 endDate")
    start, end = query["startDate"][0], query["endDate"][0]
    # 存储的日期即东八区日报业务日，只按自然日计数，包含两端。
    count = (_report_date(end) - _report_date(start)).days + 1
    check(count > 0, 400, "起始日报日期不能晚于结束日期")
    check(count <= MAX_DAILY_DAYS, 400, f"本机单次最多查询 {MAX_DAILY_DAYS} 个自然日（含起止日期）")

    flag = "all"
    if "curtailed" in query:
        values = query["curtailed"]
        check(len(values) == 1 and values[0] in LIMITED_FILTERS,
              400, "限电筛选 curtailed 仅接受 true、false 或 null")
        flag = values[0]
    # 先绑定整个日期区间，限电状态改动后又改回也会留下新版本。
    report = dict(stationId=sid, startDate=start, endDate=end, days=list(_daily_rows(db, sid, start, end)))
    report["snapshot"] = report_snapshot(dict(report, curtailed=flag))
    if flag != "all":
        report["days"] = [row for row in report["days"] if row["limited"] is LIMITED_FILTERS[flag]]
    return report


def handle(db, method, sid, tail, query, role, body):
    check(station_allowed(db, role, sid), 403, "无该站权限")
    if not tail:
        check(method == "GET", 405, "月报仅支持查询")
        return _monthly(db, sid, query)
    if tail == ["annual-plans"]:
        check(method == "GET", 405, "年度计划仅支持查询")
        check(not query, 400, "跨年计划列表不接受查询参数")
        return _annual_plans(db, sid)
    if tail[0] == "annual-plans" and len(tail) in (2, 4):
        year = tail[1]
        check(not query and re.fullmatch(YEAR, year), 400, "请指定四位计划年度")
        if len(tail) == 2:
            check(method == "GET", 405, "年度计划仅支持查询")
            report = _annual(db, sid, {"year": [year]})[0]
            report["planNotes"] = plan_notes.read(db, sid, year)
            return report
        if tail[3] == "note":
            check(method == "PUT", 405, "请提交年度计划备注")
            return plan_notes.save(db, sid, year, tail[2], role, body)
    if tail == ["annual"]:
        check(method == "GET", 405, "年报仅支持查询")
        return _annual(db, sid, query)[0]
    if tail in (["daily"], ["daily", "times"], ["daily", "export"]):
        check(method == "GET", 405, "合并日报仅支持查询和导出")
        if tail == ["daily"]:
            return _daily_range(db, sid, query)
        filters = query.copy()
        requested = filters.pop("snapshot", None)
        export = tail == ["daily", "export"]
        if export:
            unit = _param(filters, "unit", "kwh", r"kwh|wan")
            filters.pop("unit", None)
            include_times = filters.pop("includeTimes", None)
            check(include_times in (None, ["1"]), 400, "填报时间导出参数无效")
        if set(filters) <= {"month"}:
            report = _monthly(db, sid, filters)
            label = f"{report['month']}-daily"
        else:
            report = _daily_range(db, sid, filters)
            flag = filters.get("curtailed", ["all"])[0]
            label = f"{report['startDate']}-{report['endDate']}-daily-{flag}"
        check_snapshot(requested, report["snapshot"])
        if not export:
            return dict(stationId=sid, snapshot=report["snapshot"], times=_daily_times(db, sid, report["days"]))
        times = _daily_times(db, sid, report["days"]) if include_times else None
        return _daily_export(sid, report["days"], label, unit, times)
    if len(tail) == 3 and tail[0] == "plans" and tail[2] in ("withdraw", "reentry"):
        check(not query and re.fullmatch(MONTH, tail[1]), 400, "请指定单个有效计划月份")
        check(method == "POST", 405, "请提交上网月计划办理确认")
        return _plan_change(db, sid, tail[1], role, tail[2], body, source="export")
    if len(tail) == 3 and tail[0] == "daily" and tail[2] in ("withdraw", "reentry"):
        check(not query)
        _report_date(tail[1])
        check(method == "POST", 405, "请提交独立日报办理确认")
        return _daily_change(db, sid, tail[1], role, tail[2], body)
    if tail[0] in FIELDS and (len(tail) == 2 or len(tail) == 3 and tail[2] in ("history", "trace")):
        check(not query)
        kind, period = tail[:2]
        if kind == "plans":
            check(re.fullmatch(MONTH, period), 400, "计划月份无效")
        else:
            _report_date(period)
        if len(tail) == 3:
            if tail[2] == "trace":
                check(method == "GET", 405, "上网月计划留痕仅支持查询" if kind == "plans" else "独立日报留痕仅支持查询")
                trace = _plan_trace if kind == "plans" else _daily_trace
                return trace(sid, period, _versions(db, sid, kind, period), role)
            check(method == "GET", 405, "历史仅支持查询")
            return _history(db, sid, kind, period)
        if kind == "daily" and method == "GET":
            detail = _daily_detail(db, sid, period)
            detail["times"] = _daily_times(db, sid, [detail["day"]])[period]
            return detail
        check(method in ("POST", "PUT"), 405, "请新增或修订记录")
        return _save(db, sid, kind, period, role, method, body)
    raise Problem(404, "资源不存在")
