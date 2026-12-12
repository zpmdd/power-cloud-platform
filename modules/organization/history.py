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
    return [dict(stationId=sid, version=row["version"], kind=row["kind"], subjectId=row["subject"],
                 at=row["at"], applied=False, **json.loads(row["detail"])) for row in rows]
