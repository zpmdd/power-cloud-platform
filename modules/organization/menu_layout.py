"""站内虚构菜单方案与导航预览。只保存布局，岗位动作和实际导航由各自目录决定。"""
import json

from domain import Problem, check, now, verify_version


_FIELDS = {"id", "parentId", "sort", "enabled"}


def initialize(db):
    db.execute("""
        CREATE TABLE IF NOT EXISTS organization_menu_layouts(
            station TEXT NOT NULL, version INTEGER NOT NULL CHECK(version >= 2),
            at TEXT NOT NULL, before_nodes TEXT NOT NULL, after_nodes TEXT NOT NULL,
            PRIMARY KEY(station, version)
        )
    """)


def _result(sid, version, **values):
    return dict(stationId=sid, fictional=True, applied=False, version=version, **values)


def _ordered(menus, nodes):
    # 只接受完整布局，显示名称、逻辑组件及可见动作始终取固定目录。
    check(isinstance(nodes, list) and len(nodes) == len(menus), 400, "请提供完整菜单目录")
    remaining = {item["id"]: item for item in menus}
    siblings = {item["id"]: [] for item in menus if item["parentId"] is None}
    siblings[None] = []
    for node in nodes:
        check(isinstance(node, dict) and node.keys() == _FIELDS,
              400, "每个菜单节点仅接受编号、上级、次序和启用状态")
        key, parent = node["id"], node["parentId"]
        check(isinstance(key, str) and key in remaining, 400, "菜单编号不存在或重复")
        original = remaining.pop(key)
        if original["parentId"] is None:
            check(parent is None, 400, "菜单组必须位于根层")
        else:
            check(isinstance(parent, str) and parent in siblings, 400, "入口必须归入已有菜单组")
        check(type(node["enabled"]) is bool, 400, "启用状态须为布尔值")
        check(type(node["sort"]) is int and node["sort"] > 0, 400, "菜单次序须为正整数")
        siblings[parent].append({**original, **node})
    for group in siblings.values():
        group.sort(key=lambda item: item["sort"])
        check(all(item["sort"] == index for index, item in enumerate(group, 1)),
              400, "同级菜单次序须从 1 开始连续且不重复")
    result = []
    for group in siblings[None]:
        result.append(group)
        result.extend(siblings[group["id"]])
    return result


def _decode(raw, menus):
    # 已存方案无法与固定目录核对时，不回退到默认布局，也不将空白导航当成成功。
    try:
        nodes = json.loads(raw)
        fields = [{field: item[field] for field in _FIELDS} for item in nodes]
        if _ordered(menus, fields) == nodes:
            return nodes
    except (KeyError, TypeError, ValueError, Problem):
        pass
    raise Problem(409, "菜单方案与目录不符，请核实已存版本")


def _current(db, data):
    sid, menus = data["stationId"], data["menus"]
    row = db.execute("""SELECT version,at,after_nodes FROM organization_menu_layouts
                        WHERE station=? ORDER BY version DESC LIMIT 1""", (sid,)).fetchone()
    if row is None:
        return _result(sid, 1, savedAt=None, nodes=[dict(item, enabled=True) for item in menus])
    return _result(sid, row["version"], savedAt=row["at"], nodes=_decode(row["after_nodes"], menus))


def _navigation(layout, role):
    allowed = set(role["permissions"]) if role else None
    groups, children = [], {}
    for item in layout["nodes"]:
        if not item["enabled"]:
            continue
        node = dict(item)
        del node["enabled"]
        if node["parentId"] is None:
            groups.append(node)
            children[node["id"]] = []
        elif node["parentId"] in children:
            if allowed is not None:
                node["actions"] = {key: name for key, name in node["actions"].items() if key in allowed}
            if node["actions"]:
                children[node["parentId"]].append(node)
    nodes = []
    for group in groups:
        if children[group["id"]]:
            nodes.append(group)
            nodes.extend(children[group["id"]])
    return _result(layout["stationId"], layout["version"], roleId=role["id"] if role else None, nodes=nodes)


def read(db, data, tail, query):
    if tail == ["navigation"]:
        role = None
        if query:
            values = query.get("roleId")
            check(len(query) == 1 and isinstance(values, list) and len(values) == 1
                  and isinstance(values[0], str) and values[0].strip(), 400, "请提供单个有效的岗位编号")
            role = next((item for item in data["roles"] if item["id"] == values[0].strip()), None)
            check(role, 404, "本站无该岗位")
        return _navigation(_current(db, data), role)
    check(not query, 400, "菜单方案与历史不接受查询参数")
    if not tail:
        return _current(db, data)
    if tail == ["history"]:
        sid, menus = data["stationId"], data["menus"]
        rows = db.execute("""SELECT version,at,before_nodes,after_nodes FROM organization_menu_layouts
                             WHERE station=? ORDER BY version DESC""", (sid,))
        return [_result(sid, version, at=at, before=_decode(before, menus), after=_decode(after, menus))
                for version, at, before, after in rows]
    raise Problem(404, "菜单资源不存在")


def save(db, data, body):
    check(body.keys() == {"version", "nodes"}, 400, "仅接受菜单版本和完整节点列表")
    check(type(body["version"]) is int and body["version"] > 0, 400, "菜单版本须为正整数")
    current = _current(db, data)
    verify_version(body, current["version"])
    nodes = _ordered(data["menus"], body["nodes"])
    check(nodes != current["nodes"], 400, "菜单方案没有变化")
    sid, version, at = data["stationId"], current["version"] + 1, now()
    inserted = db.execute("""
        INSERT INTO organization_menu_layouts(station,version,at,before_nodes,after_nodes)
        VALUES(?,?,?,?,?) ON CONFLICT(station,version) DO NOTHING
    """, (sid, version, at, json.dumps(current["nodes"], ensure_ascii=False),
          json.dumps(nodes, ensure_ascii=False)))
    check(inserted.rowcount == 1, 409, "菜单版本已变更，请刷新后重新核对")
    return _result(sid, version, savedAt=at, nodes=nodes)
