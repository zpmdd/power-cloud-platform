"""电力云平台 · 任务执行统计的查询条件和虚构演示报表。"""
import csv
import io
import re

from domain import check


def selection(query, export):
    allowed = {"year", "startMonth", "endMonth", "taskType"}
    organization = query.get("organization")
    check(organization is None or organization == ["1"], 400, "组织统计参数应为 1")
    if organization:
        allowed.add("organization")
    if export or organization:
        allowed.add("snapshot")
    check(query.keys() <= allowed and all(len(v) == 1 for v in query.values()),
          400, "请检查任务统计的查询条件，不可重复传参")
    year = query.get("year", ["2026"])[0]
    check(re.fullmatch(r"[1-9][0-9]{3}", year), 400, "请输入四位年度")
    start = query.get("startMonth", ["1"])[0]
    end = query.get("endMonth", ["12"])[0]
    check(all(re.fullmatch(r"0?[1-9]|1[0-2]", m) for m in (start, end)), 400, "月份须在 1 至 12 之间")
    check(int(start) <= int(end), 400, "起始月不能晚于截止月")
    kind = query.get("taskType", ["all"])[0]
    check(kind in ("all", "production", "inspection"), 400, "任务类型无效")
    snapshot = query.get("snapshot", [None])[0]
    check(snapshot is None or re.fullmatch(r"[0-9a-f]{64}", snapshot), 400, "请重新查询任务统计")
    return year, int(start), int(end), kind, snapshot


def export_csv(report):
    def percent(rate):
        return "" if rate is None else f"{rate:.2f}%"

    output = io.StringIO(newline="")
    writer = csv.writer(output)
    split = any(group["summary"].get("withdrawnCount") for group in report["groups"])
    counts = ["巡检累计派发", "巡检有效单", "巡检已撤派"] if split else []
    writer.writerow(["电站（虚构样例）", "统计区间", "任务类型", "归属依据", "月份", "总任务",
                     "执行中（待填报及退回）", "未审核", "已归档（完成）", "已执行（曾提交）",
                     "执行率", "归档率", "当前退回", "累计退回次数", *counts])
    sid, year = report["stationId"], report["year"]
    period = f"{year}-{report['startMonth']:02d} 至 {year}-{report['endMonth']:02d}"
    for group in report["groups"]:
        kind, basis = ("生产", "计划开始月") if group["taskType"] == "production" else ("巡检", "派单月")
        for row in [*group["byMonth"], group["summary"]]:
            status = row["byStatus"]
            extra = []
            if split:
                extra = ([row.get("issuedCount", row["total"]), row["total"], row.get("withdrawnCount", 0)]
                         if group["taskType"] == "inspection" else ["", "", ""])
            writer.writerow([sid, period, kind, basis, row.get("month", "合计"), row["total"],
                             row["inProgressCount"], status["submitted"], status["archived"],
                             row["executedCount"], percent(row["executionRate"]), percent(row["archiveRate"]),
                             status["returned"], row["returnCount"], *extra])
    return f"{sid}-execution-{year}.csv", "text/csv", "\ufeff" + output.getvalue()
