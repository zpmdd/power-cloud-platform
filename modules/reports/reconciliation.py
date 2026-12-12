"""按屏幕所示单月报表版本，在一个读事务内取得逐日核对所需的来源。"""
import re

from domain import check, now, report_snapshot
from modules import defects, generation, metering

from .grid import grid_report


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
        grid = grid_report(db, sid, filters, role, export=False)
        check(expected == grid["snapshot"], 409, "月报或筛选条件已变更，请刷新后重新核对")
        check(len(grid["months"]) == 1, 400, "当前筛选未选中该月，请查看全部情况")
        month = grid["months"][0]["month"]
        period = {"month": [month]}
        meter = metering.handle(db, "GET", sid, [], period, role, {})
        plan = generation.handle(db, "GET", sid, [], period, role, {})
        tickets = defects.handle(db, "GET", sid, ["stats", "report"], period, role, {})
    finally:
        db.execute("RELEASE grid_reconciliation")

    # 报缺日只用于逐日对照。核差无需工单正文、设备信息或照片。
    fields = ("stationId", "id", "version", "reportedAt", "lostKwh")
    losses = dict(stationId=tickets["stationId"], snapshot=tickets["snapshot"],
                  stats={k: tickets["stats"][k] for k in ("stationId", "total")},
                  items=[{k: item[k] for k in fields} for item in tickets["items"]])
    snapshot = report_snapshot(dict(stationId=sid, month=month, grid=expected, meter=meter["snapshot"],
                                    planVersion=plan["planVersion"], defects=losses["snapshot"]))
    return dict(stationId=sid, month=month, asOf=as_of, gridSnapshot=expected, snapshot=snapshot,
                meter=meter, generation=plan, defects=losses)
