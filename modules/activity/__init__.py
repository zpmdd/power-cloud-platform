"""本机虚构流程的站内操作记录。仅由已鉴权的业务入口在原事务中追加。"""
import re

from domain import station_allowed, check, now


RESOURCES = ("task", "production", "request", "energy", "plan", "asset",
             "organization", "site", "defect", "safety", "hazard", "event", "tool",
             "standard", "inspectionPlan", "gridPlan", "reading", "terminal", "assessment",
             "share", "checkCategory", "checkItem", "monthlyCheck", "training", "certificate",
             "permitDrills", "aerial", "exchange", "imagery")
_MAX_INTEGER = 2**63 - 1
_COLUMNS = ("id", "stationId", "at", "role", "actorId", "resource", "action", "subjectId", "version")


def initialize(db):
    """只建记录表及索引。旧业务数据无法确认操作者，保留原状。"""
    db.execute("""
        CREATE TABLE IF NOT EXISTS activity_records(
            id INTEGER PRIMARY KEY AUTOINCREMENT, stationId TEXT NOT NULL,
            at TEXT NOT NULL, role TEXT NOT NULL, actorId TEXT,
            resource TEXT NOT NULL, action TEXT NOT NULL,
            subjectId TEXT NOT NULL, version INTEGER)
    """)
    db.execute("""
        CREATE INDEX IF NOT EXISTS activity_station
        ON activity_records(stationId, id DESC)
    """)
    db.execute("""
        CREATE INDEX IF NOT EXISTS activity_resource
        ON activity_records(stationId, resource, id DESC)
    """)


def append(db, sid, role, actor_id, resource, action, subject_id, version=None):
    """只传服务端已确认的变更元数据，调用方负责排除预览、重放等无变更情况。"""
    check(isinstance(role, str) and isinstance(sid, str) and station_allowed(db, role, sid),
          403, "无该站权限")
    check(actor_id is None or isinstance(actor_id, str) and re.fullmatch("[0-9a-f]{32}", actor_id),
          400, "操作者公开编号无效")
    check(resource in RESOURCES, 400, "操作分类无效")
    check(isinstance(action, str) and re.fullmatch(r"[\u4e00-\u9fffA-Za-z0-9（）()、· -]{1,40}", action)
          and action == action.strip() and re.search(r"[\u4e00-\u9fff]", action),
          400, "操作标签无效")
    check(isinstance(subject_id, str) and re.fullmatch("[A-Za-z0-9][A-Za-z0-9_:-]{0,79}", subject_id),
          400, "业务编号或日期无效")
    check(version is None or type(version) is int and 0 <= version <= _MAX_INTEGER,
          400, "业务版本无效")
    saved = db.execute("""
        INSERT INTO activity_records(stationId, at, role, actorId, resource, action, subjectId, version)
        VALUES(?, ?, ?, ?, ?, ?, ?, ?)
    """, (sid, now(), role, actor_id, resource, action, subject_id, version))
    # 被触发器跳过时 lastrowid 仍可能指向前一次写入。
    check(saved.rowcount == 1, 503, "操作记录未保存，本次变更已取消")
    return saved.lastrowid


def _positive(value, maximum, message):
    check(isinstance(value, str) and re.fullmatch("[0-9]{1,19}", value), 400, message)
    number = int(value)
    check(1 <= number <= maximum, 400, message)
    return number


def handle(db, method, sid, tail, query, role, body):
    check(role == "manager" and station_allowed(db, role, sid), 403, "仅本站管理者可查看操作记录")
    check(not tail, 404, "操作记录路径不存在")
    check(method == "GET", 405, "操作记录仅供查看")
    check(query.keys() <= {"limit", "before", "resource"}, 400, "不支持的操作记录筛选参数")
    check(all(len(values) == 1 for values in query.values()), 400, "操作记录筛选参数不能重复")
    limit = _positive(query.get("limit", ["50"])[0], 100, "每页条数须为 1 至 100 的整数")
    sql = "SELECT " + ", ".join(_COLUMNS) + " FROM activity_records WHERE stationId=?"
    params = [sid]
    if "resource" in query:
        resource = query["resource"][0]
        check(resource in RESOURCES, 400, "操作分类无效")
        sql += " AND resource=?"
        params.append(resource)
    if "before" in query:
        sql += " AND id<?"
        params.append(_positive(query["before"][0], _MAX_INTEGER, "翻页记录编号应为正整数"))
    # 同一秒可发生多次变更。多读一行，仅在筛选范围内还有记录时提供下一页。
    sql += " ORDER BY id DESC LIMIT ?"
    params.append(limit + 1)
    items = [dict(zip(_COLUMNS, row)) for row in db.execute(sql, params)]
    more = len(items) > limit
    return dict(items=items[:limit], nextBefore=items[limit - 1]["id"] if more else None)
