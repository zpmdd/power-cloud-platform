"""缺陷分步附图。仅随本次进展或处理结果保存虚构样例图。"""

from uuid import uuid4

from domain import check
from modules.evidence import images


ACTIONS = ("progress", "submit")


def initialize(db):
    db.execute("""
        CREATE TABLE IF NOT EXISTS defects_photos (
            stationId TEXT NOT NULL, defectId TEXT NOT NULL, version INTEGER NOT NULL,
            position INTEGER NOT NULL CHECK(position BETWEEN 1 AND 3),
            id TEXT NOT NULL UNIQUE, name TEXT NOT NULL, mime TEXT NOT NULL, content BLOB NOT NULL,
            PRIMARY KEY (stationId, defectId, version, position),
            FOREIGN KEY (stationId, defectId, version)
                REFERENCES defects_history(stationId, defectId, version))""")


def prepare(photos):
    check(isinstance(photos, list) and len(photos) <= 3, 400, "附图须为数组，每次最多 3 张")
    prepared = []
    for photo in photos:
        check(isinstance(photo, dict), 400, "附图信息无效")
        name, mime, content = images.decode(photo)
        check(len(name) <= 128, 400, "附图文件名不能超过 128 个字符")
        prepared.append((name, mime, content))
    return prepared


def save(db, sid, did, version, prepared):
    if prepared:
        db.executemany("""
            INSERT INTO defects_photos(stationId,defectId,version,position,id,name,mime,content)
            VALUES (?,?,?,?,?,?,?,?)""",
            ((sid, did, version, position, uuid4().hex, name, mime, content)
             for position, (name, mime, content) in enumerate(prepared, 1)))


def attach(db, sid, did, history):
    events = {e["version"]: e for e in history if e["action"] in ACTIONS}
    if not events:
        return
    # 一次读取引用，不载入图片内容。旧单和无图动作保留原字段。
    rows = db.execute("""
        SELECT version,id,name,mime,length(content) AS size FROM defects_photos
        WHERE stationId=? AND defectId=? ORDER BY version,position""", (sid, did))
    for row in rows:
        ref = dict(row)
        event = events.get(ref.pop("version"))
        if event is not None:
            event.setdefault("photos", []).append(ref)


def read(db, sid, did, pid):
    row = db.execute("""
        SELECT p.mime,p.content FROM defects_photos p
        JOIN defects_history h ON h.stationId=p.stationId AND h.defectId=p.defectId AND h.version=p.version
        JOIN defects_records d ON d.stationId=h.stationId AND d.id=h.defectId AND h.version<=d.version
        WHERE p.stationId=? AND p.defectId=? AND p.id=? AND h.action IN (?,?)""",
        (sid, did, pid, *ACTIONS)).fetchone()
    check(row, 404, "缺陷附图不存在")
    extension = "png" if row["mime"] == "image/png" else "jpg"
    return f"{pid}.{extension}", row["mime"], row["content"]
