"""按上网计划完成情况筛选计量月数据，查询和导出共享相同的结果。"""
import csv
import io
from decimal import Decimal, ROUND_HALF_UP

from domain import check, check_snapshot, report_snapshot
from modules import metering


STATUS = {"behind": "未完成", "reached": "已完成", "unknown": "不可比"}


def _status(metric):
    plan, actual = metric["planKwh"], metric["actualKwh"]
    if plan is None or plan <= 0 or actual is None:
        return "unknown"
    # 百分数显示为 100.00 时，原始读数仍可能差 1 kWh。
    return "behind" if actual < plan else "reached"


def _sum_present(values):
    present = [value for value in values if value is not None]
    return sum(present) if present else None


def _metric_total(parts):
    plan = _sum_present(p["planKwh"] for p in parts)
    actual = _sum_present(p["actualKwh"] for p in parts)
    # 偏差覆盖整个筛选范围。两侧只要有一方单独缺报，就不能直接相减。
    paired = all((p["planKwh"] is None) == (p["actualKwh"] is None) for p in parts)
    deviation = actual - plan if paired and plan is not None else None
    comparable = [p for p in parts if _status(p) != "unknown"]
    rate = None
    if comparable:
        paired_plan = sum(p["planKwh"] for p in comparable)
        paired_actual = sum(p["actualKwh"] for p in comparable)
        percent = Decimal(paired_actual) * 100 / paired_plan
        rate = float(percent.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))
    return dict(planKwh=plan, actualKwh=actual, dayCount=sum(p["dayCount"] for p in parts),
                deviationKwh=deviation, completionRate=rate)


def _total(rows, schema):
    metrics = {kind: _metric_total([r["metrics"][kind] for r in rows])
               for kind in schema["metrics"]}
    analysis = {key: _sum_present(r["analysis"][key] for r in rows)
                for key in schema["analysis"]}
    if not rows:
        analysis.update(flagDays=0, curtailedDays=0, faultLossDays=0)
    return dict(metrics=metrics, analysis=analysis,
                calendarDays=sum(r["calendarDays"] for r in rows))


def _export(report, filename):
    output = io.StringIO(newline="")
    writer = csv.writer(output)
    writer.writerow(["电站（虚构样例）", "月份", "计划上网电量（kWh）", "上网电量（kWh）",
                     "下网电量（kWh）", "上网偏差（kWh）", "上网完成率（可比月，%）",
                     "完成情况", "上网已报天数", "下网已报天数", "自然天数"])
    if report["months"]:
        for row in [*report["months"], report["total"]]:
            supplied, received = row["metrics"]["export"], row["metrics"]["import"]
            rate = supplied["completionRate"]
            writer.writerow([report["stationId"], row.get("month", "合计"),
                             supplied["planKwh"], supplied["actualKwh"], received["actualKwh"],
                             supplied["deviationKwh"], f"{rate:.2f}" if rate is not None else None,
                             STATUS[_status(supplied)] if "month" in row else None,
                             supplied["dayCount"], received["dayCount"], row["calendarDays"]])
    return filename, "text/csv", "\ufeff" + output.getvalue()


def _snapshot(db, annual, status, grouped):
    sid, months = annual["stationId"], annual["months"]
    first, last = months[0]["month"], months[-1]["month"]
    # 年报已有上网计划版本。发电旧计划无历史时为初版，缺计划时为零。
    history = {}
    if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='generation_history'").fetchone():
        history = dict(db.execute("""
            SELECT period, MAX(version) FROM generation_history
            WHERE station=? AND period BETWEEN ? AND ? AND length(period)=7
            GROUP BY period
        """, (sid, first, last)))
    plan_versions = {
        row["month"]: 0 if row["metrics"]["generation"]["planKwh"] is None else history.get(row["month"], 1)
        for row in months
    }
    # 完整年报含站点、年份和规范化的起止月份。按原区间核对，不能遗漏筛选外的修订。
    days = (day for row in months for day in grouped[row["month"]])
    return report_snapshot(dict(grid=annual, status=status, generationPlanVersions=plan_versions,
                                dailyVersions=metering.daily_versions(days)))


def grid_report(db, sid, query, role, export):
    return grid_with_days(db, sid, query, role, export)[0]


def grid_with_days(db, sid, query, role, export=False):
    periods = query.copy()
    expected = periods.pop("snapshot", None) if export else None
    values = periods.pop("status", ["all"])
    check(len(values) == 1 and values[0] in ("all", *STATUS), 400,
          "请指定单个完成情况 all、behind、reached 或 unknown")
    status = values[0]
    # 由计量模块校验起止月，读取独立上网计划和各项最新读数。
    annual, grouped = metering.annual_with_days(db, sid, periods, role)
    snapshot = _snapshot(db, annual, status, grouped)
    if export:
        check_snapshot(expected, snapshot)
    months = annual["months"]
    selected = [row for row in months
                if status == "all" or _status(row["metrics"]["export"]) == status]
    report = dict(annual, months=selected, total=_total(selected, annual["total"]))
    if export:
        span = f"{months[0]['month']}-{months[-1]['month']}"
        return _export(report, f"{sid}-grid-{span}-{status}.csv"), grouped
    report["snapshot"] = snapshot
    return report, grouped
