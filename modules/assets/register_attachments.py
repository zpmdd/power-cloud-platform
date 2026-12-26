"""已有虚构设备的登记附件。按设备追加，保留上传时的登记版本和原件字节。"""

import base64
import binascii
import hashlib
import re
from pathlib import PureWindowsPath
from uuid import uuid4

from database import IntegrityError
from domain import Problem, check, devices, now
from modules.evidence import images


_SUFFIXES = {"image/png": (".png",), "image/jpeg": (".jpg", ".jpeg"), "text/plain": (".txt",)}
_TEXT_PREFIX = "data:text/plain;base64,"
_DAMAGED = "设备资料缺失或损坏，请核对原件及登记版本"
_META = ("stationId", "deviceId", "id", "registerVersion", "version", "requestId",
         "name", "mime", "size", "sha256", "uploadedAt", "role")


def initialize(db):
    db.execute("""
        CREATE TABLE IF NOT EXISTS assets_register_attachments(
            stationId TEXT NOT NULL, deviceId TEXT NOT NULL, id TEXT PRIMARY KEY NOT NULL,
            registerVersion INTEGER NOT NULL, version INTEGER NOT NULL CHECK(version > 0),
            requestId TEXT NOT NULL, name TEXT NOT NULL, mime TEXT NOT NULL,
            size INTEGER NOT NULL, sha256 TEXT NOT NULL, uploadedAt TEXT NOT NULL,
            role TEXT NOT NULL, content BLOB NOT NULL,
            UNIQUE(stationId, deviceId, version), UNIQUE(stationId, deviceId, requestId),
            FOREIGN KEY(stationId, deviceId, registerVersion)
                REFERENCES assets_register(station, device, version))
    """)


def _identifier(value):
    return isinstance(value, str) and re.fullmatch(r"[0-9a-f]{32}", value)


def _text(payload):
    check(len(payload) <= 4 * ((images.MAX_BYTES + 2) // 3), 400, "单份设备资料不能超过 512 KiB")
    try:
        content = base64.b64decode(payload, validate=True)
        text = content.decode("utf-8-sig")
    except (ValueError, binascii.Error):
        raise Problem(400, "请提供有效的 UTF-8 文本和 Base64 编码") from None
    check(len(content) <= images.MAX_BYTES, 400, "单份设备资料不能超过 512 KiB")
    check(base64.b64encode(content).decode("ascii") == payload, 400, "文本编码无效，请重新选择")
    check(text and not re.search(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\ufeff]", text),
          400, "请提供非空的 UTF-8 纯文本，BOM 仅可位于文件开头")
    return content


def _decode(name, url):
    check(isinstance(name, str) and 1 <= len(name) <= 128 and name == name.strip()
          and name.isprintable() and PureWindowsPath(name).name == name,
          400, "文件名应为 1 至 128 个可打印字符，不得包含路径或首尾空白")
    check(isinstance(url, str) and url.startswith((_TEXT_PREFIX, "data:image/png;base64,", "data:image/jpeg;base64,")),
          400, "设备资料仅支持 PNG、JPEG 图片或 UTF-8 纯文本")
    if url.startswith(_TEXT_PREFIX):
        mime, content = "text/plain", _text(url[len(_TEXT_PREFIX):])
    else:
        _, mime, content = images.decode(dict(name=name, dataUrl=url))
    check(PureWindowsPath(name).suffix.lower() in _SUFFIXES[mime], 400, "文件扩展名与设备资料格式不符")
    return mime, content


def _original(row):
    mime, content = row["mime"], row["content"]
    check(mime in _SUFFIXES and isinstance(content, bytes) and 0 < len(content) <= images.MAX_BYTES
          and len(content) == row["size"] and hashlib.sha256(content).hexdigest() == row["sha256"],
          409, _DAMAGED)
    # 恢复后即使长度和摘要吻合，也须按登记格式复核，下载始终返回原始字节。
    try:
        encoded = base64.b64encode(content).decode("ascii")
        _decode(row["name"], f"data:{mime};base64,{encoded}")
    except Problem:
        raise Problem(409, _DAMAGED) from None
    return content


def _manifest(db, sid, did, current):
    # 清单只投影元数据，不把历史原件读入内存。
    items = [dict(row) for row in db.execute(f"""
        SELECT {','.join(_META)} FROM assets_register_attachments
        WHERE stationId=? AND deviceId=? ORDER BY version
    """, (sid, did))]
    last_register = 1
    for index, item in enumerate(items, 1):
        check(item["version"] == index and type(item["registerVersion"]) is int
              and last_register <= item["registerVersion"] <= current, 409, _DAMAGED)
        last_register = item["registerVersion"]
    return dict(stationId=sid, deviceId=did, registerVersion=current, version=len(items), items=items)


def _download(db, sid, did, key):
    missing = "本站该设备没有此登记附件"
    check(_identifier(key), 404, missing)
    row = db.execute("""
        SELECT a.*, r.version AS source FROM assets_register_attachments a
        LEFT JOIN assets_register r ON r.station=a.stationId AND r.device=a.deviceId
                                   AND r.version=a.registerVersion
        WHERE a.stationId=? AND a.deviceId=? AND a.id=?
    """, (sid, did, key)).fetchone()
    check(row, 404, missing)
    check(row["source"] is not None, 409, _DAMAGED)
    content = _original(row)
    mime = row["mime"]
    return f"电力云平台-设备资料-{key}{_SUFFIXES[mime][0]}", mime, content


def verified_references(db):
    """恢复核对按设备、附件序号回读。只返回操作引用，逐件校验原始字节。"""
    groups = db.execute("""
        SELECT DISTINCT a.stationId, a.deviceId, r.version
        FROM assets_register_attachments a LEFT JOIN assets_register r
          ON r.station=a.stationId AND r.device=a.deviceId AND r.active=1
        ORDER BY a.stationId, a.deviceId
    """)
    for sid, did, current in groups:
        check(type(current) is int and any(d["id"] == did for d in devices(sid)), 409, _DAMAGED)
        for item in _manifest(db, sid, did, current)["items"]:
            check(item["role"] == "operator" and _identifier(item["requestId"]), 409, _DAMAGED)
            _download(db, sid, did, item["id"])
            yield sid, did, item["version"], item["role"]


def _append(db, sid, did, current, body, role):
    check(isinstance(body, dict) and body.keys() == {"registerVersion", "version", "requestId", "name", "dataUrl"},
          400, "请提供登记版本、附件序号、请求号、文件名和原件")
    check(type(body["registerVersion"]) is int and body["registerVersion"] > 0
          and type(body["version"]) is int and body["version"] >= 0, 400, "登记版本或附件序号无效")
    request_id = body["requestId"]
    check(_identifier(request_id), 400, "请求号须为 32 位小写十六进制字符")
    name = body["name"]
    mime, content = _decode(name, body["dataUrl"])
    digest = hashlib.sha256(content).hexdigest()
    previous = db.execute("""
        SELECT * FROM assets_register_attachments WHERE stationId=? AND deviceId=? AND requestId=?
    """, (sid, did, request_id)).fetchone()
    # 已成功的请求可能在后续登记修订或追加后才重试。相同回执不触发任何写入。
    if previous:
        check(previous["registerVersion"] == body["registerVersion"] and previous["version"] == body["version"] + 1
              and previous["name"] == name and previous["mime"] == mime and previous["content"] == content,
              409, "该请求号已用于其他设备资料或版本，请刷新后核对")
        check(previous["size"] == len(content) and previous["sha256"] == digest
              and previous["role"] == role and _identifier(previous["id"]), 409, _DAMAGED)
        return {key: previous[key] for key in _META}

    check(body["registerVersion"] == current, 409, "设备台账已变更，请刷新后核对登记版本")
    count, latest = db.execute("""
        SELECT COUNT(*), COALESCE(MAX(version),0) FROM assets_register_attachments
        WHERE stationId=? AND deviceId=?
    """, (sid, did)).fetchone()
    check(count == latest, 409, _DAMAGED)
    check(body["version"] == latest, 409, "设备资料已追加，请刷新后核对附件序号")
    item = dict(stationId=sid, deviceId=did, id=uuid4().hex, registerVersion=current, version=latest + 1,
                requestId=request_id, name=name, mime=mime, size=len(content),
                sha256=digest, uploadedAt=now(), role=role)
    try:
        db.execute("""
            INSERT INTO assets_register_attachments
                (stationId,deviceId,id,registerVersion,version,requestId,name,mime,size,sha256,uploadedAt,role,content)
            VALUES(:stationId,:deviceId,:id,:registerVersion,:version,:requestId,:name,:mime,:size,:sha256,
                   :uploadedAt,:role,:content)
        """, dict(item, content=content))
    except IntegrityError as exc:
        raise Problem(409, "附件编号或版本冲突，请刷新后核对") from exc
    return item


def handle(db, method, sid, tail, role, body):
    check((method == "GET" and len(tail) in (2, 3)) or (method == "POST" and len(tail) == 2),
          404, "登记附件路径不存在")
    did = tail[0]
    if method == "POST":
        check(role == "operator", 403, "仅运行员可追加设备台账资料")
    check(any(dev["id"] == did for dev in devices(sid)), 404, "本站没有该设备")
    if method == "POST" and not db.in_transaction:
        db.begin_write()
    row = db.execute("""
        SELECT version FROM assets_register WHERE station=? AND device=? AND active=1
    """, (sid, did)).fetchone()
    check(row, 404, "本站没有该设备登记资料")
    if method == "POST":
        return _append(db, sid, did, row["version"], body, role)
    if len(tail) == 3:
        return _download(db, sid, did, tail[2])
    return _manifest(db, sid, did, row["version"])
