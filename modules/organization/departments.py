"""按站点保存虚构部门树。稳定编号绑定档案和方案，编码只用来展示和查重。"""
import json
from collections import defaultdict
from datetime import datetime

from domain import Problem, check

from . import catalog
from .preview import memberships


def initialize(db):
    db.execute("""
        CREATE TABLE IF NOT EXISTS organization_departments(
            station TEXT PRIMARY KEY, version INTEGER NOT NULL, tree TEXT NOT NULL
        )
    """)
    # 方言层生成对应数据库的触发器，只允许组织档案与部门目录同步推进版本。
    db.execute("CREATE TRIGGER IF NOT EXISTS organization_department_version")


def read(db, sid, version):
    row = db.execute("SELECT version,tree FROM organization_departments WHERE station=?", (sid,)).fetchone()
    if not row:
        check(not db.execute("SELECT 1 FROM organization_history WHERE station=? AND kind='department'",
                             (sid,)).fetchone(), 409, "部门目录缺失，请核实原有记录")
        return catalog.departments(sid)
    check(row[0] == version, 409, "部门目录版本不符，请核实原有记录")
    try:
        items = json.loads(row[1])
        check(isinstance(items, list) and items, 409, "部门目录为空，请核实原有记录")
        check(all(type(d["enabled"]) is bool and _valid_sort(d.get("sort"))
                  and all(isinstance(d[k], str) and d[k].strip() for k in ("name", "code", "kind"))
                  for d in items),
              409, "部门资料不完整，请核实原有记录")
        return _ordered(items, sid, 409)
    except (TypeError, ValueError, KeyError):
        raise Problem(409, "部门目录不完整，请核实原有记录") from None


def _valid_sort(value):
    return value is None or (type(value) is int and 0 <= value <= 9007199254740991)


def _registered_at(detail, key, at):
    try:
        event = json.loads(detail)
        if (event["created"] is True and event["before"] is None and event["after"]["id"] == key
                and datetime.fromisoformat(at).tzinfo is not None):
            return at
    except (KeyError, TypeError, ValueError):
        pass
    return None


def creation_times(db, data, *, kind="department"):
    # 新增编号只用于定位首次登记的历史版本，时间必须取自同站同编号的新增记录。
    sid = data["stationId"]
    group, marker = {"department": ("departments", "-DV"), "user": ("users", "-PV")}[kind]
    prefix = sid + marker
    keys = {row["id"] for row in data[group]}
    versions = []
    for key in keys:
        suffix = key.removeprefix(prefix)
        if key.startswith(prefix) and suffix.isdecimal() and len(suffix) <= len(str(data["version"])):
            version = int(suffix)
            if 1 < version <= data["version"]:
                versions.append(version)
    dates = {}
    for start in range(0, len(versions), 500):
        batch = versions[start:start + 500]
        marks = ",".join("?" for _ in batch)
        rows = db.execute(f"""SELECT version,subject,at,detail FROM organization_history
                              WHERE station=? AND kind=? AND version IN ({marks})""", (sid, kind, *batch))
        for version, key, at, detail in rows:
            if key in keys and key == f"{prefix}{version}" and _registered_at(detail, key, at):
                dates[key] = at
    return dates


def stage(db, data, edited):
    """由组织写事务调用。只有部门确认才落整树，其他调整只同步已有目录的版本。"""
    sid, version = data["stationId"], data["version"]
    if edited:
        tree = json.dumps(data["departments"])
        changed = db.execute("""
            INSERT INTO organization_departments(station,version,tree) VALUES(?,?,?)
            ON CONFLICT(station) DO NOTHING
        """, (sid, version + 1, tree)).rowcount
        if not changed:
            changed = db.execute("""UPDATE organization_departments SET version=?,tree=?
                WHERE station=? AND version=?""", (version + 1, tree, sid, version)).rowcount
        check(changed == 1, 409, "部门目录已变更，请刷新")
    else:
        db.execute("UPDATE organization_departments SET version=version+1 WHERE station=? AND version=?",
                   (sid, version))


def _ordered(items, sid, status):
    # 同级保留原有顺序。沿唯一根迭代遍历，不能到达的节点属于断链或循环。
    children = defaultdict(list)
    ids = set()
    for item in items:
        key = item["id"]
        check(isinstance(key, str) and key.startswith(sid + "-") and key not in ids,
              status, "部门编号无效或重复")
        ids.add(key)
        children[item["parentId"]].append(item)
    stack = children[None]
    check(len(stack) == 1 and stack[0]["id"] == sid + "-HQ", status, "必须保留唯一的根部门")
    result = []
    while stack:
        item = stack.pop()
        result.append(item)
        stack.extend(reversed(children[item["id"]]))
    check(len(result) == len(items), status, "上级不能是自身或下级部门，请核对部门层级")
    return result


def prior_trees(db, sid, departments, since):
    """仅回看指定版本之后影响上下级或启停的调整。历史按保存顺序逆推，不改写当前树。"""
    nodes = {item["id"]: item for item in departments}
    rows = db.execute("""SELECT subject,detail FROM organization_history
                         WHERE station=? AND kind='department' AND version>? ORDER BY version DESC""",
                      (sid, since))
    for key, detail in rows:
        old = json.loads(detail)["before"]
        current = nodes[key]
        if old is None:
            del nodes[key]
        else:
            nodes[key] = old
            if old["parentId"] == current["parentId"] and old["enabled"] == current["enabled"]:
                continue
        yield _ordered(list(nodes.values()), sid, 409)


def references(data):
    """停用和留档共用完整目录的引用，包括停用档案和已留档的下级。"""
    reasons = defaultdict(list)
    for key in {d["parentId"] for d in data["departments"] if d["parentId"]}:
        reasons[key].append("有下级部门")
    for key in {key for person in data["users"] for key in memberships(person)}:
        reasons[key].append("仍有主部门或兼职档案引用")
    reasons[data["ownerDepartmentId"]].append("本站管理部门")
    for key in {key for role in data["roles"] for key in role["departmentIds"]}:
        reasons[key].append("角色范围仍在引用")
    for key in data["baseline"]["departmentIds"]:
        reasons[key].append("样例基准仍在引用")
    if data["draft"]:
        for key in data["draft"]["departmentIds"]:
            reasons[key].append("已存草案仍在引用")
    return reasons


def propose(db, data, before, body):
    check(set(body) - {"sort"} == {"version", "name", "code", "kind", "parentId", "enabled"},
          400, "请完整提供版本、部门名称、类别编码、类型、上级和启用状态")
    sort = body.get("sort", (before or {}).get("sort"))
    check(_valid_sort(sort), 400, "同级排序请填写 0 至 9007199254740991 的整数，或留空")
    sid, items = data["stationId"], data["departments"]
    if before is None:
        key = f"{sid}-DV{data['version'] + 1}"
        check(all(d["id"] != key for d in items), 409, "预计部门编号已存在，请刷新并核实")
    else:
        check(before["parentId"] is not None, 400, "根部门只读")
        key = before["id"]
    name = catalog.name(body["name"])
    code = catalog.code(body["code"], "类别编码")
    check(body["kind"] in ("项目部", "部门", "班组"), 400, "请选择部门类型")
    check(type(body["enabled"]) is bool, 400, "部门启用状态须为布尔值")
    parent = body["parentId"]
    check(isinstance(parent, str) and parent.strip(), 400, "请选择上级部门")
    check(parent != key, 400, "不能选择自身作为上级部门")
    target = next((d for d in items if d["id"] == parent), None)
    check(target, 404, "本站无该上级部门")
    check(target["enabled"], 400, "上级部门已停用")
    for item in items:
        if item["id"] == key:
            continue
        check(item["code"].upper() != code, 400, "类别编码已占用")
        check(item["parentId"] != parent or item["name"].strip() != name, 400, "同一上级下已有同名部门")
    # 旧样例的同码仅原节点可沿用。新占用在外层写事务中再次核实，未编辑站点仍用原目录。
    if before is None or code != before["code"].upper():
        for station, version in db.execute("SELECT station,version FROM organization_state WHERE station<>?", (sid,)):
            check(all(d["code"].upper() != code for d in read(db, station, version)), 400, "类别编码已占用")
    if not body["enabled"]:
        reasons = references(data)[key]
        if reasons:
            raise Problem(400, reasons[0] + "，不能停用")
    after = dict(id=key, parentId=parent, name=name, code=code, kind=body["kind"], enabled=body["enabled"])
    if sort is not None:
        after["sort"] = sort
    if before is not None and before["parentId"] == parent:
        nodes = [after if item["id"] == key else item for item in items]
    else:
        nodes = [item for item in items if item["id"] != key] + [after]
    return after, _ordered(nodes, sid, 400)
