"""电力云平台 · 本机虚构巡检样例图。写入由提交任务的事务统一管理。"""
import json
from uuid import uuid4

from domain import station_allowed, check

from .images import decode


def initialize(db):
    db.execute("""
        CREATE TABLE IF NOT EXISTS evidence_photos(
            station TEXT NOT NULL, task TEXT NOT NULL, id TEXT NOT NULL,
            version INTEGER NOT NULL, name TEXT NOT NULL, mime TEXT NOT NULL,
            content BLOB NOT NULL,
            PRIMARY KEY(station, task, id))""")


def save(db, sid, tid, version, photos):
    """在更新任务前校验并保存本次照片，version 为本次提交即将写入的版本。"""
    check(isinstance(photos, list) and len(photos) <= 3, 400, "照片须为数组，每次最多 3 张")
    row = db.execute("SELECT data FROM tasks WHERE station=? AND id=?", (sid, tid)).fetchone()
    check(row, 404, "任务不存在")
    task = json.loads(row[0])
    check(type(version) is int and version == task["version"] + 1, 409, "任务已变更，请刷新后重新填报")
    check(task["status"] in ("assigned", "returned"), 409, "当前状态不允许提交照片")

    # 必须先定位上次提交，再取其照片。无图提交也会终止更早照片的复用。
    previous = next((e for e in reversed(task["history"]) if e["action"] == "submit"), {})
    reusable = {ref["id"] for ref in previous.get("photos", [])}
    refs, additions = [], []
    for photo in photos:
        check(isinstance(photo, dict), 400, "照片信息无效")
        if photo.keys() == {"id"}:
            pid = photo["id"]
            check(isinstance(pid, str) and pid in reusable, 400, "只能保留上次提交的照片，且不能重复")
            reusable.remove(pid)
            stored = db.execute("""
                SELECT id,name,mime,length(content) AS size FROM evidence_photos
                WHERE station=? AND task=? AND id=? AND version<?""",
                (sid, tid, pid, version)).fetchone()
            check(stored, 400, "原照片不可用，请移除后重新选择")
            refs.append(dict(stored))
        else:
            name, mime, content = decode(photo)
            pid = uuid4().hex
            refs.append(dict(id=pid, name=name, mime=mime, size=len(content)))
            additions.append((sid, tid, pid, version, name, mime, content))

    if additions:
        db.executemany("""
            INSERT INTO evidence_photos(station,task,id,version,name,mime,content)
            VALUES(?,?,?,?,?,?,?)""", additions)
    return refs


def handle(db, method, sid, tail, query, role, body):
    check(station_allowed(db, role, sid), 403, "无该站权限")
    check(method == "GET", 403, "照片仅可随巡检结果提交")
    check(len(tail) == 2, 404, "照片不存在")
    check(not query, 400, "照片读取不接受查询参数")
    tid, pid = tail
    row = db.execute("""
        SELECT p.mime,p.content FROM evidence_photos p
        JOIN tasks t ON t.station=p.station AND t.id=p.task
        WHERE p.station=? AND p.task=? AND p.id=?""", (sid, tid, pid)).fetchone()
    check(row, 404, "照片不存在")
    suffix = "png" if row["mime"] == "image/png" else "jpg"
    return f"{pid}.{suffix}", row["mime"], row["content"]
