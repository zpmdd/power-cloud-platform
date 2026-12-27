"""按屏幕所示单月报表版本，在一个读事务内取得逐日核对所需的来源。"""
import re

from domain import check, now, report_snapshot
from modules import defects, generation, metering
from modules.defects import losses, withdrawals
from modules.defects.timestamps import matches_dates

from .grid import grid_with_days


def _plan_basis(meter, plan, traces):
    """连续性和续报起点由两类计划各自核定，仅取与本月有效版一致的本段首版。"""
    values = dict(generation=None, export=None)
    versions = values.copy()
    sid, month = meter["stationId"], meter["month"]
    for kind, trace in traces.items():
        current = meter["metrics"][kind]["planKwh"]
        version = meter[kind + "PlanVersion"]
        if current is None or (trace["stationId"], trace["period"], trace["source"]) != (sid, month, kind):
            continue
        if (trace["activeVersion"], trace["activeKwh"]) != (version, current):
            continue
        if kind == "generation" and (
                (plan["stationId"], plan["month"]) != (sid, month)
                or (plan["planVersion"], plan["planKwh"]) != (version, current)):
            continue
        first, value = trace["firstVersion"], trace["firstKwh"]
        if first is not None and value is not None:
            versions[kind], values[kind] = first, value
    return dict(firstPlans=values, firstPlanVersions=versions)


def _next_month_loss(db, sid, month, tickets):
    """只有当月存在可分摊的工单时，才汇总本站下月已填量。不返回下月明细。"""
    if month == "9999-12" or not any(type(t["lostKwh"]) is int and t["lostKwh"] > 0 for t in tickets):
        return None
    year, number = map(int, month.split("-"))
    following = f"{year + number // 12:04}-{number % 12 + 1:02}"
    rows = db.execute(f"""
        SELECT d.lostKwh, d.version, {losses.COLUMNS}, d.reportedAt
        FROM defects_records d {losses.JOINS}
        WHERE d.stationId=? AND {withdrawals.ACTIVE}
    """, (sid,))
    total = known = amount = 0
    for row in rows:
        if not matches_dates(row, {"month": following}):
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
    with db.read_snapshot():
        as_of = now()
        grid, grouped = grid_with_days(db, sid, filters, role)
        check(expected == grid["snapshot"], 409, "月报或筛选条件已变更，请刷新后重新核对")
        check(len(grid["months"]) == 1, 400, "当前筛选未选中该月，请查看全部情况")
        month = grid["months"][0]["month"]
        period = {"month": [month]}
        meter = metering.monthly_report(sid, grid["months"][0], grouped[month])
        plan = generation.handle(db, "GET", sid, [], period, role, {})
        traces = {kind: module.handle(db, "GET", sid, ["plans", month, "trace"], {}, role, {})
                  for kind, module in (("generation", generation), ("export", metering))
                  if meter["metrics"][kind]["planKwh"] is not None}
        basis = _plan_basis(meter, plan, traces)
        tickets = defects.handle(db, "GET", sid, ["stats", "report"], period, role, {})
        following = _next_month_loss(db, sid, month, tickets["items"])

    # 报缺日只用于逐日对照。核差无需工单正文、设备信息或照片。
    fields = ("stationId", "id", "version", "reportedAt", "lostKwh")
    losses = dict(stationId=tickets["stationId"], snapshot=tickets["snapshot"],
                  stats={k: tickets["stats"][k] for k in ("stationId", "total")},
                  items=[{k: item[k] for k in fields} for item in tickets["items"]])
    snapshot = report_snapshot(dict(stationId=sid, month=month, grid=expected, meter=meter["snapshot"],
                                    planVersion=plan["planVersion"], **basis,
                                    defects=losses["snapshot"], nextMonthLoss=following))
    return dict(stationId=sid, month=month, asOf=as_of, gridSnapshot=expected, snapshot=snapshot,
                meter=meter, generation=plan, **basis, defects=losses, nextMonthLoss=following)
