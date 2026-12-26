"""显式创建的本机演示测试站，不改变预置站权限或独立账号。"""
from decimal import Decimal
import re
from uuid import uuid4

from database import IntegrityError
from domain import Problem, check, devices, now, station_by_id, verify_version

from . import _current, _text, _update, station_project


def initialize(db):
    db.execute("""
        CREATE TABLE IF NOT EXISTS trial_stations(
            station TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL UNIQUE,
            capacity_mw REAL NOT NULL, project_id TEXT NOT NULL, project TEXT NOT NULL,
            request_id TEXT NOT NULL UNIQUE)
    """)


def profile(db, sid):
    row = db.execute("SELECT project_id,project FROM trial_stations WHERE station=?", (sid,)).fetchone()
    check(row, 404, "找不到虚构测试站")
    return dict(trial=True, projectId=row[0], project=row[1], owner="测试业主（虚构）",
                energyType="光伏", constructionDate="未提供", gridDate="未提供", operationDate="未提供")


def detail(db, sid):
    # 归档册须可查停用站。普通业务按启用站清单单独检查。
    row = db.execute("SELECT name,capacity_mw FROM trial_stations WHERE station=?", (sid,)).fetchone()
    check(row, 404, "找不到虚构测试站")
    return dict(_current(db, sid), **profile(db, sid), name=row[0], capacityMW=row[1],
                deviceCount=sum(1 for _ in devices(sid)))


def _seed(db, sid):
    from modules import assets, checklists, defects, organization, production, standards
    station = station_by_id(db, sid)
    for module in (assets, organization, standards):
        module.seed_stations(db, [station])
    defects.categories.seed_stations(db, [station], defects.CATEGORIES)
    production.seed_plans(db, [sid])
    checklists.seed_stations(db, [sid])


def _create(db, body):
    check(body.keys() == {"name", "capacityMW", "projectMode", "requestId"},
          400, "请提交测试站名称、装机容量、项目部关系及请求号")
    name = _text(body["name"], "测试站名称", 36)
    check("虚构" not in name, 400, "系统会自动添加虚构标识")
    name = "测试站·" + name + "（虚构）"
    mw = body["capacityMW"]
    check(type(mw) in (int, float) and 0 < mw <= 10000 and Decimal(str(mw)).as_tuple().exponent >= -3,
          400, "测试装机容量须大于 0 且不超过 10000 MW，最多三位小数")
    mode, request_id = body["projectMode"], body["requestId"]
    check(mode in ("shared", "own"), 400, "请明确选择共用或独立项目部")
    check(isinstance(request_id, str) and re.fullmatch(r"[a-zA-Z0-9_-]{16,80}", request_id),
          400, "请提供有效的建站请求号")
    old = db.execute("SELECT station,name,capacity_mw,project_id FROM trial_stations WHERE request_id=?",
                     (request_id,)).fetchone()
    if old:
        check((name, mw, mode == "shared") == (old[1], old[2], old[3] == "PROJECT-S1"),
              409, "该请求号已用于不同的建站内容")
        return detail(db, old[0])
    sid = "T" + uuid4().hex[:12]
    project_id = "PROJECT-S1" if mode == "shared" else "PROJECT-" + sid
    project = station_project("S1") if mode == "shared" else f"测试项目部 {sid}（虚构）"
    try:
        db.execute("INSERT INTO trial_stations VALUES(?,?,?,?,?,?)",
                   (sid, name, mw, project_id, project, request_id))
    except IntegrityError:
        raise Problem(409, "该测试站名称或编号已存在，请核对档案") from None
    db.execute("INSERT INTO sites_versions VALUES(?,1,?,?,'active','operator',?)",
               (sid, "测试业主（虚构）", "本机虚构测试站，仅用于演练。", now()))
    _seed(db, sid)
    return detail(db, sid)


def handle(db, method, tail, query, role, body):
    check(not query, 400, "测试站接口无需查询条件")
    if method == "GET" and not tail:
        return [detail(db, row[0]) for row in db.execute("SELECT station FROM trial_stations ORDER BY pc_order")]
    check(role == "operator", 403, "仅运行员可维护本机测试站")
    if method == "POST" and not tail:
        return _create(db, body)
    if method == "PUT" and len(tail) == 1:
        sid = tail[0]
        current = detail(db, sid)
        verify_version(body, current["version"])
        _update(db, sid, role, body)
        return detail(db, sid)
    raise Problem(404, "测试站资源不存在")
