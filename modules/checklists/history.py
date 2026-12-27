"""自定义检查月报的历史检索、分类汇总和导出，全程只读填报快照。"""
import csv
import io
import unicodedata

from domain import check, check_snapshot, report_snapshot


ITEM_FILTERS = ("categoryId", "itemId", "q")
REVIEW_STATUSES = ("pending", "returned", "confirmed")


def matches_review(report, filters):
    if "reviewStatus" not in filters:
        return True
    review = report.get("review")
    return (report["status"] == "submitted" and isinstance(review, dict)
            and review.get("status") == filters["reviewStatus"])


def matching_items(report, filters):
    """按当月名称查找，所有条件必须落在同一个历史项目上。"""
    keyword = filters.get("q", "").casefold()
    return [item for item in report["items"]
            if ("categoryId" not in filters or item["categoryId"] == filters["categoryId"])
            and ("itemId" not in filters or item["id"] == filters["itemId"])
            and (not keyword or keyword in item["name"].casefold() or keyword in item["category"].casefold())]


def _options(reports, months):
    # 同一编号可能改名、转类。按月倒序保留历史名称和归属，不能回查当前目录。
    groups, entries = {}, {}
    for report in reports:
        for item in report["items"]:
            group_id = item["categoryId"]
            group = groups.setdefault(group_id, dict(id=group_id, names=[]))
            entry = entries.setdefault(item["id"], dict(id=item["id"], names=[], categoryIds=[]))
            if item["category"] not in group["names"]:
                group["names"].append(item["category"])
            if item["name"] not in entry["names"]:
                entry["names"].append(item["name"])
            if group_id not in entry["categoryIds"]:
                entry["categoryIds"].append(group_id)
    return dict(projects=sorted({r["project"] for r in reports}), months=months,
                reviewStatuses=list(REVIEW_STATUSES),
                categories=list(groups.values()), items=list(entries.values()))


def _counts():
    return dict(total=0, filled=0, ok=0, issues=0)


def _add(counts, item):
    counts["total"] += 1
    if item["result"] in ("ok", "issue"):
        counts["filled"] += 1
        counts["ok" if item["result"] == "ok" else "issues"] += 1


def _finish(counts):
    counts["unfilled"] = counts["total"] - counts["filled"]
    counts["completionRate"] = round(counts["filled"] * 100 / counts["total"], 2) if counts["total"] else None
    return counts


def _snapshot(sid, filters, submitted):
    """按复核阶段查询时另核当时的复核版本。一般查询仍只核对原表。"""
    normalized = filters.copy()
    if "q" in normalized:
        normalized["q"] = normalized["q"].casefold()
    records = []
    for report, items in submitted:
        if not items:
            continue
        row = dict(id=report["id"], month=report["month"], project=report["project"],
                   submittedAt=report["submittedAt"], version=report["version"],
                   templateVersion=report["templateVersion"], items=items)
        if "reviewStatus" in filters:
            row["reviewVersion"] = report["review"]["version"]
        records.append(row)
    return report_snapshot(dict(stationId=sid, filters=normalized, records=records))


def _in_year(reports, filters):
    if "year" not in filters:
        return reports
    prefix = filters["year"] + "-"
    return [report for report in reports if report["month"].startswith(prefix)]


def history_view(sid, reports, filters):
    """列表保留草稿和已撤回原件，完成情况只计已提交月表的匹配项目。"""
    reports = _in_year(reports, filters)
    records, categories, months, submitted = [], {}, [], []
    summary = dict(_counts(), reportCount=0)
    compare = any(key in filters for key in ITEM_FILTERS)
    for report in reports:
        if any(key in filters and filters[key] != report[key] for key in ("project", "status")):
            continue
        if not matches_review(report, filters):
            continue
        items = matching_items(report, filters)
        if not items:
            continue
        months.append(report["month"])
        if "month" in filters and filters["month"] != report["month"]:
            continue
        record = dict(report)
        del record["items"]
        if compare:
            record["matchingItems"] = items
        matched = _counts()
        for item in items:
            _add(matched, item)
            if report["status"] != "submitted":
                continue
            _add(summary, item)
            key = (item["categoryId"], item["category"])
            group = categories.setdefault(key, dict(_counts(), categoryId=key[0], category=key[1], reports=[]))
            _add(group, item)
            if not group["reports"] or group["reports"][-1]["id"] != report["id"]:
                group["reports"].append(dict(id=report["id"], month=report["month"]))
        record["matched"] = _finish(matched)
        records.append(record)
        if report["status"] == "submitted":
            summary["reportCount"] += 1
            submitted.append((report, items))
    summary["categories"] = [_finish(group) for group in categories.values()]
    view = dict(stationId=sid, options=_options(reports, months), reports=records, summary=_finish(summary),
                snapshot=_snapshot(sid, filters, submitted))
    if "year" in filters:
        view["year"] = filters["year"]
    return view


def _cell(value):
    # 保留原有逗号、引号和换行，另将可能被表格软件解释成公式的文本标为字面量。
    text = str(value)
    for char in unicodedata.normalize("NFKC", text):
        if not char.isspace() and unicodedata.category(char) not in ("Cc", "Cf"):
            if char in "=+-@":
                return "'" + text
            break
    return text


def require_submitted(status):
    check(status != "withdrawn", 409, "草稿已撤回，无法导出")
    check(status == "submitted", 409, "草稿尚未提交，无法导出")


def export_csv(sid, reports, filters, requested=None):
    submitted = [(report, matching_items(report, filters))
                 for report in _in_year(reports, filters) if report["status"] == "submitted"]
    if requested is not None:
        check_snapshot(requested, _snapshot(sid, filters, submitted))
    if "status" in filters:
        require_submitted(filters["status"])
    output = io.StringIO(newline="")
    writer = csv.writer(output, quoting=csv.QUOTE_ALL)
    writer.writerow(("站点（虚构样例）", "项目部", "年月", "填报状态", "提交时间", "填报版本", "模板版本",
                     "类别编号", "检查类别", "类别版本", "项目编号", "检查项目", "项目版本", "检查结果", "备注"))
    count = 0
    for report, items in submitted:
        for item in items:
            values = (sid, report["project"], report["month"], "已提交", report["submittedAt"],
                      report["version"], report["templateVersion"], item["categoryId"], item["category"],
                      item["categoryVersion"], item["id"], item["name"], item["version"],
                      {"ok": "正常", "issue": "异常", "": "待填"}[item["result"]], item["note"])
            writer.writerow([_cell(value) for value in values])
            count += 1
    check(count, 404, "没有符合条件的已提交检查项")
    period = filters.get("month") or filters.get("year")
    suffix = "-" + period if period else ""
    return f"{sid}-checklists{suffix}.csv", "text/csv", "\ufeff" + output.getvalue()
