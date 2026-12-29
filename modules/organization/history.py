"""站点内的虚构目录调整。历史保留当时的显示名称，不依赖日后改名。"""
import json

from domain import check

from .preview import memberships


def initialize(db):
    db.execute("""
        CREATE TABLE IF NOT EXISTS organization_role_settings(
            station TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL, code TEXT NOT NULL,
            assignable INTEGER NOT NULL, PRIMARY KEY(station,id)
        )
    """)
    db.execute("""
        CREATE TABLE IF NOT EXISTS organization_history(
            station TEXT NOT NULL, version INTEGER NOT NULL, kind TEXT NOT NULL,
            subject TEXT, at TEXT NOT NULL, detail TEXT NOT NULL,
            PRIMARY KEY(station, version)
        )
    """)


def reserve_defaults(db, sid, roles):
    # 旧库允许自定义名称和字符。遇到重名，仅给新增角色的默认值加后缀并固定下来。
    entries = db.execute("SELECT id,name,code FROM organization_role_settings WHERE station=?", (sid,)).fetchall()
    if not entries:
        return
    saved = {key for key, _, _ in entries}
    names = {name.casefold() for _, name, _ in entries}
    codes = {code.casefold() for _, _, code in entries}

    def unique(value, used):
        candidate = value
        suffix = 2
        while candidate.casefold() in used:
            candidate = f"{value}-{suffix}"
            suffix += 1
        used.add(candidate.casefold())
        return candidate

    for role in roles:
        if role["id"] in saved:
            continue
        name = unique(role["name"], names)
        code = unique(role["code"], codes)
        if (name, code) != (role["name"], role["code"]):
            db.execute("INSERT INTO organization_role_settings(station,id,name,code,assignable) VALUES(?,?,?,?,?)",
                       (sid, role["id"], name, code, role["assignable"]))


def blank_role(sid, version, at):
    return dict(id=f"{sid}-RV{version}", createdAt=at, displayOrder=None, catalogOnly=True,
                scope="CUSTOM", departmentIds=[], permissions=[], assignable=False)


def _created_roles(db, sid, settings, version):
    # 编号只定位首版，必须有明确的本站创建原件才能还原目录定义。
    prefix = f"{sid}-RV"
    versions = []
    for key in settings:
        suffix = key.removeprefix(prefix)
        if key.startswith(prefix) and suffix.isdecimal() and len(suffix) <= len(str(version)):
            number = int(suffix)
            if 1 < number <= version and suffix == str(number):
                versions.append(number)
    versions.sort()
    for start in range(0, len(versions), 500):
        batch = versions[start:start + 500]
        marks = ",".join("?" for _ in batch)
        rows = db.execute(f"""SELECT version,subject,at,detail FROM organization_history
                              WHERE station=? AND kind='role' AND version IN ({marks}) ORDER BY version""",
                          (sid, *batch))
        for number, key, at, raw in rows:
            event = json.loads(raw)
            if event.get("created") is not True or event["after"].get("catalogOnly") is not True:
                continue
            role = blank_role(sid, number, at)
            check(event["before"] is None and key in settings and key == role["id"]
                  and all(k in event["after"] and event["after"][k] == value for k, value in role.items()),
                  409, "目录角色创建记录不一致，请核对")
            yield role


def apply_settings(db, sid, roles, version):
    rows = db.execute("SELECT * FROM organization_role_settings WHERE station=?", (sid,))
    settings = {row["id"]: row for row in rows}
    roles.extend(_created_roles(db, sid, settings, version))
    for role in roles:
        row = settings.get(role["id"])
        if row:
            role.update(name=row["name"], code=row["code"], assignable=bool(row["assignable"]))


def _labels(data, kind, before, after, impact):
    ids = set()
    for item in (before or {}, after):
        for field in ("roleIds", "userIds", "departmentIds", "otherDepartmentIds"):
            ids.update(item.get(field, []))
        for field in ("primaryDepartmentId", "parentId"):
            if item.get(field):
                ids.add(item[field])
    if kind == "department":
        # 冻结迁移的子树、原上级和新上级。以后改名不影响本次来源与成员的显示。
        subtree = {after["id"]}
        for dept in data["departments"]:
            if dept["parentId"] in subtree:
                subtree.add(dept["id"])
        ids.update(subtree)
        affected = {row["userId"] for row in impact["users"]}
        ids.update(affected)
        for user in data["users"]:
            if user["id"] in affected:
                ids.update(memberships(user))
    if kind in ("user", "department"):
        rows = (impact,) if kind == "user" else impact["users"]
        for row in rows:
            for access in (row["before"], row["after"]):
                ids.update(access["sourceIds"])
                ids.update(access["roleIds"])
    return {item["id"]: item["name"] for group in ("departments", "roles", "users")
            for item in data[group] if item["id"] in ids}


def record(db, data, at, kind, before, after, impact=None):
    sid = data["stationId"]
    if kind == "role":
        values = after["name"], after["code"], after["assignable"]
        inserted = db.execute("""INSERT INTO organization_role_settings
                      (station,id,name,code,assignable) VALUES(?,?,?,?,?) ON CONFLICT(station,id) DO NOTHING""",
                              (sid, after["id"], *values))
        if not inserted.rowcount:
            check(before is not None, 409, "目录角色编号已存在，请刷新核对")
            db.execute("""UPDATE organization_role_settings SET name=?,code=?,assignable=?
                          WHERE station=? AND id=?""", (*values, sid, after["id"]))
    labels = _labels(data, kind, before, after, impact)
    detail = dict(before=before, after=after, labels=labels, impact=impact)
    if kind in ("user", "role") and before is None:
        detail["created"] = True
    if kind == "department":
        detail["created"] = before is None
    if kind == "draft":
        # 保存时冻结每份档案的预计动作。后续调岗、改名或目录扩充不得重算这份历史。
        names = {user["id"]: user["name"] for user in data["users"]}
        detail["forecast"] = [
            dict(userId=row["userId"], name=names[row["userId"]],
                 permissions=row["after"]["permissions"], reason=row["after"]["reason"])
            for row in data["preview"]["users"]
        ]
    db.execute("""INSERT INTO organization_history(station,version,kind,subject,at,detail)
                  VALUES(?,?,?,?,?,?)""",
               (sid, data["version"], kind, after.get("id"), at, json.dumps(detail)))


def read(db, sid, subject=None, *, include_departments=False):
    sql = "SELECT * FROM organization_history WHERE station=?"
    args = [sid]
    if not include_departments:
        sql += " AND kind IN ('user','role','draft')"
    elif subject:
        sql += " AND kind='department'"
    if subject:
        sql += " AND subject=?"
        args.append(subject)
    rows = db.execute(sql + " ORDER BY version DESC", args)
    entries = [dict(stationId=sid, version=row["version"], kind=row["kind"], subjectId=row["subject"],
                    at=row["at"], applied=False, **json.loads(row["detail"])) for row in rows]
    for entry in entries:
        if entry["kind"] == "user" and entry.get("created") and entry["before"] is None:
            # 旧界面会直接读取调整前的部门和角色。只在返回时提供占位值，历史原件保留 null。
            entry["before"] = dict(exists=False, id=entry["subjectId"], name="未建档", enabled=False,
                                   primaryDepartmentId="", otherDepartmentIds=[], roleIds=[])
        elif entry["kind"] == "role" and entry.get("created") and entry["before"] is None:
            entry["before"] = dict(exists=False, id=entry["subjectId"], name="未创建", code="", assignable=False)
    return entries
