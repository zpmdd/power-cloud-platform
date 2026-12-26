"""按屏幕所示单月报表版本，在一个读事务内取得逐日核对所需的来源。"""
import re

from domain import check, now, report_snapshot
from modules import defects, generation, metering
from modules.defects import losses
from modules.defects.timestamps import in_report_month_sql, matches_dates

from .grid import grid_with_days


def _first_plan(entries, version, current):
    """只在修订连续且末值与本次月计划一致时给出首版。"""
    if not entries or len(entries) != version or entries[-1]["kwh"] != current:
        return None
    previous = None
    for index, row in enumerate(entries, 1):
        value = row["kwh"]
        if (row["version"] != index or row.get("beforeKwh", previous) != previous
                or type(value) is not int or not 0 <= value <= 10**9):
            return None
        previous = value
    return entries[0]["kwh"]


def _first_plans(db, sid, month, role, plan, meter):
    # 旧发电计划的原值来自首次修订前值。上网计划初版没有操作人，历史接口可能省略该行。
    generated = generation.handle(db, "GET", sid, ["plans", month, "history"], {}, role, {})
    exported = [dict(row) for row in db.execute(
        "SELECT version, kwh FROM metering_plans WHERE station=? AND period=? ORDER BY version",
        (sid, month))]
    return {"generation": _first_plan(generated, plan["planVersion"], plan["planKwh"]),
            "export": _first_plan(exported, meter["exportPlanVersion"], meter["metrics"]["export"]["planKwh"])}


def _next_month_loss(db, sid, month, tickets):
    """只有当月存在可分摊的工单时，才汇总本站下月已填量。不返回下月明细。"""
    if month == "9999-12" or not any(type(t["lostKwh"]) is int and t["lostKwh"] > 0 for t in tickets):
        return None
    year, number = map(int, month.split("-"))
    following = f"{year + number // 12:04}-{number % 12 + 1:02}"
    native = getattr(db, "native", False)
    period = "1=1" if native else in_report_month_sql("d.reportedAt")
    rows = db.execute(f"""
        SELECT d.lostKwh, d.version, {losses.COLUMNS}, d.reportedAt
        FROM defects_records d {losses.JOINS}
        WHERE d.stationId=:station AND {period}
    """, {"station": sid, "month": following})
    total = known = amount = 0
    for row in rows:
        if native and not matches_dates(row, {"month": following}):
            continue
        initial, version, proposal, confirmation, matched = row[:5]
        loss = losses.reported(initial, proposal, confirmation, matched)
        if type(version) is not int or version < 1:
            return None
        total += 1
        if loss is not None:
            if type(loss) is not int or not 0 <= loss <= 10**9:
                return None
            amount += loss
            known += 1
    return dict(stationId=sid, month=following, total=total, known=known, reportedKwh=amount if known else None)


def reconcile(db, sid, query, role):
    check(query.keys() == {"year", "startMonth", "endMonth", "status", "snapshot"}
          and all(len(values) == 1 for values in query.values()),
          400, "请提供单月报表的年月、完成情况及快照")
    filters = query.copy()
    expected = filters.pop("snapshot")[0]
    check(re.fullmatch("[0-9a-f]{64}", expected), 400, "报表快照格式无效")
    check(filters["startMonth"][0].zfill(2) == filters["endMonth"][0].zfill(2),
          400, "逐日核对仅支持一个月")

    # HTTP 请求已有事务。直接调用也要固定读取视图，且不能提交外层事务。
    db.execute("SAVEPOINT grid_reconciliation")
    try:
        as_of = now()
        grid, grouped = grid_with_days(db, sid, filters, role)
        check(expected == grid["snapshot"], 409, "月报或筛选条件已变更，请刷新后重新核对")
        check(len(grid["months"]) == 1, 400, "当前筛选未选中该月，请查看全部情况")
        month = grid["months"][0]["month"]
        period = {"month": [month]}
        meter = metering.monthly_report(sid, grid["months"][0], grouped[month])
        plan = generation.handle(db, "GET", sid, [], period, role, {})
        first_plans = _first_plans(db, sid, month, role, plan, meter)
        tickets = defects.handle(db, "GET", sid, ["stats", "report"], period, role, {})
        following = _next_month_loss(db, sid, month, tickets["items"])
    finally:
        db.execute("RELEASE grid_reconciliation")

    # 报缺日只用于逐日对照。核差无需工单正文、设备信息或照片。
    fields = ("stationId", "id", "version", "reportedAt", "lostKwh")
    losses = dict(stationId=tickets["stationId"], snapshot=tickets["snapshot"],
                  stats={k: tickets["stats"][k] for k in ("stationId", "total")},
                  items=[{k: item[k] for k in fields} for item in tickets["items"]])
    snapshot = report_snapshot(dict(stationId=sid, month=month, grid=expected, meter=meter["snapshot"],
                                    planVersion=plan["planVersion"], firstPlans=first_plans,
                                    defects=losses["snapshot"], nextMonthLoss=following))
    return dict(stationId=sid, month=month, asOf=as_of, gridSnapshot=expected, snapshot=snapshot,
                meter=meter, generation=plan, firstPlans=first_plans, defects=losses, nextMonthLoss=following)
