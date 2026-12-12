"""虚构生产附图。每张原件只写一次，每次提交另存有序引用，随工单事务提交。"""
import base64
import re
from hashlib import sha256
from uuid import uuid4

from domain import Problem, check
from modules.evidence import images


_UNAVAILABLE = "生产任务附图原件缺失、损坏或与提交记录不符，仅可查看，请核实"
_EXTENSIONS = {"image/png": "png", "image/jpeg": "jpg"}


def initialize(db):
    db.execute("""
        CREATE TABLE IF NOT EXISTS production_photos(
            stationId TEXT NOT NULL, taskId TEXT NOT NULL, id TEXT NOT NULL,
            name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL,
            sha256 TEXT NOT NULL, content BLOB NOT NULL,
            PRIMARY KEY(stationId,taskId,id),
            FOREIGN KEY(stationId,taskId) REFERENCES production_tasks(stationId,id))""")
    db.execute("""
        CREATE TABLE IF NOT EXISTS production_photo_refs(
            stationId TEXT NOT NULL, taskId TEXT NOT NULL, version INTEGER NOT NULL,
            position INTEGER NOT NULL, id TEXT NOT NULL,
            PRIMARY KEY(stationId,taskId,version,position),
            UNIQUE(stationId,taskId,version,id),
            FOREIGN KEY(stationId,taskId,id) REFERENCES production_photos(stationId,taskId,id))""")


def _decode(photo):
    if isinstance(photo.get("name"), str):
        photo = dict(photo, name=photo["name"].strip())
    name, mime, content = images.decode(photo)
    check(len(name) <= 100 and name not in (".", "..") and not re.match(r"[a-zA-Z]:", name),
          400, "请使用不含路径且不超过 100 字的照片名称")
    return name, mime, content


def save(db, task, photos):
    check(isinstance(photos, list) and 1 <= len(photos) <= 3, 400, "带图提交须提供 1 至 3 张照片")
    previous = next((e for e in reversed(task["history"]) if e["action"] == "submit"), {})
    reusable = {ref["id"]: ref for ref in previous.get("photos", [])}
    sid, tid, version = task["stationId"], task["id"], task["version"] + 1
    refs, originals = [], []
    for photo in photos:
        check(isinstance(photo, dict), 400, "照片信息无效")
        if photo.keys() == {"id"}:
            pid = photo["id"]
            check(isinstance(pid, str) and pid in reusable, 400, "只能保留本单上次提交的照片，且不能重复")
            refs.append(reusable.pop(pid).copy())
        else:
            name, mime, content = _decode(photo)
            ref = dict(id=uuid4().hex, name=name, mime=mime, size=len(content),
                       sha256=sha256(content).hexdigest())
            originals.append(dict(ref, stationId=sid, taskId=tid, content=content))
            refs.append(ref)

    db.executemany("""
        INSERT INTO production_photos(stationId,taskId,id,name,mime,size,sha256,content)
        VALUES(:stationId,:taskId,:id,:name,:mime,:size,:sha256,:content)""", originals)
    db.executemany("""
        INSERT INTO production_photo_refs(stationId,taskId,version,position,id)
        VALUES(?,?,?,?,?)""", [(sid, tid, version, i, ref["id"]) for i, ref in enumerate(refs, 1)])
    return refs


def _public_ref(ref):
    return (isinstance(ref, dict) and ref.keys() == {"id", "name", "mime", "size", "sha256"}
            and isinstance(ref["id"], str) and re.fullmatch(r"[0-9a-f]{32}", ref["id"])
            and isinstance(ref["sha256"], str) and re.fullmatch(r"[0-9a-f]{64}", ref["sha256"])
            and isinstance(ref["name"], str) and 0 < len(ref["name"]) <= 100
            and ref["name"].isprintable() and ref["name"] == ref["name"].strip()
            and isinstance(ref["mime"], str) and ref["mime"] in _EXTENSIONS
            and type(ref["size"]) is int and 0 < ref["size"] <= images.MAX_BYTES)


def _public_group(refs):
    return isinstance(refs, list) and 1 <= len(refs) <= 3 and all(_public_ref(ref) for ref in refs)


def _matches(db, task, *, verify_format):
    # 工单历史与独立的版本、顺序记录双向核对。丢掉整组引用也不能变成正常无图单。
    expected, links, previous = {}, [], set()
    history = task["history"]
    for version, event in enumerate(history if isinstance(history, list) else [], 1):
        if not isinstance(event, dict):
            continue
        if "photos" not in event:
            if event.get("action") == "submit":
                previous = set()
            continue
        if event.get("action") != "submit" or not _public_group(event["photos"]):
            return False
        current = set()
        for position, ref in enumerate(event["photos"], 1):
            pid = ref["id"]
            if pid in current or (pid in expected and (pid not in previous or expected[pid] != ref)):
                return False
            current.add(pid)
            expected[pid] = ref
            links.append((version, position, pid))
        previous = current

    key = (task["stationId"], task["id"])
    rows = db.execute("""SELECT version,position,id FROM production_photo_refs
        WHERE stationId=? AND taskId=? ORDER BY version,position""", key)
    if links != [tuple(row) for row in rows]:
        return False
    # 每个原件只核对一次。列表核对元数据和摘要，详情、原件读取及正式流转还会重新解码。
    for row in db.execute("""SELECT id,name,mime,size,sha256,content FROM production_photos
            WHERE stationId=? AND taskId=?""", key):
        stored = dict(row)
        content = stored.pop("content")
        if (expected.pop(stored["id"], None) != stored or not isinstance(content, bytes)
                or len(content) != stored["size"] or sha256(content).hexdigest() != stored["sha256"]):
            return False
        if verify_format:
            encoded = base64.b64encode(content).decode("ascii")
            try:
                photo = dict(name=stored["name"], dataUrl=f"data:{stored['mime']};base64,{encoded}")
                name, _, _ = _decode(photo)
            except Problem:
                return False
            if name != stored["name"]:
                return False
    return not expected


def inspect(db, task, *, verify_format=True):
    if not _matches(db, task, verify_format=verify_format):
        task["photosUnavailable"] = True
        # 格式已损坏的整组引用不传给客户端。只处理响应，保留库内原文供核查。
        history = task["history"]
        for event in history if isinstance(history, list) else []:
            if isinstance(event, dict) and "photos" in event and not _public_group(event["photos"]):
                del event["photos"]
    return task


def inspect_list(db, sid, tasks):
    # 批量排除没有附图的历史工单，避免为每张无图单单独查库。
    related = {row[0] for row in db.execute("""
        SELECT taskId FROM production_photos WHERE stationId=?
        UNION SELECT taskId FROM production_photo_refs WHERE stationId=?""", (sid, sid))}
    for task in tasks:
        history = task["history"]
        if task["id"] in related or (isinstance(history, list) and
                any(isinstance(e, dict) and "photos" in e for e in history)):
            inspect(db, task, verify_format=False)
    return tasks


def require_available(db, task):
    check(_matches(db, task, verify_format=True), 409, _UNAVAILABLE)


def download(db, task, pid):
    require_available(db, task)
    row = db.execute("""SELECT mime,content FROM production_photos
        WHERE stationId=? AND taskId=? AND id=?""", (task["stationId"], task["id"], pid)).fetchone()
    check(row, 404, "本站该生产任务下无此照片")
    return f"{pid}.{_EXTENSIONS[row['mime']]}", row["mime"], row["content"]
