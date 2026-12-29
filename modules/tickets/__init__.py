"""电力云平台 · 只读的虚构两票档案和独立的本地资料登记。"""
import base64
import calendar
import csv
import io
import re
import unicodedata
from datetime import date, datetime

from domain import Problem, station_allowed, station_by_id, STATIONS, check

from . import registrations
from .pdf import render_pdf


TYPES = {"work": "工作票", "operation": "操作票"}
STATUSES = {"archived": "已归档", "voided": "已作废"}
STATION_NAMES = {site["id"]: site["name"] for site in STATIONS}

# 预置虚构档案的补充登记。完成时间逐票独立给出，允许完成和归档分属不同月份。
SAMPLE_PROJECTS = {
    "S1": ("示例一部（虚构）", "示例一站综合项目部（虚构）"),
    "S2": ("示例二部（虚构）", "示例二站综合项目部（虚构）"),
}
SAMPLE_COMPLETIONS = {
    "S1-O-20261018": "2026-10-15T09:20:00+08:00",
    "S1-W-20261026": "2026-10-23T16:45:00+08:00",
    "S1-O-20261118": "2026-10-31T17:30:00+08:00",
    "S1-W-20261126": "2026-11-24T14:35:20+08:00",
    "S1-O-20261218": "2026-11-30T23:59:59+08:00",
    "S1-W-20261226": "2026-12-21T11:10:00+08:00",
    "S2-O-20261018": "2026-10-12T13:15:00+08:00",
    "S2-W-20261026": "2026-10-22T10:25:00+08:00",
    "S2-O-20261118": "2026-11-01T00:00:00+08:00",
    "S2-W-20261126": "2026-11-23T15:50:00+08:00",
    "S2-O-20261218": "2026-12-16T16:40:00+08:00",
    "S2-W-20261226": "2026-12-24T09:05:00+08:00",
}

# 虚构原票逐项登记（细分票种、业务状态、合格栏、备注），空项不作推断。
SAMPLE_BUSINESS = {
    "S1-W-20261005": ("电气第二种工作票", None, None, None),
    "S1-O-20261012": ("模拟操作票", None, None, None),
    "S1-O-20261018": ("模拟操作票", "已完成", True, None),
    "S1-W-20261026": ("电气第一种工作票", "已完成", False, "目录样例（虚构）"),
    "S1-W-20261105": ("电气第二种工作票", None, None, "图册样例（虚构）"),
    "S1-O-20261112": ("模拟操作票", None, None, None),
    "S1-O-20261118": ("模拟操作票", "已完成", False, "看板样例（虚构）"),
    "S1-W-20261126": ("电气第一种工作票", "已完成", True, None),
    "S1-W-20261205": ("电气第一种工作票", None, None, None),
    "S1-O-20261218": ("模拟操作票", "已完成", None, "跨月样例（虚构）"),
    "S1-W-20261226": ("电气第二种工作票", "已完成", True, None),
    "S2-W-20261005": ("电气第一种工作票", None, None, None),
    "S2-O-20261018": ("模拟操作票", None, None, "展示样例（虚构）"),
    "S2-W-20261026": ("电气第一种工作票", "已完成", True, None),
    "S2-O-20261112": ("模拟操作票", None, None, None),
    "S2-O-20261118": ("模拟操作票", "已完成", True, None),
    "S2-W-20261126": ("电气第一种工作票", "已完成", None, "目录样例（虚构）"),
    "S2-W-20261205": ("电气第一种工作票", None, None, None),
    "S2-O-20261212": ("模拟操作票", None, None, None),
    "S2-O-20261218": ("模拟操作票", "已完成", True, None),
    "S2-W-20261226": ("电气第一种工作票", "已完成", False, None),
}


def _samples():
    for sid in STATION_NAMES:
        first, second = SAMPLE_PROJECTS[sid]
        for month in ("2026-10", "2026-11", "2026-12"):
            for day, kind, title, status, project in (
                (5, "work", "设备图册整理", "voided", first),
                (12, "operation", "演示看板切换", "voided", second),
                (18, "operation", "模拟数据展示", "archived", first),
                (26, "work", "档案目录核对", "archived", second),
            ):
                archived = f"{month}-{day:02}"
                ticket_id = f"{sid}-{kind[0].upper()}-{archived.replace('-', '')}"
                subtype, business_status, qualified, remark = SAMPLE_BUSINESS.get(ticket_id, (None, None, None, None))
                yield dict(stationId=sid, id=ticket_id, type=kind, title=title + "（虚构）",
                           archivedOn=archived, status=status, project=project,
                           subtype=subtype, businessStatus=business_status, qualified=qualified, remark=remark,
                           completedAt=SAMPLE_COMPLETIONS.get(ticket_id) if status == "archived" else None)


SAMPLES = {(item["stationId"], item["id"]): item for item in _samples()}


def initialize(db):
    """先建表，再写入虚构来源索引。本地登记不预填。"""
    db.execute("""
        CREATE TABLE IF NOT EXISTS tickets_archive(
            stationId TEXT NOT NULL, id TEXT NOT NULL, type TEXT NOT NULL,
            title TEXT NOT NULL, archivedOn TEXT NOT NULL,
            PRIMARY KEY(stationId, id))
    """)
    registrations.initialize(db)
    db.executemany(
        "INSERT INTO tickets_archive (stationId,id,type,title,archivedOn) "
        "VALUES(:stationId,:id,:type,:title,:archivedOn) ON CONFLICT DO NOTHING", SAMPLES.values(),
    )


def _ticket(row):
    # 同号不同内容的历史条目也没有来源，不能套用样例的补充登记。
    record = dict(row)
    sample = SAMPLES.get((record["stationId"], record["id"]))
    matched = sample and all(sample[key] == value for key, value in record.items())
    record["status"] = sample["status"] if matched else "archived"
    for key in ("project", "completedAt", "subtype", "businessStatus", "qualified", "remark"):
        record[key] = sample[key] if matched else None
    return record


def _archive_ticket(db, sid, ticket_id):
    row = db.execute(
        "SELECT id,stationId,type,title,archivedOn FROM tickets_archive "
        "WHERE stationId=? AND id=?", (sid, ticket_id),
    ).fetchone()
    check(row, 404, "档案不存在")
    return _ticket(row)


def _options(db, sid, key):
    rows = db.execute("SELECT id,stationId,type,title,archivedOn FROM tickets_archive WHERE stationId=?",
                      (sid,))
    return sorted({item[key] for item in map(_ticket, rows) if item[key]})


def _period(filters):
    start, end = filters.get("startDate"), filters.get("endDate")
    if start or end:
        check("month" not in filters, 400, "请选择归档月份或日期范围其中一种")
        for day in (start, end):
            if day:
                try:
                    check(date.fromisoformat(day).isoformat() == day, 400, "归档日期无效")
                except ValueError:
                    raise Problem(400, "归档日期无效") from None
        check(not start or not end or start <= end, 400, "开始日期不能晚于结束日期")
        return start or "0001-01-01", end or "9999-12-31"
    if "month" not in filters and filters.keys() & {"number", "project", "subtype", "completedFrom", "completedTo"}:
        return "0001-01-01", "9999-12-31"
    month = filters.get("month", "2026-11")
    check(re.fullmatch(r"[1-9][0-9]{3}-(0[1-9]|1[0-2])", month), 400, "归档月份无效")
    last_day = calendar.monthrange(int(month[:4]), int(month[5:]))[1]
    return month + "-01", f"{month}-{last_day}"


def _completion_limit(value, *, upper=False):
    """以东八区比较，日期、分钟和秒均包含输入的完整时间单位。"""
    if value is None:
        return None
    message = "完成时间须为有效日期或东八区日期时间"
    check(re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}(T[0-9]{2}:[0-9]{2}(:[0-9]{2})?(\+08:00)?)?", value),
          400, message)
    local = value.removesuffix("+08:00")
    try:
        stamp = datetime.fromisoformat(local)
    except ValueError:
        raise Problem(400, message) from None
    if upper and len(local) == 10:
        stamp = stamp.replace(hour=23, minute=59, second=59)
    elif upper and len(local) == 16:
        stamp = stamp.replace(second=59)
    return stamp.isoformat() + "+08:00"


def _archive_rows(db, sid, start, end, *, kind=None, number="", keyword=""):
    sql = ("SELECT id,stationId,type,title,archivedOn FROM tickets_archive "
           "WHERE stationId=? AND archivedOn BETWEEN ? AND ?")
    args = [sid, start, end]
    if kind is not None:
        sql += " AND type=?"
        args.append(kind)
    if number:
        sql += " AND instr(lower(id),lower(?))>0"
        args.append(number)
    if keyword:
        sql += " AND (instr(lower(id),lower(?))>0 OR instr(title,?)>0)"
        args.extend((keyword, keyword))
    rows = db.execute(sql + " ORDER BY archivedOn DESC,id", args)
    return map(_ticket, rows)


def archived_between(db, sid, start, end):
    """按归档日含首尾读取本站档案。调用方已校验站点权限、日期及档案表是否存在。"""
    return list(_archive_rows(db, sid, start, end))


def _list(db, sid, query):
    check(query.keys() <= {"month", "startDate", "endDate", "number", "status", "type", "q",
                           "project", "subtype", "completedFrom", "completedTo"},
          400, "不支持该筛选条件")
    for values in query.values():
        check(len(values) == 1 and values[0].strip(), 400, "筛选条件须为单个非空值")
    filters = {key: values[0] for key, values in query.items()}
    start, end = _period(filters)
    project = filters.get("project", "").strip()
    check(len(project) <= 80, 400, "项目部最多 80 个字符")
    subtype = filters.get("subtype", "").strip()
    check(len(subtype) <= 80, 400, "细分票种最多 80 个字符")
    completed_from = _completion_limit(filters.get("completedFrom"))
    completed_to = _completion_limit(filters.get("completedTo"), upper=True)
    check(not completed_from or not completed_to or completed_from <= completed_to,
          400, "完成时间的起点不能晚于终点")
    kind, status = filters.get("type"), filters.get("status")
    check(kind is None or kind in TYPES, 400, "票种无效")
    check(status is None or status in STATUSES, 400, "档案状态无效")
    number = filters.get("number", "").strip()
    check(len(number) <= 60, 400, "档案编号最多 60 个字符")
    keyword = filters.get("q", "").strip()
    check(len(keyword) <= 60, 400, "关键词最多 60 个字符")
    items = []
    for item in _archive_rows(db, sid, start, end, kind=kind, number=number, keyword=keyword):
        if (status and item["status"] != status) or (project and item["project"] != project):
            continue
        if subtype and item["subtype"] != subtype:
            continue
        completed = item["completedAt"]
        if completed_from and (not completed or completed < completed_from):
            continue
        if completed_to and (not completed or completed > completed_to):
            continue
        items.append(item)
    return items


def _filename(item):
    return f"demo-{item['id']}.pdf"


def _cell(value):
    text = unicodedata.normalize("NFKC", value).lstrip()
    return "'" + value if text.startswith(("=", "+", "-", "@")) else value


def _export(db, sid, items, include_details, include_business=False):
    out = io.StringIO(newline="")
    writer = csv.writer(out, quoting=csv.QUOTE_ALL)
    columns = ["站点编号", "电站（虚构样例）", "档案编号", "票种", "档案名称",
               "档案状态", "归档日期", "附件名称"]
    if include_details:
        columns.extend(["项目部", "完成时间（东八区）"])
    if include_business:
        columns.extend(["细分票种", "业务状态", "合格", "备注"])
    writer.writerow(columns)
    for item in items:
        row = [sid, station_by_id(db, sid)["name"], item["id"], TYPES[item["type"]], item["title"],
               STATUSES[item["status"]], item["archivedOn"], _filename(item)]
        if include_details:
            row.extend([item["project"] or "未记录", item["completedAt"] or "未记录"])
        if include_business:
            qualified = {True: "是", False: "否", None: "未提供"}[item["qualified"]]
            row.extend([item["subtype"] or "未提供", item["businessStatus"] or "未提供",
                        qualified, item["remark"] or "未提供"])
        writer.writerow(map(_cell, row))
    return f"{sid}-tickets.csv", "text/csv", "\ufeff" + out.getvalue()


def _pages(ticket, station_name, filename):
    """每页预览与整份附件共用同一组字段和排版。"""
    return (
        dict(heading="档案摘要", fields=[
            ("档案名称", ticket["title"]),
            ("所属电站", station_name),
            ("档案编号", ticket["id"]),
            ("归档日期", ticket["archivedOn"]),
        ]),
        dict(heading="附件索引", fields=[
            ("所属档案", ticket["id"]),
            ("文件名称", filename),
            ("文件内容", "第一页为档案摘要，第二页为附件索引"),
            ("资料来源", "程序生成的虚构档案，无现场记录"),
        ]),
    )


def handle(db, method, sid, tail, query, role, body):
    check(station_allowed(db, role, sid), 403, "无该站权限")
    if tail[:2] == ["local", "registrations"]:
        return registrations.handle(db, method, sid, tail[2:], query, role, body)
    check(method == "GET", 403, "两票档案仅供查阅")
    if not tail:
        return _list(db, sid, query)
    if tail == ["export"]:
        filters = query.copy()
        details = filters.pop("includeDetails", ["0"])
        check(details in (["0"], ["1"]), 400, "清单扩展字段选项无效")
        business = filters.pop("includeBusiness", ["0"])
        check(business in (["0"], ["1"]), 400, "清单业务字段选项无效")
        return _export(db, sid, _list(db, sid, filters), details == ["1"], business == ["1"])
    if tail in (["filters", "projects"], ["filters", "subtypes"]):
        key, label = ("project", "项目部") if tail[1] == "projects" else ("subtype", "细分票种")
        check(not query, 400, label + "列表不支持筛选条件")
        return _options(db, sid, key)

    check(not query, 400, "详情及附件不支持筛选条件")
    ticket = _archive_ticket(db, sid, tail[0])
    station_name = station_by_id(db, sid)["name"]
    filename = _filename(ticket)
    pages = _pages(ticket, station_name, filename)
    attachment = dict(id=ticket["id"] + "-PDF", filename=filename,
                      mediaType="application/pdf", pageCount=len(pages))
    if len(tail) == 1:
        return dict(ticket, stationName=station_name, attachment=attachment)

    check(tail[1:3] == ["attachments", attachment["id"]], 404, "附件不存在")
    label = TYPES[ticket["type"]]
    if len(tail) == 3:
        return filename, attachment["mediaType"], render_pdf(label, pages)
    check(len(tail) == 5 and tail[3] == "pages", 404, "路径不存在")
    check(tail[4] in {str(i) for i in range(1, len(pages) + 1)}, 404, "页码不存在")
    page = int(tail[4])
    data = render_pdf(label, pages, page)
    return dict(pages[page - 1], page=page, pageCount=len(pages),
                pdfBase64=base64.b64encode(data).decode("ascii"))
