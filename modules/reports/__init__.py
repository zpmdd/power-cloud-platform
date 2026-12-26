"""电力云平台电量报表。只读站点的月计划和当前日报。"""
import re
from decimal import Decimal, ROUND_HALF_UP

from domain import Problem, STATIONS, station_allowed, trial_sites, check, check_snapshot, report_snapshot
from modules.sites import assigned_project, project_code, station_attributes

from .grid import grid_report, grid_with_days
from .reconciliation import reconcile


def initialize(db):
    """复用已有计划和日报，无需额外建表或填充数据。"""


def _production_stats(db, site, grouped):
    # 独立的核定、并网容量虚构样例，未维护容量的试建站留空，不能以装机量代填。
    sid = site["id"]
    approved, connected = {"S1": (50, 48), "S2": (38, 35.5)}.get(sid, (None, None))
    zero_days, external = {}, {}
    for month, days in grouped.items():
        reported = [day["generationKwh"] for day in days if day["generationKwh"] is not None]
        zero_days[month] = reported.count(0) if reported else None
        losses = [(day.get("details") or {}).get("externalLossKwh") for day in days]
        reported_losses = [value for value in losses if value is not None]
        external[month] = dict(kwh=sum(reported_losses) if reported_losses else None, days=len(reported_losses))
    return dict(approvedMW=approved, connectedMW=connected, zeroDays=zero_days, external=external,
                province=site.get("region", {}).get("province", {}).get("name"),
                projectId=project_code(db, sid), project=assigned_project(db, sid))


def comparison(db, query, role, scope):
    """在调用方的同一读事务中，按请求顺序读取全部获授权站点。"""
    periods = query.copy()
    ids = periods.pop("station", [])
    expected = periods.pop("snapshot", None)
    statistics = periods.pop("statistics", None)
    check(statistics is None or statistics == ["1"], 400, "统计明细参数应为 1")
    check(ids and all(sid.strip() for sid in ids), 400, "请指定至少一个非空站点")
    check(len(ids) == len(set(ids)), 400, "站点不能重复")
    extra = trial_sites(db) if any(sid.startswith("T") for sid in ids) else []
    catalog = {site["id"]: site for site in STATIONS + extra}
    check(all(sid in scope and sid in catalog and station_allowed(db, role, sid) for sid in ids), 403, "无所选站点权限")
    check(periods.keys() == {"year", "startMonth", "endMonth"}, 400,
          "请指定年份、起始月和结束月，不支持其他筛选条件")

    # 统计明细与上网量复用同一批日读数。默认对照接口保留原返回值和版本。
    stations = []
    for sid in ids:
        site = catalog[sid]
        if statistics:
            grid, grouped = grid_with_days(db, sid, periods, role)
        else:
            grid = grid_report(db, sid, periods, role, export=False)
        row = dict(stationId=sid, name=site["name"], capacityMW=site["capacityMW"],
                   owner=station_attributes(sid, db)["owner"], grid=grid)
        if statistics:
            row["statistics"] = _production_stats(db, site, grouped)
        stations.append(row)
    result = dict(year=periods["year"][0], startMonth=int(periods["startMonth"][0]),
                  endMonth=int(periods["endMonth"][0]), stations=stations)
    result["snapshot"] = report_snapshot(result)
    check_snapshot(expected, result["snapshot"])
    return result


def _read_months(db, sid, first, last):
    # 同一条查询读取两个来源，避免按日报条数重复累加月计划，保留单边缺报月份。
    rows = db.execute("""
        SELECT month, SUM(plan) AS plan, SUM(actual) AS actual, COUNT(actual) AS days
        FROM (
            SELECT month, kwh AS plan, NULL AS actual
            FROM plans
            WHERE station = :sid AND month BETWEEN :first AND :last
            UNION ALL
            SELECT substr(day, 1, 7), NULL, kwh
            FROM daily
            WHERE station = :sid AND day BETWEEN :startDay AND :endDay
        ) monthly_totals
        GROUP BY month
    """, dict(sid=sid, first=first, last=last, startDay=first + "-01", endDay=last + "-31"))
    return {row["month"]: row for row in rows}


def _summary(rows):
    plan = sum(row["plan"] or 0 for row in rows)
    actual = sum(row["actual"] or 0 for row in rows)
    days = sum(row["days"] for row in rows)
    # 偏差要求区间内各月两侧齐全。完成率只使用同月有正计划和实报的值，实报零也计入。
    paired = bool(rows) and all(row["plan"] is not None and row["days"] for row in rows)
    comparable = [row for row in rows if row["days"] and (row["plan"] or 0) > 0]
    rate = None
    if comparable:
        paired_plan = sum(row["plan"] for row in comparable)
        paired_actual = sum(row["actual"] for row in comparable)
        percent = Decimal(paired_actual) * 100 / paired_plan
        rate = float(percent.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))
    return dict(planKwh=plan, actualKwh=actual, dayCount=days,
                hasPlan=any(row["plan"] is not None for row in rows),
                hasData=days > 0, deviationKwh=actual - plan if paired else None,
                completionRate=rate)


def _annual(db, sid, year):
    data = _read_months(db, sid, year + "-01", year + "-12")
    months, seen = [], []
    for n in range(1, 13):
        month = f"{year}-{n:02d}"
        current = [data[month]] if month in data else []
        seen.extend(current)
        months.append(dict(month=month, **_summary(current), cumulative=_summary(seen)))
    return dict(stationId=sid, year=year, months=months, total=months[-1]["cumulative"])


def _period(query, name, default, pattern):
    values = query.get(name, [default])
    check(set(query) <= {name} and len(values) == 1 and re.fullmatch(pattern, values[0]),
          400, f"请传入单个有效的 {name} 参数")
    return values[0]


def handle(db, method, sid, tail, query, role, body):
    check(method == "GET", 405, "报表仅支持查询")
    if not tail:
        month = _period(query, "month", "2026-11", r"[1-9][0-9]{3}-(0[1-9]|1[0-2])")
        data = _read_months(db, sid, month, month)
        return dict(stationId=sid, month=month, **_summary(data.values()))
    if tail == ["annual"]:
        year = _period(query, "year", "2026", r"[1-9][0-9]{3}")
        return _annual(db, sid, year)
    if tail == ["grid", "reconciliation"]:
        return reconcile(db, sid, query, role)
    if tail in (["grid"], ["grid", "export"]):
        return grid_report(db, sid, query, role, export=tail[-1] == "export")
    raise Problem(404, "报表不存在")
