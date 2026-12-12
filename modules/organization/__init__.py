"""电力云平台虚构组织档案和站点授权草案。请求角色与档案角色相互独立。"""
import json

from domain import STATIONS, Problem, check, now, verify_version

from . import catalog
from .preview import lineage, memberships, preview


def initialize(db):
    # 每个站点共用一个修订号，防止预览后档案已变更时仍保存旧草案。
    db.execute("""
        CREATE TABLE IF NOT EXISTS organization_state(
            station TEXT PRIMARY KEY, version INTEGER NOT NULL,
            profiles TEXT NOT NULL, draft TEXT, saved_at TEXT
        )
    """)
    for station in STATIONS:
        sid = station["id"]
        db.execute("INSERT OR IGNORE INTO organization_state(station,version,profiles) VALUES(?,1,?)",
                   (sid, json.dumps(catalog.profiles(sid))))


def _read(db, sid):
    row = db.execute("SELECT * FROM organization_state WHERE station=?", (sid,)).fetchone()
    check(row, 404, "本站暂无组织档案")
    roles = catalog.roles(sid)
    baseline = dict(departmentIds=[f"{sid}-PRD"],
                    roleIds=[r["id"] for r in roles if "station.read" in r["permissions"]],
                    userIds=[])
    return dict(stationId=sid, fictional=True, applied=False, version=row["version"],
                ownerDepartmentId=f"{sid}-RUN", departments=catalog.departments(sid),
                users=json.loads(row["profiles"]), roles=roles, menus=catalog.menus(),
                baseline=baseline, draft=json.loads(row["draft"]) if row["draft"] else None,
                savedAt=row["saved_at"])


def _snapshot(data):
    return dict(data, preview=preview(data, data["draft"] or data["baseline"]))


def _item(items, key):
    item = next((item for item in items if item["id"] == key), None)
    check(item, 404, "本站无该对象")
    return item


def _get(data, tail, query):
    if tail == ["users"] and set(query) == {"departmentId"}:
        values = query["departmentId"]
        check(len(values) == 1 and values[0])
        dept = _item(data["departments"], values[0])
        paths = lineage(data["departments"])
        return [u for u in data["users"] if any(dept["id"] in paths[d] for d in memberships(u))]
    if tail == ["menus"] and set(query) == {"roleId"}:
        values = query["roleId"]
        check(len(values) == 1 and values[0])
        role = _item(data["roles"], values[0])
        return catalog.menus(role["permissions"])
    check(not query, 400, "查询参数无效")
    if not tail:
        return _snapshot(data)
    if len(tail) == 1 and tail[0] in ("departments", "users", "roles", "menus"):
        return data[tail[0]]
    if len(tail) == 2 and tail[0] in ("users", "roles"):
        return _item(data[tail[0]], tail[1])
    if tail == ["preview"]:
        return preview(data, data["draft"] or data["baseline"])
    raise Problem(404, "组织资源不存在")


def _ids(body, key, items):
    values = body[key]
    check(isinstance(values, list) and all(isinstance(v, str) and v for v in values),
          400, "请选择有效的档案编号")
    check(len(set(values)) == len(values), 400, "不能重复选择")
    selected = [item["id"] for item in items if item["id"] in values]
    check(len(selected) == len(values), 404, "本站无该对象")
    return selected


def _plan(data, body):
    check(set(body) == {"version", "departmentIds", "roleIds", "userIds"})
    plan = {key: _ids(body, key, data[group]) for key, group in (
        ("departmentIds", "departments"), ("roleIds", "roles"), ("userIds", "users"))}
    check(all(item["enabled"] for item in data["departments"] if item["id"] in plan["departmentIds"]),
          400, "停用部门不能授权")
    check(set(plan["roleIds"]) <= set(data["baseline"]["roleIds"]), 400, "仅站点业务角色可列入方案")
    return plan


def _edit(data, uid, body):
    user = _item(data["users"], uid)
    check(set(body) == {"version", "enabled", "roleIds"} and type(body["enabled"]) is bool)
    selected = _ids(body, "roleIds", data["roles"])
    new_ids = set(selected) - set(user["roleIds"])
    check(all(r["assignable"] for r in data["roles"] if r["id"] in new_ids),
          400, "停用角色只能保留或撤销")
    check(user["enabled"] != body["enabled"] or user["roleIds"] != selected, 400, "档案无变更")
    user.update(enabled=body["enabled"], roleIds=selected)


def handle(db, method, sid, tail, query, role, body):
    """站点鉴权与事务由统一入口负责。只有运行员能维护虚构档案和拟定草案。"""
    check(role in ("operator", "reviewer", "manager"), 403, "角色无效")
    if method == "GET":
        return _get(_read(db, sid), tail, query)
    check(role == "operator", 403, "当前模拟角色只读")
    check(not query and isinstance(body, dict))
    data = _read(db, sid)
    if method == "PUT" and len(tail) == 2 and tail[0] == "users":
        verify_version(body, data["version"])
        _edit(data, tail[1], body)
    elif (method == "POST" and tail == ["preview"]) or (method == "PUT" and tail == ["draft"]):
        verify_version(body, data["version"])
        plan = _plan(data, body)
        if method == "POST":
            return preview(data, plan)
        check(plan != data["draft"], 400, "草案无变更")
        data.update(draft=plan, savedAt=now())
    else:
        raise Problem(404, "组织资源不存在")
    changed = db.execute("""
        UPDATE organization_state SET profiles=?, draft=?, saved_at=?, version=version+1
        WHERE station=? AND version=?
    """, (json.dumps(data["users"]), json.dumps(data["draft"]) if data["draft"] else None,
          data["savedAt"], sid, data["version"])).rowcount
    check(changed == 1, 409, "记录已变更，请刷新")
    data["version"] += 1
    return _snapshot(data)
