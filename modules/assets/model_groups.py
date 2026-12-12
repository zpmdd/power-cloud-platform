"""本站设备模型分组。预置节点不变，自建子组用稳定编号和逐次修订记录。"""
import unicodedata
from uuid import uuid4

from domain import Problem, check, now, verify_version


def initialize(db):
    db.execute("""
        CREATE TABLE IF NOT EXISTS assets_class_revisions(
            station TEXT NOT NULL, catalog_version INTEGER NOT NULL CHECK(catalog_version>0),
            class_id TEXT NOT NULL, version INTEGER NOT NULL CHECK(version>0),
            parent_id TEXT NOT NULL, name TEXT NOT NULL, previous_name TEXT,
            reason TEXT NOT NULL, role TEXT NOT NULL, at TEXT NOT NULL,
            PRIMARY KEY(station, catalog_version), UNIQUE(station, class_id, version))
    """)


def include_custom(db, sid, classes):
    # 同一站一次读出各分组的最新版本。预置分类也带目录版本，空目录从 0 开始。
    rows = db.execute("""
        SELECT class_id, parent_id, name, version, catalog_version
        FROM assets_class_revisions AS r
        WHERE station=? AND version=(SELECT MAX(version) FROM assets_class_revisions
                                    WHERE station=r.station AND class_id=r.class_id)
        ORDER BY class_id""", (sid,)).fetchall()
    revision = max((row[4] for row in rows), default=0)
    for item in classes.values():
        item.update(stationId=sid, custom=False, version=0, catalogVersion=revision)
    for key, parent, name, version, _ in rows:
        root = classes.get(parent)
        check(root and root["parentId"] is None and key not in classes, 409, "模型分组与本站类型目录不符")
        classes[key] = dict(stationId=sid, id=key, name=name, type=root["type"], parentId=parent,
                            version=version, custom=True, catalogVersion=revision)
    return classes


def check_catalog(body, expected):
    value = body.get("catalogVersion")
    check(type(value) is int and value >= 0, 400, "请提供本站分类目录版本")
    check(value == expected, 409, "模型分类目录已变更，请刷新后核对")


def _text(value, label, limit):
    check(isinstance(value, str), 400, label + "须为文本")
    value = value.strip()
    check(0 < len(value) <= limit and not any(unicodedata.category(c).startswith("C") for c in value)
          and any(not c.isspace() and not unicodedata.category(c).startswith("M") for c in value),
          400, f"请填写不超过 {limit} 字的{label}，不含控制字符")
    return value


def _name_key(value):
    return unicodedata.normalize("NFKC", value).casefold()


def _custom(classes, key):
    row = classes.get(key)
    check(row, 404, "本站没有该模型分类")
    check(row["custom"], 400, "仅支持本站自建分组")
    return row


def _history(db, sid, group):
    rows = db.execute("""
        SELECT version,catalog_version,name,previous_name,reason,role,at
        FROM assets_class_revisions WHERE station=? AND class_id=? ORDER BY version DESC
    """, (sid, group["id"]))
    return [dict(group, version=v, catalogVersion=revision, name=name, previousName=previous,
                 reason=reason, role=role, at=at) for v, revision, name, previous, reason, role, at in rows]


def _save(db, sid, classes, key, body, role):
    expected = {"version" if key is not None else "parentId", "name", "catalogVersion", "reason"}
    check(isinstance(body, dict) and body.keys() == expected, 400, "请核对模型分组字段")
    name = _text(body["name"], "分组名称", 40)
    reason = _text(body["reason"], "变更原因", 200)
    if key is not None:
        current = _custom(classes, key)
        verify_version(body, current["version"])
        check(current["name"] != name, 400, "分组名称未修改")
        parent, version, previous = current["parentId"], current["version"] + 1, current["name"]
    else:
        parent = body["parentId"]
        check(isinstance(parent, str) and parent.strip(), 400, "请选择设备类型根分类")
        check(parent in classes, 404, "本站没有该模型分类")
        check(classes[parent]["parentId"] is None, 400, "只能在设备类型根分类下新增分组")
        key, version, previous = f"{sid}-MC-C-{uuid4().hex}", 1, None

    root = classes[parent]
    check_catalog(body, root["catalogVersion"])
    check(not any(row["id"] != key and row["type"] == root["type"] and
                  _name_key(row["name"]) == _name_key(name) for row in classes.values()),
          409, "本站同类型下已有同名分类")
    revision = root["catalogVersion"] + 1
    inserted = db.execute("""
        INSERT INTO assets_class_revisions(
            station,catalog_version,class_id,version,parent_id,name,previous_name,reason,role,at)
        VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING
    """, (sid, revision, key, version, parent, name, previous, reason, role, now()))
    check(inserted.rowcount == 1, 409, "模型分类目录已变更，请刷新后核对")
    return dict(stationId=sid, id=key, name=name, type=root["type"], parentId=parent,
                version=version, custom=True, catalogVersion=revision)


def handle(db, method, sid, tail, query, role, body, classes):
    check(not query, 400, "模型分类接口不接受筛选条件")
    if method == "GET":
        if not tail:
            return list(classes.values())
        if len(tail) == 2 and tail[1] == "history":
            return _history(db, sid, _custom(classes, tail[0]))
    if (method == "POST" and not tail) or (method == "PUT" and len(tail) == 1):
        check(role == "operator", 403, "仅本站运行员可维护模型分组")
        return _save(db, sid, classes, tail[0] if tail else None, body, role)
    raise Problem(404, "模型分类资源不存在")
