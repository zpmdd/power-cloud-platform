"""站点内的虚构目录调整。历史保留当时的显示名称，不依赖日后改名。"""
import json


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


def apply_settings(db, sid, roles):
    rows = db.execute("SELECT * FROM organization_role_settings WHERE station=?", (sid,))
    settings = {row["id"]: row for row in rows}
    for role in roles:
        row = settings.get(role["id"])
        if row:
            role.update(name=row["name"], code=row["code"], assignable=bool(row["assignable"]))


def record(db, data, at, kind, before, after, impact=None):
    sid = data["stationId"]
    if kind == "role":
        db.execute("""INSERT OR REPLACE INTO organization_role_settings
                      (station,id,name,code,assignable) VALUES(?,?,?,?,?)""",
                   (sid, after["id"], after["name"], after["code"], after["assignable"]))
    labels = {}
    for field, group in (("roleIds", "roles"), ("userIds", "users"), ("departmentIds", "departments")):
        ids = set((before or {}).get(field, [])) | set(after.get(field, []))
        labels.update({item["id"]: item["name"] for item in data[group] if item["id"] in ids})
    detail = dict(before=before, after=after, labels=labels, impact=impact)
    if kind == "user" and before is None:
        detail["created"] = True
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


def read(db, sid, subject=None):
    sql = "SELECT * FROM organization_history WHERE station=?"
    args = [sid]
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
    return entries
