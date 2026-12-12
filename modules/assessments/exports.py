"""本机虚构台账的明细与所选时段汇总导出。"""

import csv
import io
import unicodedata


def _yuan(fen):
    return f"{fen // 100}.{fen % 100:02d}"


def _cell(value):
    text = str(value)
    prefix = unicodedata.normalize("NFKC", text).lstrip().lstrip("\ufeff").lstrip()
    if prefix.startswith(("=", "+", "-", "@")):
        return "'" + text
    return text


def _file(filename, rows):
    stream = io.StringIO(newline="")
    writer = csv.writer(stream, quoting=csv.QUOTE_ALL)
    for row in rows:
        writer.writerow([_cell(value) for value in row])
    return filename, "text/csv", "\ufeff" + stream.getvalue()


def _period(report, separator="_to_"):
    if report["periodType"] == "range":
        year = report["year"]
        return f"{year}-{report['startMonth']:02}{separator}{year}-{report['endMonth']:02}"
    return report.get("month") or report["year"]


def records_csv(report):
    sid = report["stationId"]
    period = _period(report)
    kinds = {"reward": "奖励", "penalty": "惩罚"}
    statuses = {"pending": "待处理", "confirmed": "已确认"}

    def rows():
        yield ("站点编号（本机虚构台账）", "考核月份", "考核项", "考核单位", "考核值",
               "奖惩类型", "金额（元）", "处理状态", "登记时间", "版本", "记录编号")
        for row in report["records"]:
            yield (sid, row["month"], row["itemName"], row["unit"], row["value"],
                   kinds[row["kind"]], _yuan(row["amountFen"]), statuses[row["status"]],
                   row["registeredAt"], row["version"], row["id"])

    return _file(f"{sid}-assessments-{period}.csv", rows())


def annual_csv(report, group):
    sid = report["stationId"]
    ranged = report["periodType"] == "range"
    period = _period(report, " 至 ")
    label = "考核月份" if group == "month" else "考核单位"

    def rows():
        yield ("站点编号（本机虚构台账）", "月份范围" if ranged else "年度", label, "奖励笔数", "奖励金额（元）",
               "惩罚笔数", "惩罚金额（元）", "待处理笔数", "已确认笔数", "合计笔数")
        for row in [*report[group + "s"], report["total"]]:
            yield (sid, period, row.get(group, "区间合计" if ranged else "全年合计"), row["rewardCount"],
                   _yuan(row["rewardFen"]), row["penaltyCount"], _yuan(row["penaltyFen"]),
                   row["pendingCount"], row["confirmedCount"], row["count"])

    return _file(f"{sid}-assessments-{_period(report)}-{group}.csv", rows())
