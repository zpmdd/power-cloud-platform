"""按周或月导出汇总及可逐项核对的 CSV 明细。"""
import csv
import io
import unicodedata

from .overview import overview
from .reports import METRICS, period, report_rows


STATION_METRICS = {
    "events": ("不安全事件", "发生日"),
    "work": ("工作票档案", "归档日，含作废留档"),
    "operation": ("操作票档案", "归档日，含作废留档"),
    "patrols": ("巡检派发", "首次派发日"),
}
STATUS_LABELS = {
    "inspections": {"executed": "已检查", "archived": "已归档"},
    "hazards": {"registered": "待整改", "submitted": "待复查", "returned": "已退回",
                "archived": "已销号"},
    "events": {"reported": "已登记", "analyzed": "已初步分析", "investigated": "已调查",
               "planned": "措施已记录", "submitted": "待评估", "returned": "已退回",
               "evaluated": "待结案", "closed": "已结案"},
    "patrols": {"assigned": "待填报", "submitted": "待审核", "returned": "已退回",
                "archived": "已归档"},
    "tickets": {"archived": "已归档", "voided": "已作废"},
}


def _cell(value):
    # CSV 分隔符与引号交由 writer 处理，可能被表格软件解释为公式的文本单独标记。
    text = str(value)
    normalized = unicodedata.normalize("NFKC", text).lstrip()
    if normalized.startswith(("=", "+", "-", "@")):
        return "'" + text
    return text


def export_report(db, sid, filters, *, include_ticket_details=False):
    dates = period(filters)
    project = filters.get("project")
    extended = include_ticket_details and not project
    start, end = dates["startDate"], dates["endDate"]
    metrics = METRICS.copy()
    groups = {key: [] for key in metrics}
    for key, item in report_rows(db, sid, dates, project):
        groups[key].append(item)

    if not project:
        station = overview(db, sid, start, end, include_project=True, include_ticket_details=extended)
        metrics.update(STATION_METRICS)
        groups["events"] = station["events"]
        groups["patrols"] = station["inspections"]
        for kind in ("work", "operation"):
            groups[kind] = [row for row in station["tickets"] if row["type"] == kind]

    output = io.StringIO(newline="")
    writer = csv.writer(output, quoting=csv.QUOTE_ALL)

    def write_row(row, ticket_time=""):
        writer.writerow((*row, ticket_time) if extended else row)

    write_row(("站点（虚构样例）", "周期", "开始日期", "结束日期", "统计范围", "筛选项目部",
               "行类型", "指标", "统计依据", "数量", "业务日期", "编号", "标题", "当前状态",
               "版本", "记录项目部"), "票据完成时间（东八区）")
    scope = "项目部（不含本站概览）" if project else "本站全部"
    common = (sid, dates["period"], start, end, scope, _cell(project or ""))
    for key, (label, basis) in metrics.items():
        write_row((*common, "汇总", label, basis, len(groups[key]), "", "", "", "", "", ""))
    for key, (label, basis) in metrics.items():
        for item in sorted(groups[key], key=lambda row: row["date"], reverse=True):
            ticket = extended and key in ("work", "operation")
            name = item.get("project", "来源无项目部字段") or ("未记录" if ticket else "未填项目部")
            status = item.get("status", "")
            label_map = STATUS_LABELS.get("tickets" if ticket else item.get("kind", key), {})
            completed = _cell(item["completedAt"] or "未记录") if ticket else ""
            write_row((*common, "明细", label, basis, "", item["date"], _cell(item["id"]),
                       _cell(item["title"]), _cell(label_map.get(status, status)),
                       _cell(item.get("version", "")), _cell(name)), completed)
    return f"{sid}-safety-{dates['period']}.csv", "text/csv", "\ufeff" + output.getvalue()
