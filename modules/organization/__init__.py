"""电力云平台虚构组织档案和站点授权草案。请求角色与档案角色相互独立。"""
import json
import re
from datetime import date

from domain import station_allowed, STATIONS, Problem, check, now, verify_version

from . import catalog, catalog_archive, departments, history, menu_layout, station_drafts
from .preview import department_preview, lineage, memberships, preview, profile_preview


def initialize(db):
    # 部门、人员、角色与授权草案共用站内组织版本，菜单布局和部门电站草案各自计版。
    db.execute("""
        CREATE TABLE IF NOT EXISTS organization_state(
            station TEXT PRIMARY KEY, version INTEGER NOT NULL,
            profiles TEXT NOT NULL, draft TEXT, saved_at TEXT
        )
    """)
    history.initialize(db)
    departments.initialize(db)
    menu_layout.initialize(db)
    station_drafts.initialize(db)
    catalog_archive.initialize(db)
    seed_stations(db, STATIONS)


def seed_stations(db, stations):
    for station in stations:
        sid = station["id"]
        db.execute("INSERT INTO organization_state(station,version,profiles) VALUES(?,1,?) ON CONFLICT DO NOTHING",
                   (sid, json.dumps(catalog.profiles(sid))))
        history.reserve_defaults(db, sid, catalog.roles(sid))


def _read(db, sid):
    row = db.execute("SELECT * FROM organization_state WHERE station=?", (sid,)).fetchone()
    check(row, 404, "本站暂无组织档案")
    roles = catalog.roles(sid)
    history.apply_settings(db, sid, roles, row["version"])
    baseline = dict(departmentIds=[f"{sid}-PRD"],
                    roleIds=[r["id"] for r in roles if "station.read" in r["permissions"]],
                    userIds=[])
    return dict(stationId=sid, fictional=True, applied=False, version=row["version"],
                ownerDepartmentId=f"{sid}-RUN", departmentEditing=True,
                departments=departments.read(db, sid, row["version"]),
                users=json.loads(row["profiles"]), roles=roles, menus=catalog.menus(),
                baseline=baseline, draft=json.loads(row["draft"]) if row["draft"] else None,
                savedAt=row["saved_at"])


def read_for_access(db):
    """只供显式关联的一站演练读取档案和部门。草案和岗位预览均不发布。"""
    data = _read(db, "S1")
    return {k: data[k] for k in ("version", "users", "departments")}


def _snapshot(data):
    return dict(data, departmentSorting=True, roleCreation=True, menuLayoutEditing=True, stationDrafts=True,
                loginActions=catalog.login_actions(), loginGuide=catalog.login_guide(),
                preview=preview(data, data["draft"] or data["baseline"]))


def _with_creation_times(db, snapshot):
    return dict(snapshot, departmentCreatedAt=departments.creation_times(db, snapshot),
                profileCreatedAt=departments.creation_times(db, snapshot, kind="user"),
                catalogArchive=catalog_archive.snapshot(db, snapshot))


def _item(items, key):
    item = next((item for item in items if item["id"] == key), None)
    check(item, 404, "本站无该对象")
    return item


def _filter(db, data, group, query):
    fields = {"users": {"name", "departmentId", "roleId", "enabled"},
              "roles": {"name", "code", "assignable", "createdFrom", "createdTo", "archived"},
              "departments": {"name", "code", "kind", "enabled", "archived"},
              "menus": {"roleId"}}
    check(set(query) <= fields[group] and all(len(v) == 1 and v[0].strip() for v in query.values()),
          400, "查询参数无效")
    params = {k: v[0].strip() for k, v in query.items()}
    items = data[group]
    if group in catalog_archive.GROUPS:
        flag = params.get("archived", "false")
        check(flag in ("true", "false"), 400, "留档筛选值无效")
        archived = catalog_archive.archived(db, data["stationId"], data["version"])
        items = [item for item in items if ((group, item["id"]) in archived) == (flag == "true")]
    for field in ("name", "code"):
        if field in params:
            items = [x for x in items if params[field].casefold() in x[field].casefold()]
    for field in ("enabled", "assignable"):
        if field in params:
            check(params[field] in ("true", "false"), 400, "状态无效")
            items = [x for x in items if x[field] == (params[field] == "true")]
    if "kind" in params:
        items = [x for x in items if x["kind"] == params["kind"]]
    if "createdFrom" in params or "createdTo" in params:
        start, end = params.get("createdFrom", "0001-01-01"), params.get("createdTo", "9999-12-31")
        check(all(re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value) for value in (start, end)),
              400, "创建日期格式无效")
        try:
            check(date.fromisoformat(start) <= date.fromisoformat(end), 400, "结束日期不能早于起始日期")
        except ValueError:
            raise Problem(400, "创建日期格式无效") from None
        items = [x for x in items if start <= x["createdAt"][:10] <= end]
    if "departmentId" in params:
        dept = _item(data["departments"], params["departmentId"])
        paths = lineage(data["departments"], include_disabled=True)
        items = [u for u in items if any(dept["id"] in paths[d] for d in memberships(u))]
    if "roleId" in params:
        role = _item(data["roles"], params["roleId"])
        if group == "menus":
            return catalog.menus(role["permissions"])
        items = [u for u in items if role["id"] in u["roleIds"]]
    return items


def _get(db, data, tail, query):
    if tail[:1] == ["menu-layout"]:
        return menu_layout.read(db, data, tail[1:], query)
    if len(tail) == 1 and tail[0] in ("departments", "users", "roles", "menus"):
        return _filter(db, data, tail[0], query)
    if tail == ["history"]:
        check(not query or query in ({"includeDepartments": ["true"]}, {"includeDepartments": ["false"]}),
              400, "历史查询仅接受单个 includeDepartments 参数，值为 true 或 false")
        return history.read(db, data["stationId"], include_departments=query.get("includeDepartments") == ["true"])
    check(not query, 400, "查询参数无效")
    if len(tail) == 3 and tail[0] in ("users", "roles", "departments") and tail[2] == "history":
        subject = _item(data[tail[0]], tail[1])
        return history.read(db, data["stationId"], subject["id"], include_departments=tail[0] == "departments")
    if not tail:
        return _with_creation_times(db, _snapshot(data))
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


def _plan(data, body, archived):
    check(set(body) == {"version", "departmentIds", "roleIds", "userIds"})
    plan = {key: _ids(body, key, data[group]) for key, group in (
        ("departmentIds", "departments"), ("roleIds", "roles"), ("userIds", "users"))}
    catalog_archive.require_current(archived, "departments", plan["departmentIds"])
    catalog_archive.require_current(archived, "roles", plan["roleIds"])
    check(all(item["enabled"] for item in data["departments"] if item["id"] in plan["departmentIds"]),
          400, "停用部门不能授权")
    check(set(plan["roleIds"]) <= set(data["baseline"]["roleIds"]), 400, "仅站点业务角色可列入方案")
    return plan


def _edit_profile(data, user, body, archived, *, creating=False):
    required = {"version", "enabled", "roleIds"}
    optional = {"name", "primaryDepartmentId", "otherDepartmentIds"}
    if creating:
        check(set(body) == required | optional, 400, "新增档案仅接受版本、姓名、启用状态、主部门、兼职部门和角色，均须提供")
    else:
        check(required <= set(body) <= required | optional)
    check(type(body["enabled"]) is bool, 400, "档案启用状态须为布尔值")
    selected = _ids(body, "roleIds", data["roles"])
    new_ids = set(selected) - set(user.get("roleIds", []))
    catalog_archive.require_current(archived, "roles", new_ids)
    check(all(r["assignable"] for r in data["roles"] if r["id"] in new_ids),
          400, "停用角色只能保留或撤销")
    fields = {**user, **body}
    primary = fields["primaryDepartmentId"]
    check(isinstance(primary, str) and primary, 400, "请选择主部门")
    _item(data["departments"], primary)
    extras = _ids(fields, "otherDepartmentIds", data["departments"])
    catalog_archive.require_current(archived, "departments", [primary, *extras])
    check(primary not in extras, 400, "主部门不能同时选为兼职部门")
    paths = lineage(data["departments"])
    check(paths[primary] and all(paths[item] for item in extras), 400, "不能选择停用部门")
    user.update(name=catalog.name(fields["name"]), enabled=body["enabled"],
                roleIds=selected, primaryDepartmentId=primary, otherDepartmentIds=extras)


def _edit_role(data, item, body):
    # 仅修改目录中的展示字段和新分配开关。稳定编号、动作与数据范围固定。
    check(set(body) == {"version", "name", "code", "assignable"} and type(body["assignable"]) is bool)
    name = catalog.name(body["name"])
    code = catalog.code(body["code"], "权限字符")
    for other in data["roles"]:
        if item["id"] != other["id"]:
            check(name.casefold() != other["name"].casefold(), 400, "本站角色名称已存在")
            check(code != other["code"], 400, "本站权限字符已存在")
    item.update(name=name, code=code, assignable=body["assignable"])


def _advance(db, data, kind):
    sid = data["stationId"]
    departments.stage(db, data, kind == "department")
    if kind in ("department", "role", "catalog-archive"):
        changed = db.execute("UPDATE organization_state SET version=version+1 WHERE station=? AND version=?",
                             (sid, data["version"])).rowcount
    else:
        changed = db.execute("""
            UPDATE organization_state SET profiles=?, draft=?, saved_at=?, version=version+1
            WHERE station=? AND version=?
        """, (json.dumps(data["users"]), json.dumps(data["draft"]) if data["draft"] else None,
              data["savedAt"], sid, data["version"])).rowcount
    check(changed == 1, 409, "记录已变更，请刷新")
    data["version"] += 1


def handle(db, method, sid, tail, query, role, body, *, candidate_station_ids=None):
    """站点鉴权与事务由统一入口负责。只有运行员能维护虚构档案和拟定草案。"""
    check(station_allowed(db, role, sid), 403, "无该站权限")
    if method != "GET":
        check(role == "operator", 403, "当前角色只读")
        check(not query and isinstance(body, dict))
    if len(tail) == 2 and tail[0] == "station-drafts":
        check(method in ("GET", "PUT"), 405, "部门电站草案仅支持读取和保存")
        check(not query, 400, "部门电站草案不接受查询参数")
        row = db.execute("SELECT version FROM organization_state WHERE station=?", (sid,)).fetchone()
        check(row, 404, "本站暂无组织档案")
        version = row["version"]
        department = _item(departments.read(db, sid, version), tail[1])
        if method == "PUT":
            catalog_archive.require_current(catalog_archive.archived(db, sid, version), "departments", [tail[1]])
            check(department["enabled"], 409, "部门已停用，请刷新后核对")
        current = station_drafts.read(db, sid, department["id"], version, candidate_station_ids)
        if method == "GET":
            return current
        return station_drafts.save(db, current, body)
    data = _read(db, sid)
    if len(tail) == 3 and tail[0] == "catalog-archive":
        _, group, key = tail
        check(not query, 400, "目录留档不接受查询参数")
        check(group in catalog_archive.GROUPS, 400, "目录留档仅支持本站部门和目录角色")
        item = _item(data[group], key)
        if method == "GET":
            return catalog_archive.history(db, data, group, key)
        check(method == "PUT", 405, "仅支持查询和单项留档或还原")
        verify_version(body, data["version"])
        event = catalog_archive.prepare(db, data, group, item, body, now())
        _advance(db, data, "catalog-archive")
        catalog_archive.append(db, sid, event)
        current = _read(db, sid)
        check(current == data and catalog_archive.history(db, current, group, key)["events"][:1] == [event],
              409, "目录留档记录回读不一致，请刷新核对")
        return dict(_with_creation_times(db, _snapshot(current)), archiveEvent=event)
    if method == "GET":
        return _get(db, data, tail, query)
    if method == "PUT" and tail == ["menu-layout"]:
        return menu_layout.save(db, data, body)
    archived = catalog_archive.archived(db, sid, data["version"])
    impact = None
    at = now()
    trial = method == "POST" and tail[-1:] == ["preview"]
    path = tail[:-1] if trial else tail
    creating = method == "POST" and path in (["users"], ["departments"])
    updating = (method == "PUT" or trial) and len(path) == 2
    if (creating or updating) and path[0] == "users":
        verify_version(body, data["version"])
        kind = "user"
        if creating:
            uid = f"{sid}-PV{data['version'] + 1}"
            check(all(user["id"] != uid for user in data["users"]), 409, "预计档案编号已存在，请刷新并核实")
            before, after = None, dict(id=uid)
        else:
            after = _item(data["users"], tail[1])
            before = dict(after)
        _edit_profile(data, after, body, archived, creating=creating)
        impact = profile_preview(data, before, after)
        if trial:
            return impact
        if creating:
            data["users"].append(after)
    elif (creating or updating) and path[0] == "departments":
        verify_version(body, data["version"])
        kind = "department"
        before = None if creating else _item(data["departments"], path[1])
        catalog_archive.require_current(archived, "departments", [before and before["id"], body.get("parentId")])
        after, tree = departments.propose(db, data, before, body)
        impact = department_preview(data, before, after, tree)
        if trial:
            return impact
        data["departments"] = tree
    elif method == "POST" and tail == ["roles"]:
        verify_version(body, data["version"])
        check(set(body) == {"version", "name", "code"}, 400, "新增目录角色仅接受版本、名称和权限字符")
        kind = "role"
        before, after = None, history.blank_role(sid, data["version"] + 1, at)
        check(all(item["id"] != after["id"] for item in data["roles"]), 409, "目录角色编号已存在，请刷新核对")
        _edit_role(data, after, dict(body, assignable=False))
        data["roles"].append(after)
    elif method == "PUT" and len(tail) == 2 and tail[0] == "roles":
        verify_version(body, data["version"])
        kind = "role"
        after = _item(data["roles"], tail[1])
        catalog_archive.require_current(archived, "roles", [after["id"]])
        before = dict(after)
        _edit_role(data, after, body)
    elif (method == "POST" and tail == ["preview"]) or (method == "PUT" and tail == ["draft"]):
        verify_version(body, data["version"])
        kind = "draft"
        before = data["draft"]
        after = _plan(data, body, archived)
        if method == "POST":
            return preview(data, after)
        data.update(draft=after, savedAt=at)
    else:
        raise Problem(404, "组织资源不存在")
    check(before != after, 400, "没有需要保存的调整")
    _advance(db, data, kind)
    snapshot = _snapshot(data)
    history.record(db, snapshot, at, kind, before, after, impact)
    if kind == "role" and before is None:
        check(_read(db, sid) == data, 409, "新增目录角色回读不一致，请刷新核对")
        snapshot["createdRoleId"] = after["id"]
    elif creating:
        snapshot["createdDepartmentId" if kind == "department" else "createdUserId"] = after["id"]
    return _with_creation_times(db, snapshot)
