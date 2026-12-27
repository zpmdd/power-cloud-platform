"""本机虚构台账的明细与所选时段汇总导出。"""

import csv
import io
import re
import unicodedata

from .progress import LABELS


ORIGINAL_DECIMAL = re.compile(r"[+-]?(0|[1-9][0-9]{0,11})(\.[0-9]{1,4})?")


def _yuan(fen):
    return f"{fen // 100}.{fen % 100:02d}"


def _cell(value):
    text = str(value)
    prefix = unicodedata.normalize("NFKC", text).lstrip().lstrip("\ufeff").lstrip()
    if prefix.startswith(("=", "+", "-", "@")):
        return "'" + text
    return text


def _file(filename, rows, decimals=()):
    stream = io.StringIO(newline="")
    writer = csv.writer(stream, quoting=csv.QUOTE_ALL)
    for row in rows:
        # 只对严格匹配的原单十进制字段保留前导正负号，文本沿用原清理规则。
        writer.writerow([value if i in decimals and ORIGINAL_DECIMAL.fullmatch(value) else _cell(value)
                         for i, value in enumerate(row)])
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

    include = any("original" in row for row in report["records"])
    columns = ("原单标识", "原单考核单位", "原单考核值", "原单金额（元）", "原单总额（元，勿累加）") if include else ()
    show_name = include and any(row.get("original", {}).get("itemName") for row in report["records"])
    if show_name:
        columns += ("原单项目名称",)

    show_progress = any("groupProgress" in row for row in report["records"])
    if show_progress:
        columns += ("整组考核状态",)

    def rows():
        yield ("站点编号（本机虚构台账）", "考核月份", "考核项", "考核单位", "考核值",
               "奖惩类型", "金额（元）", "处理状态", "登记时间", *columns, "版本", "记录编号")
        for row in report["records"]:
            original = row.get("original", {})
            extra = [original.get(key, "") for key in
                     ("reference", "unit", "value", "amountYuan", "totalYuan")] if include else []
            if show_name:
                extra.append(original.get("itemName", ""))
            if show_progress:
                state = row.get("groupProgress")
                extra.append(LABELS[state["status"]] if state else ("未登记" if original else "不适用"))
            yield (sid, row["month"], row["itemName"], row["unit"], row["value"],
                   kinds[row["kind"]], _yuan(row["amountFen"]), statuses[row["status"]],
                   row["registeredAt"], *extra, row["version"], row["id"])

    return _file(f"{sid}-assessments-{period}.csv", rows(), (11, 12, 13) if include else ())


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
