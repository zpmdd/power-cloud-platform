"""仅供本机虚构演练的培训 PDF 原件。每次追加一份，保留上传时的版本和原始字节。"""
import base64
import binascii
import hashlib
import re
from pathlib import PureWindowsPath
from uuid import uuid4

from domain import Problem, check, verify_version
from modules.evidence.images import MAX_BYTES, valid_name
from .termination import require_open


PREFIX = "data:application/pdf;base64,"
_DAMAGED = "培训 PDF 原件缺失或损坏，请核对备份后重试"


def initialize(db):
    db.execute("""CREATE TABLE IF NOT EXISTS training_pdfs (
        id TEXT PRIMARY KEY NOT NULL, stationId TEXT NOT NULL, recordId TEXT NOT NULL,
        name TEXT NOT NULL, size INTEGER NOT NULL, sha256 TEXT NOT NULL,
        version INTEGER NOT NULL, uploadedAt TEXT NOT NULL, content BLOB NOT NULL,
        UNIQUE(stationId, recordId, version),
        FOREIGN KEY(stationId, recordId) REFERENCES training_records(stationId, id))""")


def references(db, sid, record_id):
    rows = db.execute("""SELECT id,name,size,sha256,version,uploadedAt
        FROM training_pdfs WHERE stationId=? AND recordId=? ORDER BY version""", (sid, record_id))
    return [dict(row, mime="application/pdf", position=1) for row in rows]


def _valid(name, content):
    return (valid_name(name) and name == name.strip() and len(name) <= 128
            and PureWindowsPath(name).name == name and PureWindowsPath(name).suffix.lower() == ".pdf"
            and isinstance(content, bytes) and 0 < len(content) <= MAX_BYTES
            and re.match(rb"%PDF-(?:1\.[0-7]|2\.0)[\r\n]", content)
            and re.search(rb"startxref\s+\d+\s+%%EOF\s*\Z", content))


def decode(name, data_url):
    check(isinstance(data_url, str) and data_url.startswith(PREFIX), 400, "请选择虚构 PDF 文件")
    payload = data_url[len(PREFIX):]
    check(len(payload) <= 4 * ((MAX_BYTES + 2) // 3), 400, "培训 PDF 原件不能超过 512 KiB")
    try:
        content = base64.b64decode(payload, validate=True)
    except (ValueError, binascii.Error):
        raise Problem(400, "PDF 编码无效，请重新选择") from None
    check(_valid(name, content) and base64.b64encode(content).decode("ascii") == payload,
          400, "请使用不含路径的 PDF 文件名和完整的虚构 PDF 原件，限 512 KiB")
    return content


def append(db, record, body, at):
    check(isinstance(body, dict) and body.keys() == {"version", "name", "dataUrl"},
          400, "请提供当前培训版本、PDF 文件名及原件")
    check(type(body["version"]) is int and body["version"] > 0, 400, "培训记录版本须为正整数")
    verify_version(body, record["version"])
    require_open(record)
    content = decode(body["name"], body["dataUrl"])
    sid, ident, version = record["stationId"], record["id"], record["version"] + 1
    result = db.execute("""UPDATE training_records SET version=?,updatedAt=?
        WHERE stationId=? AND id=? AND version=?""", (version, at, sid, ident, body["version"]))
    check(result.rowcount == 1, 409, "培训记录已变更，请刷新后重试")
    db.execute("""INSERT INTO training_pdfs
        (id,stationId,recordId,name,size,sha256,version,uploadedAt,content) VALUES(?,?,?,?,?,?,?,?,?)""",
        (uuid4().hex, sid, ident, body["name"], len(content), hashlib.sha256(content).hexdigest(),
         version, at, content))
    return dict(record, version=version, updatedAt=at)


def original(row, pdf_id):
    content = row["content"]
    check(_valid(row["name"], content) and len(content) == row["size"]
          and hashlib.sha256(content).hexdigest() == row["sha256"], 409, _DAMAGED)
    return f"电力云平台-培训原件-{pdf_id}.pdf", "application/pdf", content


def download(db, sid, record_id, pdf_id):
    missing = "本站该培训记录下无此 PDF 原件"
    check(re.fullmatch(r"[0-9a-f]{32}", pdf_id), 404, missing)
    row = db.execute("""SELECT p.name,p.size,p.sha256,p.content
        FROM training_pdfs p JOIN training_records r ON r.stationId=p.stationId AND r.id=p.recordId
        WHERE p.stationId=? AND p.recordId=? AND p.id=? AND p.version<=r.version""",
        (sid, record_id, pdf_id)).fetchone()
    check(row, 404, missing)
    return original(row, pdf_id)
