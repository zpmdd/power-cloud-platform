"""缺陷分步附图。仅随本次进展或处理结果保存虚构样例图。"""

import json
import re
import sqlite3
from hashlib import sha256
from uuid import uuid4

from domain import STATIONS, Problem, check
from modules.evidence import images


ACTIONS = ("progress", "submit")
_MISMATCH = "消缺附图与原记录不符"


def initialize(db):
    db.execute("""
        CREATE TABLE IF NOT EXISTS defects_photos (
            stationId TEXT NOT NULL, defectId TEXT NOT NULL, version INTEGER NOT NULL,
            position INTEGER NOT NULL CHECK(position BETWEEN 1 AND 3),
            id TEXT NOT NULL UNIQUE, name TEXT NOT NULL, mime TEXT NOT NULL, content BLOB NOT NULL,
            PRIMARY KEY (stationId, defectId, version, position),
            FOREIGN KEY (stationId, defectId, version)
                REFERENCES defects_history(stationId, defectId, version))""")
    db.execute("""
        CREATE TABLE IF NOT EXISTS defects_photo_rounds (
            stationId TEXT NOT NULL, defectId TEXT NOT NULL, version INTEGER NOT NULL,
            manifest TEXT NOT NULL, PRIMARY KEY (stationId, defectId, version),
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


def _new_id():
    # 旧图使用 UUIDv4。新图以 UUIDv8 标识须有校验依据，避免依据单独丢失时降为旧图。
    value = uuid4().hex
    return value[:12] + "8" + value[13:]


def _manifest(key, action, rows):
    refs = [[pos, pid, name, mime, len(content), sha256(content).hexdigest()]
            for pos, pid, name, mime, content in rows]
    return json.dumps([*key, action, refs], separators=(",", ":"))


def save(db, sid, did, version, action, prepared):
    if not prepared:
        return
    key = sid, did, version
    rows = [(pos, _new_id(), *photo) for pos, photo in enumerate(prepared, 1)]
    saved = db.executemany("""
        INSERT INTO defects_photos(stationId,defectId,version,position,id,name,mime,content)
        VALUES (?,?,?,?,?,?,?,?)""", ((*key, *row) for row in rows))
    check(saved.rowcount == len(rows), 409, _MISMATCH)
    saved = db.execute("""
        INSERT INTO defects_photo_rounds(stationId,defectId,version,manifest)
        VALUES (?,?,?,?)""", (*key, _manifest(key, action, rows)))
    check(saved.rowcount == 1, 409, _MISMATCH)


def _has_table(db, table):
    return db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (table,)).fetchone() is not None


def _check_ref(pid, name, mime, size):
    check(isinstance(pid, str) and re.fullmatch(r"[0-9a-f]{32}", pid)
          and images.valid_name(name) and name == name.strip() and len(name) <= 128
          and mime in ("image/png", "image/jpeg") and 0 < size <= images.MAX_BYTES, 409, _MISMATCH)


def _verify_round(db, key, has_rounds, requested=None):
    event = db.execute("""
        SELECT h.action FROM defects_history h
        JOIN defects_records d ON d.stationId=h.stationId AND d.id=h.defectId
        JOIN defects_history latest ON latest.stationId=d.stationId AND latest.defectId=d.id
            AND latest.version=d.version AND latest.status=d.status
        JOIN defects_history prev ON prev.stationId=h.stationId AND prev.defectId=h.defectId
            AND prev.version=h.version-1
        WHERE h.stationId=? AND h.defectId=? AND h.version=? AND h.role='operator'
            AND typeof(d.version)='integer' AND h.version BETWEEN 2 AND d.version
            AND prev.status IN ('reported','returned')
            AND ((h.action='progress' AND h.status=prev.status)
                 OR (h.action='submit' AND h.status='submitted'))""", key).fetchone()
    check(event and type(key[2]) is int, 409, _MISMATCH)
    proof = has_rounds and db.execute("""
        SELECT manifest FROM defects_photo_rounds
        WHERE stationId=? AND defectId=? AND version=?""", key).fetchone()
    rows = db.execute("""
        SELECT position,id,name,mime,
               CASE WHEN typeof(content)='blob' AND length(content) BETWEEN 1 AND ? THEN content END
        FROM defects_photos WHERE stationId=? AND defectId=? AND version=?
        ORDER BY position LIMIT 4""", (images.MAX_BYTES, *key)).fetchall()
    check(1 <= len(rows) <= 3, 409, _MISMATCH)
    result = None
    for index, (pos, pid, name, mime, content) in enumerate(rows, 1):
        check(type(pos) is int and pos == index and isinstance(content, bytes), 409, _MISMATCH)
        _check_ref(pid, name, mime, len(content))
        check(pid[12] == ("8" if proof else "4"), 409, _MISMATCH)
        try:
            images.verify(mime, content)
        except Problem:
            raise Problem(409, _MISMATCH) from None
        if pid == requested:
            result = mime, content
    if proof:
        check(proof[0] == _manifest(key, event[0], rows), 409, _MISMATCH)
    return result


def _verify_rounds(db, registered, owner=()):
    # 从两侧取并集，既核旧照片，也能发现新轮次整组原件消失。
    has_rounds = _has_table(db, "defects_photo_rounds")
    where = " WHERE stationId=?1 AND defectId=?2" if owner else ""
    query = "SELECT DISTINCT stationId,defectId,version FROM defects_photos" + where
    if has_rounds:
        query += " UNION SELECT stationId,defectId,version FROM defects_photo_rounds" + where
    for sid, did, version in db.execute(query, owner):
        check(sid in registered and isinstance(did, str) and did.strip(), 409, _MISMATCH)
        _verify_round(db, (sid, did, version), has_rounds)


def check_restore(db):
    """只读核对所有站点消缺附图。旧库没有轮次表时仅核原有证据。"""
    try:
        registered = {s["id"] for s in STATIONS}
        if _has_table(db, "trial_stations"):
            # 停用的演练站也保留其历史。
            registered.update(s for s, in db.execute("SELECT station FROM trial_stations")
                              if isinstance(s, str) and re.fullmatch(r"T[0-9a-f]{12}", s))
        _verify_rounds(db, registered)
    except sqlite3.DatabaseError:
        raise Problem(409, _MISMATCH) from None


def require_available(db, sid, did):
    _verify_rounds(db, {sid}, (sid, did))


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
            _check_ref(ref["id"], ref["name"], ref["mime"], ref["size"])
            event.setdefault("photos", []).append(ref)


def read(db, sid, did, pid):
    row = db.execute("""
        SELECT p.version FROM defects_photos p
        JOIN defects_history h ON h.stationId=p.stationId AND h.defectId=p.defectId AND h.version=p.version
        JOIN defects_records d ON d.stationId=h.stationId AND d.id=h.defectId AND h.version<=d.version
        WHERE p.stationId=? AND p.defectId=? AND p.id=? AND h.action IN (?,?)""",
        (sid, did, pid, *ACTIONS)).fetchone()
    check(row, 404, "缺陷附图不存在")
    result = _verify_round(db, (sid, did, row[0]), _has_table(db, "defects_photo_rounds"), pid)
    check(result, 409, _MISMATCH)
    mime, content = result
    extension = "png" if mime == "image/png" else "jpg"
    return f"{pid}.{extension}", mime, content
