"""电力云平台 · 本站缺陷知识库。样例为虚构案例，与缺陷工单分开存储。"""

import re
from datetime import datetime

from domain import SCOPES, STATIONS, Problem, check, devices, now, verify_version
from modules import defects


# 仅用于演示，依次为设备序号、类别、位置、现象、处理结果、报缺及归档时间。
_EXAMPLES = {
    "S1": (
        (1, "INV-COMM", "方阵一区", "监测曲线出现空段，通信状态短时中断。",
         "补录缺失数据后，连续两个采集周期数据完整。", "06T08:15", "06T09:40"),
        (5, "BOX-DISPLAY", "箱变区", "仪表显示的功率值长时间未刷新。",
         "显示已恢复，复核同一时刻的两组读数一致。", "12T14:20", "12T17:30"),
        (7, "METEO-DATA", "观测区", "辐照度测量记录缺失，气温记录正常。",
         "缺失时段已标记，后续测量记录连续。", "21T16:00", "22T08:10"),
    ),
    "S2": (
        (2, "INV-TEMP", "方阵二区", "温度趋势在同一时段反复出现异常峰值。",
         "核对后样本恢复正常，后续趋势平稳。", "13T10:10", "13T11:25"),
        (8, "SVG-COMM", "补偿区", "无功补偿装置通信状态间歇异常。",
         "复核后通信状态稳定，监测数据已同步。", "24T09:30", "24T12:00"),
    ),
}


def initialize(db):
    db.execute("""
        CREATE TABLE IF NOT EXISTS knowledge_examples (
            stationId TEXT NOT NULL, id TEXT NOT NULL, deviceId TEXT, deviceType TEXT,
            deviceName TEXT, categoryId TEXT, categoryName TEXT, location TEXT,
            description TEXT, result TEXT, reportedAt TEXT, archivedAt TEXT,
            PRIMARY KEY (stationId, id))""")
    db.execute("""
        CREATE TABLE IF NOT EXISTS knowledge_shares (
            stationId TEXT NOT NULL, caseId TEXT NOT NULL,
            shared INTEGER NOT NULL CHECK (shared IN (0,1)),
            version INTEGER NOT NULL, changedAt TEXT NOT NULL,
            PRIMARY KEY (stationId, caseId))""")
    categories = {c["id"]: c for c in defects.CATEGORIES}
    for station in STATIONS:
        sid = station["id"]
        equipment = {d["id"]: d for d in devices(sid)}
        for index, cid, location, description, result, start, end in _EXAMPLES.get(sid, ()):
            device = equipment[f"{sid}-D{index}"]
            category = categories[cid]
            case_id = "example-" + device["id"]
            reported = f"2026-11-{start}:00+08:00"
            archived = f"2026-11-{end}:00+08:00"
            db.execute("""
                INSERT INTO knowledge_examples VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
                ON CONFLICT(stationId,id) DO NOTHING""",
                (sid, case_id, device["id"], device["type"], device["name"], cid,
                 category["name"], location, "虚构样例 · " + description, result, reported, archived))
            db.execute("""
                INSERT INTO knowledge_shares VALUES (?,?,1,1,?)
                ON CONFLICT(stationId,caseId) DO NOTHING""", (sid, case_id, archived))


# 归档工单为终态，直接读取原始字段。共享版本与工单版本独立。
_CASES = """
    WITH cases AS (
        SELECT r.stationId, r.id, r.deviceId, r.deviceType, r.deviceName, r.categoryId,
               r.categoryName, r.location, r.description, r.result, r.reportedAt,
               h.at AS archivedAt, 'defect' AS source
        FROM defects_records r
        LEFT JOIN defects_history h
          ON h.stationId=r.stationId AND h.defectId=r.id
         AND h.version=r.version AND h.action='archive'
        WHERE r.stationId=:sid AND r.status='archived'
        UNION ALL
        SELECT stationId, id, deviceId, deviceType, deviceName, categoryId, categoryName,
               location, description, result, reportedAt, archivedAt, 'example' AS source
        FROM knowledge_examples WHERE stationId=:sid
    )
    SELECT c.*, COALESCE(s.shared,0) AS shared, COALESCE(s.version,0) AS version, s.changedAt
    FROM cases c LEFT JOIN knowledge_shares s
      ON s.stationId=c.stationId AND s.caseId=c.id
"""


def _case(row):
    item = dict(row, shared=bool(row["shared"]), elapsedSeconds=None)
    if row["archivedAt"] and row["reportedAt"]:
        elapsed = datetime.fromisoformat(row["archivedAt"]) - datetime.fromisoformat(row["reportedAt"])
        if elapsed.total_seconds() >= 0:
            item["elapsedSeconds"] = int(elapsed.total_seconds())
    return item


def _read(db, sid, management, case_id, query):
    allowed = {"deviceType", "categoryId", "keyword", "month"}
    if management:
        allowed.add("shared")
    check(query.keys() <= allowed and not (case_id is not None and query), 400, "筛选项无效")
    args = {"sid": sid}
    clauses = []
    for key, values in query.items():
        check(len(values) == 1 and values[0].strip(), 400, "筛选值为空或重复")
        args[key] = values[0].strip()
    for key in ("deviceType", "categoryId"):
        if key in args:
            clauses.append(f"c.{key}=:{key}")
    if "keyword" in args:
        fields = ("deviceName", "deviceType", "categoryName", "description", "location", "result")
        clauses.append("(" + " OR ".join(
            f"instr(lower(c.{field}),lower(:keyword))>0" for field in fields) + ")")
    if "month" in args:
        check(re.fullmatch(r"[1-9][0-9]{3}-(0[1-9]|1[0-2])", args["month"]), 400, "报缺月份无效")
        clauses.append("substr(c.reportedAt,1,7)=:month")
    if not management:
        clauses.append("s.shared=1")
    elif "shared" in args:
        check(args["shared"] in ("true", "false"), 400, "共享状态无效")
        args["shared"] = int(args["shared"] == "true")
        clauses.append("COALESCE(s.shared,0)=:shared")
    if case_id is not None:
        clauses.append("c.id=:id")
        args["id"] = case_id
    where = " WHERE " + " AND ".join(clauses) if clauses else ""
    rows = db.execute(_CASES + where + " ORDER BY c.archivedAt DESC, c.id", args)
    if case_id is not None:
        row = rows.fetchone()
        check(row, 404, "案例不存在")
        return _case(row)
    return [_case(row) for row in rows]


def _share(db, sid, body):
    check(body.keys() == {"shared", "items"} and type(body["shared"]) is bool)
    items = body["items"]
    check(isinstance(items, list) and 1 <= len(items) <= 100, 400, "每次请选择 1 至 100 条记录")
    target = body["shared"]
    seen = set()
    for item in items:
        check(isinstance(item, dict) and item.keys() == {"id", "version"})
        case_id = item["id"]
        check(isinstance(case_id, str) and case_id.strip() and case_id not in seen,
              400, "案例编号为空或重复")
        seen.add(case_id)
        row = db.execute("""
            SELECT r.status, COALESCE(s.shared,0) AS shared, COALESCE(s.version,0) AS version
            FROM (
                SELECT status FROM defects_records WHERE stationId=? AND id=?
                UNION ALL
                SELECT 'archived' FROM knowledge_examples WHERE stationId=? AND id=?
            ) r LEFT JOIN knowledge_shares s ON s.stationId=? AND s.caseId=?""",
            (sid, case_id, sid, case_id, sid, case_id)).fetchone()
        check(row, 404, "本站找不到该案例")
        check(row["status"] == "archived", 409, "只能共享已归档缺陷")
        verify_version(item, row["version"])
        check(bool(row["shared"]) != target, 409, "共享状态未改变，请刷新")

    # 主服务已开启写事务。整批校验通过后才写入，取消也保留版本。
    at = now()
    for item in items:
        change = db.execute("""
            INSERT INTO knowledge_shares VALUES (?,?,?,?,?)
            ON CONFLICT(stationId,caseId) DO UPDATE SET
                shared=excluded.shared, version=excluded.version, changedAt=excluded.changedAt
            WHERE knowledge_shares.version=excluded.version-1""",
            (sid, item["id"], target, item["version"] + 1, at))
        check(change.rowcount == 1, 409, "共享记录已变更，请刷新")
    return dict(stationId=sid, shared=target, changedAt=at,
                items=[dict(id=i["id"], version=i["version"] + 1) for i in items])


def handle(db, method, sid, tail, query, role, body):
    check(sid in SCOPES.get(role, ()), 403, "无该站权限")
    if method == "GET":
        if tail == ["categories"]:
            choices = defects.handle(db, "GET", sid, ["categories"], query, role, {})
            return [dict(c, enabled=c.get("enabled", True)) for c in choices]
        management = tail[:1] == ["shares"]
        rest = tail[1:] if management else tail
        if len(rest) <= 1:
            return _read(db, sid, management, rest[0] if rest else None, query)
    if method == "POST" and tail == ["shares"]:
        check(role == "operator", 403, "仅运行员可管理共享")
        check(not query, 400, "共享操作不接受查询参数")
        return _share(db, sid, body)
    raise Problem(404, "资源不存在")
