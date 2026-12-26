"""电力云平台 · 本机虚构巡检样例图。写入由提交任务的事务统一管理。"""
import json
import re
from hashlib import sha256
from threading import Lock

from domain import Problem, check, station_allowed, valid_task_history

from .images import MAX_BYTES, decode, new_photo_id, valid_name, verify


_UNAVAILABLE = "巡检照片原件缺失、损坏或与提交记录不符，请核实"
_LEGACY = {"id", "name", "mime", "size"}
_FIELDS = _LEGACY | {"sha256"}
_FORMATS = tuple((Lock(), {}) for _ in range(16))


def initialize(db):
    db.execute("""
        CREATE TABLE IF NOT EXISTS evidence_photos(
            station TEXT NOT NULL, task TEXT NOT NULL, id TEXT NOT NULL,
            version INTEGER NOT NULL, name TEXT NOT NULL, mime TEXT NOT NULL,
            content BLOB NOT NULL,
            PRIMARY KEY(station, task, id))""")


def _load(db, sid, tid, missing="任务不存在"):
    row = db.execute("SELECT data FROM tasks WHERE station=? AND id=?", (sid, tid)).fetchone()
    check(row, 404, missing)
    try:
        return json.loads(row[0])
    except (ValueError, TypeError, RecursionError):
        raise Problem(409, _UNAVAILABLE) from None


def _digest(mime, content, *, expected=None, decoded=False):
    # 仅复用实际字节和类型对应的格式校验结果。每个分片最多保留 16 个键。
    digest = sha256(content).hexdigest()
    check(expected is None or expected == digest, 409, _UNAVAILABLE)
    key = mime, digest
    lock, known = _FORMATS[hash(key) % len(_FORMATS)]
    with lock:
        if key not in known:
            if not decoded:
                try:
                    verify(mime, content)
                except Problem:
                    raise Problem(409, _UNAVAILABLE) from None
            if len(known) >= 16:
                del known[next(iter(known))]
            known[key] = None
    return digest


def _group(record):
    refs = record.get("photos", [])
    check(isinstance(refs, list) and len(refs) <= 3, 409, _UNAVAILABLE)
    for ref in refs:
        # 旧编号可能早于摘要字段，也可能已带摘要。新编号的每一处引用都必须有摘要。
        check(isinstance(ref, dict) and ref.keys() in (_LEGACY, _FIELDS)
              and isinstance(ref["id"], str) and re.fullmatch(r"[0-9a-f]{32}", ref["id"])
              and (ref["id"][12] == "4" or (ref["id"][12] == "8" and "sha256" in ref))
              and valid_name(ref["name"]) and ref["name"] == ref["name"].strip()
              and ref["mime"] in ("image/png", "image/jpeg")
              and type(ref["size"]) is int and 0 < ref["size"] <= MAX_BYTES
              and ("sha256" not in ref or isinstance(ref["sha256"], str)
                   and re.fullmatch(r"[0-9a-f]{64}", ref["sha256"])), 409, _UNAVAILABLE)
    return refs


def _originals(task):
    # 流转每步增加一版。只在初次出现时登记原图版本，沿用必须连续且各字段不变。
    originals, previous, latest = {}, set(), []
    for version, event in enumerate(task["history"], 1):
        if event["action"] != "submit":
            check("photos" not in event, 409, _UNAVAILABLE)
            continue
        latest = _group(event)
        # 同一次上传的新图由同一版服务生成。沿用图保留原始字段，不参加本轮比较。
        new_digest_flags = {"sha256" in ref for ref in latest if ref["id"] not in originals}
        check(len(new_digest_flags) <= 1, 409, _UNAVAILABLE)
        current = set()
        for ref in latest:
            pid = ref["id"]
            check(pid not in current, 409, _UNAVAILABLE)
            if pid in originals:
                check(pid in previous and originals[pid][1] == ref, 409, _UNAVAILABLE)
            else:
                originals[pid] = version, ref
            current.add(pid)
        previous = current
    check(_group(task) == latest, 409, _UNAVAILABLE)
    return originals


def _verify(db, sid, tid, task, requested=None, *, stored_tasks=None):
    check(isinstance(sid, str) and sid.strip() and isinstance(tid, str) and tid.strip()
          and isinstance(task, dict) and task.get("stationId") == sid and task.get("id") == tid
          and valid_task_history(task), 409, _UNAVAILABLE)
    expected = _originals(task)
    result = None
    rows = ()
    if stored_tasks is None or tid in stored_tasks:
        rows = db.execute("""SELECT id,version,name,mime,content FROM evidence_photos
                              WHERE station=? AND task=?""", (sid, tid))
    for pid, version, name, mime, content in rows:
        check(pid in expected, 409, _UNAVAILABLE)
        original_version, ref = expected.pop(pid)
        check(version == original_version and name == ref["name"] and mime == ref["mime"]
              and isinstance(content, bytes) and len(content) == ref["size"], 409, _UNAVAILABLE)
        _digest(mime, content, expected=ref.get("sha256"))
        if pid == requested:
            result = mime, content
    check(not expected, 409, _UNAVAILABLE)
    return result


def list_verifier(db, sid):
    """同一只读事务查一次本站有图工单，缺少原件仍按全部历史引用核对。"""
    stored = {row[0] for row in db.execute("SELECT DISTINCT task FROM evidence_photos WHERE station=?", (sid,))}

    def available(tid, task):
        try:
            _verify(db, sid, tid, task, stored_tasks=stored)
        except Problem as exc:
            if exc.status != 409:
                raise
            return False
        return True

    return available


def require_available(db, sid, tid, task):
    """用同一事务读出的完整任务核对全部历史原图。调用方负责权限，异常抛 409。"""
    _verify(db, sid, tid, task)


def save(db, sid, tid, version, photos):
    """在更新任务前校验并保存本次照片，version 为本次提交即将写入的版本。"""
    check(isinstance(photos, list) and len(photos) <= 3, 400, "照片须为数组，每次最多 3 张")
    task = _load(db, sid, tid)
    require_available(db, sid, tid, task)
    check(type(version) is int and version == task["version"] + 1, 409, "任务已变更，请刷新后重新填报")
    check(task["status"] in ("assigned", "returned"), 409, "当前状态不允许提交照片")

    # 顶层已与上次提交逐一核对，旧版四字段沿用时不补写历史摘要。
    reusable = {ref["id"]: ref for ref in task.get("photos", [])}
    refs, additions = [], []
    for photo in photos:
        check(isinstance(photo, dict), 400, "照片信息无效")
        if photo.keys() == {"id"}:
            pid = photo["id"]
            check(isinstance(pid, str) and pid in reusable, 400, "只能保留上次提交的照片，且不能重复")
            refs.append(reusable.pop(pid).copy())
        else:
            name, mime, content = decode(photo)
            pid = new_photo_id()
            refs.append(dict(id=pid, name=name, mime=mime, size=len(content),
                             sha256=_digest(mime, content, decoded=True)))
            additions.append((sid, tid, pid, version, name, mime, content))

    if additions:
        # 同批至多三张，合并为一条语句，任一主键冲突都不会留下前一张。
        groups = ",".join(["(?,?,?,?,?,?,?)"] * len(additions))
        db.execute("INSERT INTO evidence_photos(station,task,id,version,name,mime,content) VALUES " + groups,
                   [value for row in additions for value in row])
    return refs


def handle(db, method, sid, tail, query, role, body):
    check(station_allowed(db, role, sid), 403, "无该站权限")
    check(method == "GET", 403, "照片仅可随巡检结果提交")
    check(len(tail) == 2, 404, "照片不存在")
    check(not query, 400, "照片读取不接受查询参数")
    tid, pid = tail
    row = _verify(db, sid, tid, _load(db, sid, tid, "照片不存在"), pid)
    check(row, 404, "照片不存在")
    mime, content = row
    suffix = "png" if mime == "image/png" else "jpg"
    return f"{pid}.{suffix}", mime, content
