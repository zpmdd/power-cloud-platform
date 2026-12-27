"""本机虚构培训图片，按培训记录的版本与本轮次序追加。"""
import base64
import hashlib
import re
from pathlib import PureWindowsPath
from uuid import uuid4

from domain import Problem, check, verify_version
from modules.evidence.images import MAX_BYTES, decode
from .termination import require_open


_EXTENSIONS = {"image/png": (".png",), "image/jpeg": (".jpg", ".jpeg")}
_DAMAGED = "培训图片缺失或损坏，请核对备份后重试"


def initialize(db):
    db.execute("""CREATE TABLE IF NOT EXISTS training_photos (
        id TEXT PRIMARY KEY NOT NULL, stationId TEXT NOT NULL, recordId TEXT NOT NULL,
        name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL, sha256 TEXT NOT NULL,
        version INTEGER NOT NULL, position INTEGER NOT NULL, uploadedAt TEXT NOT NULL,
        content BLOB NOT NULL,
        UNIQUE(stationId, recordId, version, position),
        FOREIGN KEY(stationId, recordId) REFERENCES training_records(stationId, id))""")


def references(db, sid, record_id):
    rows = db.execute("""SELECT id,name,mime,size,sha256,version,position,uploadedAt
        FROM training_photos WHERE stationId=? AND recordId=? ORDER BY version,position""",
        (sid, record_id))
    return [dict(row) for row in rows]


def _decode(photo):
    check(isinstance(photo, dict), 400, "请逐张提供培训图片名称和数据")
    name, mime, content = decode(photo)
    check(len(name) <= 128, 400, "培训图片名称不能超过 128 个字符")
    filename = PureWindowsPath(name)
    check(filename.name == name, 400, "请使用不含路径的培训图片名称")
    check(filename.suffix.lower() in _EXTENSIONS[mime], 400, "培训图片扩展名与格式不符，请使用 PNG 或 JPEG")
    return name, mime, content


def append(db, record, body, at):
    check(isinstance(body, dict) and body.keys() == {"version", "photos"},
          400, "请提供培训记录版本和图片列表")
    check(type(body["version"]) is int and body["version"] > 0, 400, "培训记录版本须为正整数")
    verify_version(body, record["version"])
    require_open(record)
    files = body["photos"]
    check(isinstance(files, list) and 1 <= len(files) <= 3, 400, "每次请追加 1 至 3 张培训图片")

    # 先校验整批，再由统一写事务保存培训版本、图片和操作记录。
    sid, record_id, version = record["stationId"], record["id"], record["version"] + 1
    rows = []
    for position, photo in enumerate(files, 1):
        name, mime, content = _decode(photo)
        rows.append((uuid4().hex, sid, record_id, name, mime, len(content), hashlib.sha256(content).hexdigest(),
                     version, position, at, content))
    result = db.execute("""UPDATE training_records SET version=?,updatedAt=?
        WHERE stationId=? AND id=? AND version=?""", (version, at, sid, record_id, body["version"]))
    check(result.rowcount == 1, 409, "培训记录已变更，请刷新后重试")
    db.executemany("""INSERT INTO training_photos
        (id,stationId,recordId,name,mime,size,sha256,version,position,uploadedAt,content)
        VALUES(?,?,?,?,?,?,?,?,?,?,?)""", rows)
    return dict(record, version=version, updatedAt=at)


def download(db, sid, record_id, photo_id):
    check(re.fullmatch(r"[0-9a-f]{32}", photo_id), 404, "本站该培训记录下无此图片")
    row = db.execute("""SELECT p.name,p.mime,p.size,p.sha256,p.content
        FROM training_photos p JOIN training_records r ON r.stationId=p.stationId AND r.id=p.recordId
        WHERE p.stationId=? AND p.recordId=? AND p.id=?""", (sid, record_id, photo_id)).fetchone()
    check(row, 404, "本站该培训记录下无此图片")
    mime, content = row["mime"], row["content"]
    check(mime in _EXTENSIONS and isinstance(content, bytes) and 0 < len(content) <= MAX_BYTES
          and len(content) == row["size"] and hashlib.sha256(content).hexdigest() == row["sha256"],
          409, _DAMAGED)
    # 即使恢复的长度和摘要都相符，仍需按原图格式复核。下载直接返回库中原字节。
    try:
        encoded = base64.b64encode(content).decode("ascii")
        _decode(dict(name=row["name"], dataUrl=f"data:{mime};base64,{encoded}"))
    except Problem:
        raise Problem(409, _DAMAGED) from None
    return f"电力云平台-培训图片-{photo_id}{_EXTENSIONS[mime][0]}", mime, content
