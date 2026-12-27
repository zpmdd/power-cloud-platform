"""电力云平台 · 站点演示档案。全部资料为虚构样例。"""
import re

from . import parameters

from domain import Problem, station_allowed, STATIONS, check, devices, now, verify_version


# 只补充演示资料。站名、装机容量、设备和访问范围沿用主档。
_PROFILES = {
    "S1": dict(energyType="光伏", project="示例一部（虚构）", owner="示例能源甲方（虚构）",
               dispatchName="示例甲调（虚构）", ownerShortName="示例甲方（虚构）",
               stationType="地面光伏", serviceStatus="服务中",
               productionDepartment="示例生产一部（虚构）", voltageLevel="110 kV", serviceMode="驻站运维",
               constructionDate="2023-04-12", gridDate="2023-11-06", operationDate="2023-12-01"),
    "S2": dict(energyType="光伏", project="示例二部（虚构）", owner="示例能源乙方（虚构）",
               dispatchName="示例乙调（虚构）", ownerShortName="示例乙方（虚构）",
               stationType="地面光伏", serviceStatus="服务中",
               productionDepartment="示例生产二部（虚构）", voltageLevel="35 kV", serviceMode="巡回运维",
               constructionDate="2024-03-08", gridDate="2024-09-18", operationDate="2024-10-01"),
}
_SEEDS = {
    "S1": ("示例业主甲", "集中式光伏发电示例，按月汇总发电量并跟踪站内巡检记录。", "active"),
    "S2": ("示例业主乙", "光伏发电对照样例，供跨站查阅设备台账和月度生产日报。", "inactive"),
}


def station_capacities(sid):
    """核定与并网容量为独立的虚构示值，缺失时不能用装机量代填。"""
    approved, connected = {"S1": (50, 48), "S2": (38, 35.5)}.get(sid, (None, None))
    return dict(approvedMW=approved, connectedMW=connected)


def station_attributes(sid, db=None):
    """设备统计与档案使用相同的只读业主和能源类型，不受展示别名影响。"""
    if db is not None and sid not in _PROFILES:
        from .trials import profile
        trial = profile(db, sid)
        return {key: trial[key] for key in ("owner", "energyType")}
    check(sid in _PROFILES, 404, "本站暂无演示档案")
    return {key: _PROFILES[sid][key] for key in ("owner", "energyType")}


def production_department(sid):
    """当前演示档案明确登记的生产部，未维护时不按项目部或业主推定。"""
    return _PROFILES.get(sid, {}).get("productionDepartment")


def station_project(sid):
    """按已授权站点读取虚构项目部名称，不依赖可维护的展示资料。"""
    check(sid in _PROFILES, 404, "本站暂无演示档案")
    return _PROFILES[sid]["project"]


def assigned_project(db, sid):
    if sid in _PROFILES:
        return station_project(sid)
    from .trials import profile
    return profile(db, sid)["project"]


def project_code(db, sid):
    if sid in _PROFILES:
        return "PROJECT-" + sid
    from .trials import profile
    return profile(db, sid)["projectId"]


def initialize(db):
    from . import trials
    trials.initialize(db)
    db.execute("""
        CREATE TABLE IF NOT EXISTS sites_versions(
            station TEXT NOT NULL, version INTEGER NOT NULL, owner_alias TEXT NOT NULL,
            description TEXT NOT NULL, status TEXT NOT NULL, role TEXT NOT NULL, at TEXT NOT NULL,
            PRIMARY KEY(station, version))""")
    parameters.initialize(db)
    for site in STATIONS:
        sid = site["id"]
        if sid in _SEEDS:
            db.execute("""
                INSERT INTO sites_versions(station,version,owner_alias,description,status,role,at)
                VALUES (?,1,?,?,?,'seed',?) ON CONFLICT(station,version) DO NOTHING""",
                       (sid, *_SEEDS[sid], now()))


_VERSIONS = """
    SELECT station AS stationId, version, owner_alias AS ownerAlias, description, status, role, at
    FROM sites_versions WHERE station=? ORDER BY version DESC"""


def _current(db, sid):
    query = parameters.VERSIONS if sid in _PROFILES else _VERSIONS
    row = db.execute(query + " LIMIT 1", (sid,)).fetchone()
    check(row, 404, "本站暂无演示档案")
    return dict(row)


def _text(value, label, limit, multiline=False):
    check(isinstance(value, str), 400, f"{label}须为文本")
    text = value.replace("\r\n", "\n").strip()
    check(0 < len(text) <= limit, 400, f"{label}须填写 1 至 {limit} 字")
    checked = text.replace("\n", "") if multiline else text
    check(not re.search(r"[\x00-\x1f\x7f\ud800-\udfff]", checked), 400, f"{label}包含无效字符")
    return text


def _update(db, sid, role, body):
    check(role == "operator", 403, "仅运行员可维护演示档案")
    required = {"version", "ownerAlias", "description", "status"}
    allowed = required | parameters.FIELDS if sid in _PROFILES else required
    check(isinstance(body, dict) and required <= body.keys() <= allowed,
          400, "请核对档案版本、业主别名、业务简介、档案状态和可选电站参数")
    current = _current(db, sid)
    verify_version(body, current["version"])
    alias = _text(body["ownerAlias"], "业主别名", 40)
    description = _text(body["description"], "业务简介", 500, multiline=True)
    status = body["status"]
    check(status in ("active", "inactive"), 400, "档案状态须为启用或停用")
    fields = parameters.revision(current, body) if sid in _PROFILES else {}
    check((alias, description, status) != (current["ownerAlias"], current["description"], current["status"])
          or any(current[key] != value for key, value in fields.items()),
          400, "档案内容未变更")
    saved = db.execute("""
        INSERT INTO sites_versions(station,version,owner_alias,description,status,role,at)
        VALUES (?,?,?,?,?,?,?) ON CONFLICT(station,version) DO NOTHING""",
                       (sid, current["version"] + 1, alias, description, status, role, now()))
    check(saved.rowcount == 1, 409, "档案已变更，请刷新")
    if fields:
        parameters.save(db, sid, current["version"] + 1, fields)


def handle(db, method, sid, tail, query, role, body):
    check(station_allowed(db, role, sid), 403, "无该站权限")
    if sid not in _PROFILES:
        from . import trials
        check(not query, 400, "档案接口不接受查询参数")
        if method == "GET" and tail == ["history"]:
            return [dict(row) for row in db.execute(_VERSIONS, (sid,))]
        if not tail and method in ("GET", "PUT"):
            if method == "PUT":
                check(body.get("status") == "active", 400, "请从测试站管理停用本站")
                _update(db, sid, role, body)
            return dict(trials.detail(db, sid), **station_capacities(sid))
        raise Problem(404, "档案资源不存在")
    site = next((item for item in STATIONS if item["id"] == sid), None)
    check(site and sid in _PROFILES, 404, "本站暂无演示档案")
    check(not query, 400, "档案接口不接受查询参数")
    if method == "GET" and tail == ["history"]:
        return [dict(row) for row in db.execute(parameters.VERSIONS, (sid,))]
    if not tail and method in ("GET", "PUT"):
        if method == "PUT":
            _update(db, sid, role, body)
        return dict(_current(db, sid), **_PROFILES[sid], **station_capacities(sid), name=site["name"],
                    capacityMW=site["capacityMW"], deviceCount=sum(1 for _ in devices(sid)))
    if not tail and method == "POST":
        raise Problem(405, "演示档案暂不支持新增站点")
    raise Problem(404, "档案资源不存在")
