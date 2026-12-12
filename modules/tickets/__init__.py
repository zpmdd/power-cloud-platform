"""电力云平台 · 只读的虚构两票档案。"""
import base64
import re

from domain import SCOPES, STATIONS, check

from .pdf import render_pdf


TYPES = {"work": "工作票", "operation": "操作票"}
SAMPLES = (
    (5, "work", "设备图册整理"),
    (12, "operation", "演示看板切换"),
    (18, "operation", "模拟数据展示"),
    (26, "work", "档案目录核对"),
)


def initialize(db):
    """仅写入虚构索引。附件按站内条目即时生成，无外部文件。"""
    db.execute("""
        CREATE TABLE IF NOT EXISTS tickets_archive(
            stationId TEXT NOT NULL, id TEXT NOT NULL, type TEXT NOT NULL,
            title TEXT NOT NULL, archivedOn TEXT NOT NULL,
            PRIMARY KEY(stationId, id))
    """)
    for station in STATIONS:
        sid = station["id"]
        for month in ("2026-10", "2026-11", "2026-12"):
            for day, kind, title in SAMPLES:
                date = f"{month}-{day:02}"
                ticket_id = f"{sid}-{kind[0].upper()}-{date.replace('-', '')}"
                db.execute(
                    "INSERT OR IGNORE INTO tickets_archive "
                    "(stationId,id,type,title,archivedOn) VALUES(?,?,?,?,?)",
                    (sid, ticket_id, kind, title + "（虚构）", date),
                )


def _list(db, sid, query):
    check(query.keys() <= {"month", "type", "q"}, 400, "不支持该筛选条件")
    for values in query.values():
        check(len(values) == 1 and values[0].strip(), 400, "筛选条件须为单个非空值")
    month = query.get("month", ["2026-11"])[0]
    check(re.fullmatch(r"[1-9][0-9]{3}-(0[1-9]|1[0-2])", month), 400, "归档月份无效")
    kind = query.get("type", [None])[0]
    check(kind is None or kind in TYPES, 400, "票种无效")
    keyword = query.get("q", [""])[0].strip()
    check(len(keyword) <= 60, 400, "关键词最多 60 个字符")
    rows = db.execute(
        "SELECT id,stationId,type,title,archivedOn FROM tickets_archive "
        "WHERE stationId=? AND archivedOn LIKE ? AND (? IS NULL OR type=?) "
        "AND (instr(lower(id),lower(?)) OR instr(title,?)) ORDER BY archivedOn DESC,id",
        (sid, month + "-%", kind, kind, keyword, keyword),
    )
    return [dict(row) for row in rows]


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
    if not tail:
        return _list(db, sid, query)

    check(not query, 400, "详情及附件不支持筛选条件")
    row = db.execute(
        "SELECT id,stationId,type,title,archivedOn FROM tickets_archive "
        "WHERE stationId=? AND id=?", (sid, tail[0]),
    ).fetchone()
    check(row, 404, "档案不存在")
    ticket = dict(row)
    station_name = next(site["name"] for site in STATIONS if site["id"] == sid)
    filename = f"demo-{ticket['id']}.pdf"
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
