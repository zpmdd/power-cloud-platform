"""电力云平台 · 只读的虚构两票档案。"""
import base64
import calendar
import csv
import io
import re
import unicodedata
from datetime import date

from domain import Problem, SCOPES, STATIONS, check

from .pdf import render_pdf


TYPES = {"work": "工作票", "operation": "操作票"}
STATUSES = {"archived": "已归档", "voided": "已作废"}
STATION_NAMES = {site["id"]: site["name"] for site in STATIONS}


def _samples():
    for sid in STATION_NAMES:
        for month in ("2026-10", "2026-11", "2026-12"):
            for day, kind, title, status in (
                (5, "work", "设备图册整理", "voided"),
                (12, "operation", "演示看板切换", "voided"),
                (18, "operation", "模拟数据展示", "archived"),
                (26, "work", "档案目录核对", "archived"),
            ):
                archived = f"{month}-{day:02}"
                ticket_id = f"{sid}-{kind[0].upper()}-{archived.replace('-', '')}"
                yield dict(stationId=sid, id=ticket_id, type=kind, title=title + "（虚构）",
                           archivedOn=archived, status=status)


SAMPLES = {(item["stationId"], item["id"]): item for item in _samples()}


def initialize(db):
    """仅写入虚构索引。附件按站内条目即时生成，无外部文件。"""
    db.execute("""
        CREATE TABLE IF NOT EXISTS tickets_archive(
            stationId TEXT NOT NULL, id TEXT NOT NULL, type TEXT NOT NULL,
            title TEXT NOT NULL, archivedOn TEXT NOT NULL,
            PRIMARY KEY(stationId, id))
    """)
    db.executemany(
        "INSERT OR IGNORE INTO tickets_archive (stationId,id,type,title,archivedOn) "
        "VALUES(:stationId,:id,:type,:title,:archivedOn)", SAMPLES.values(),
    )


def _ticket(row):
    # 仅给完全匹配的虚构样例附加预设标记。旧库的其他档案保留已归档语义。
    record = dict(row)
    sample = SAMPLES.get((record["stationId"], record["id"]))
    matched = sample and all(sample[key] == value for key, value in record.items())
    record["status"] = sample["status"] if matched else "archived"
    return record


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
    if "number" in filters and "month" not in filters:
        return "0001-01-01", "9999-12-31"
    month = filters.get("month", "2026-11")
    check(re.fullmatch(r"[1-9][0-9]{3}-(0[1-9]|1[0-2])", month), 400, "归档月份无效")
    last_day = calendar.monthrange(int(month[:4]), int(month[5:]))[1]
    return month + "-01", f"{month}-{last_day}"


def _list(db, sid, query):
    check(query.keys() <= {"month", "startDate", "endDate", "number", "status", "type", "q"},
          400, "不支持该筛选条件")
    for values in query.values():
        check(len(values) == 1 and values[0].strip(), 400, "筛选条件须为单个非空值")
    filters = {key: values[0] for key, values in query.items()}
    start, end = _period(filters)
    kind, status = filters.get("type"), filters.get("status")
    check(kind is None or kind in TYPES, 400, "票种无效")
    check(status is None or status in STATUSES, 400, "档案状态无效")
    number = filters.get("number", "").strip()
    check(len(number) <= 60, 400, "档案编号最多 60 个字符")
    keyword = filters.get("q", "").strip()
    check(len(keyword) <= 60, 400, "关键词最多 60 个字符")
    rows = db.execute(
        "SELECT id,stationId,type,title,archivedOn FROM tickets_archive "
        "WHERE stationId=? AND archivedOn BETWEEN ? AND ? AND (? IS NULL OR type=?) "
        "AND instr(lower(id),lower(?)) "
        "AND (instr(lower(id),lower(?)) OR instr(title,?)) ORDER BY archivedOn DESC,id",
        (sid, start, end, kind, kind, number, keyword, keyword),
    )
    return [item for item in map(_ticket, rows) if not status or item["status"] == status]


def _filename(item):
    return f"demo-{item['id']}.pdf"


def _cell(value):
    text = unicodedata.normalize("NFKC", value).lstrip()
    return "'" + value if text.startswith(("=", "+", "-", "@")) else value


def _export(sid, items):
    out = io.StringIO(newline="")
    writer = csv.writer(out, quoting=csv.QUOTE_ALL)
    writer.writerow(("站点编号", "电站（虚构样例）", "档案编号", "票种", "档案名称",
                     "档案状态", "归档日期", "附件名称"))
    for item in items:
        writer.writerow(map(_cell, (sid, STATION_NAMES[sid], item["id"], TYPES[item["type"]],
                                    item["title"], STATUSES[item["status"]], item["archivedOn"],
                                    _filename(item))))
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
    check(sid in SCOPES.get(role, ()), 403, "无该站权限")
    check(method == "GET", 403, "两票档案仅供查阅")
    if not tail or tail == ["export"]:
        items = _list(db, sid, query)
        return _export(sid, items) if tail else items

    check(not query, 400, "详情及附件不支持筛选条件")
    row = db.execute(
        "SELECT id,stationId,type,title,archivedOn FROM tickets_archive "
        "WHERE stationId=? AND id=?", (sid, tail[0]),
    ).fetchone()
    check(row, 404, "档案不存在")
    ticket = _ticket(row)
    station_name = STATION_NAMES[sid]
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
