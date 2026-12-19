"""站内虚构交换记录。写入与公共操作记录使用调用方的同一事务。"""

import json
import re
import sqlite3
from collections import defaultdict
from datetime import date, datetime
from hashlib import sha256

from domain import SCOPES, Problem, check, devices, valid_task_history

from . import snapshots

SOURCES = ("meter-a", "meter-b")
SUBSCRIBERS = ("local-ops", "local-review")
MAX_RETRIES = 2
BAD_READING = "读数须为 0 至 1000000000 的整数（kWh）"
FAILED = "模拟本地投递失败"
INVALID = "本地交换记录、业务关联或投递历史不完整，请核对"


def initialize(db):
    db.execute("""
        CREATE TABLE IF NOT EXISTS exchange_messages(
            stationId TEXT NOT NULL, id TEXT NOT NULL, version INTEGER NOT NULL,
            source TEXT NOT NULL, messageNo TEXT NOT NULL, deviceId TEXT NOT NULL,
            date TEXT NOT NULL, dailyVersion INTEGER NOT NULL, dailyKwh INTEGER NOT NULL,
            defectId TEXT, taskId TEXT, correctsId TEXT, kwh INTEGER, status TEXT NOT NULL,
            readingHash TEXT NOT NULL, at TEXT NOT NULL, role TEXT NOT NULL, actorId TEXT,
            checksum TEXT NOT NULL, PRIMARY KEY(stationId,id),
            UNIQUE(stationId,source,messageNo), UNIQUE(stationId,correctsId),
            FOREIGN KEY(stationId,correctsId) REFERENCES exchange_messages(stationId,id))
    """)
    db.execute("""
        CREATE TABLE IF NOT EXISTS exchange_subscriptions(
            stationId TEXT NOT NULL, id TEXT NOT NULL, version INTEGER NOT NULL,
            source TEXT NOT NULL, subscriber TEXT NOT NULL,
            at TEXT NOT NULL, role TEXT NOT NULL, actorId TEXT, checksum TEXT NOT NULL,
            PRIMARY KEY(stationId,id), UNIQUE(stationId,source,subscriber))
    """)
    db.execute("""
        CREATE TABLE IF NOT EXISTS exchange_publications(
            stationId TEXT NOT NULL, id TEXT NOT NULL, messageId TEXT NOT NULL,
            subscriptionId TEXT NOT NULL, version INTEGER NOT NULL, status TEXT NOT NULL,
            PRIMARY KEY(stationId,id), UNIQUE(stationId,messageId,subscriptionId),
            FOREIGN KEY(stationId,messageId) REFERENCES exchange_messages(stationId,id),
            FOREIGN KEY(stationId,subscriptionId) REFERENCES exchange_subscriptions(stationId,id))
    """)
    db.execute("""
        CREATE TABLE IF NOT EXISTS exchange_attempts(
            stationId TEXT NOT NULL, publicationId TEXT NOT NULL, version INTEGER NOT NULL,
            status TEXT NOT NULL, at TEXT NOT NULL, role TEXT NOT NULL, actorId TEXT,
            checksum TEXT NOT NULL, PRIMARY KEY(stationId,publicationId,version),
            FOREIGN KEY(stationId,publicationId) REFERENCES exchange_publications(stationId,id))
    """)
    db.execute("""
        CREATE TABLE IF NOT EXISTS exchange_events(
            stationId TEXT NOT NULL, messageId TEXT NOT NULL, sequence INTEGER NOT NULL,
            kind TEXT NOT NULL, recordId TEXT, recordVersion INTEGER, expectedValue TEXT,
            occurredAt TEXT NOT NULL, delaySeconds INTEGER NOT NULL,
            PRIMARY KEY(stationId,sequence), UNIQUE(stationId,messageId),
            FOREIGN KEY(stationId,messageId) REFERENCES exchange_messages(stationId,id))
    """)


def digest(value):
    raw = json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False)
    return sha256(raw.encode("ascii")).hexdigest()


def append(db, table, item, links=None):
    # 只使用模块内构造的列名。每次投递的校验值同时覆盖不可换绑的两个业务编号。
    row = dict(item, checksum=digest([item, links]))
    placeholders = ",".join("?" for _ in row)
    saved = db.execute(f"INSERT INTO exchange_{table} ({','.join(row)}) VALUES ({placeholders})",
                       tuple(row.values()))
    require(saved.rowcount == 1)


def require(ok):
    check(ok, 409, INVALID)


def valid_actor(actor):
    return actor is None or isinstance(actor, str) and re.fullmatch("[a-f0-9]{32}", actor)


def valid_no(value):
    return isinstance(value, str) and re.fullmatch("[a-zA-Z0-9][a-zA-Z0-9_-]{0,39}", value)


def valid_reading(value):
    return type(value) is int and 0 <= value <= 10**9


def valid_date(day):
    try:
        return isinstance(day, str) and date.fromisoformat(day).isoformat() == day
    except ValueError:
        return False


def has_table(db, name):
    return db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (name,)).fetchone()


def day_values(db, sid, day):
    """从当前值反推每个可引用的日报版本，发现中间缺版即停止。"""
    row = db.execute("SELECT kwh,version FROM daily WHERE station=? AND day=?", (sid, day)).fetchone()
    check(row, 404, "本站没有这一天的日报")
    value, version = row
    require(valid_reading(value) and type(version) is int and version > 0)
    values = {version: value}
    for current, after, before in db.execute("""
            SELECT version,kwh,beforeKwh FROM revisions
            WHERE station=? AND day=? ORDER BY version DESC""", (sid, day)):
        require(version > 1 and current == version and after == value and valid_reading(before))
        version -= 1
        value = before
        values[version] = value
    require(version == 1)
    return values


def check_links(db, sid, item):
    device = item["deviceId"]
    check(any(d["id"] == device for d in devices(sid)), 404, "本站设备不存在")
    if item["defectId"] is not None:
        check(has_table(db, "defects_records") and db.execute("""
            SELECT 1 FROM defects_records WHERE stationId=? AND deviceId=? AND id=?
        """, (sid, device, item["defectId"])).fetchone(), 404, "没有匹配本站设备的缺陷")
    if item["taskId"] is not None:
        row = db.execute("SELECT data FROM tasks WHERE station=? AND id=?", (sid, item["taskId"])).fetchone()
        check(row, 404, "本站巡检工单不存在")
        try:
            task = json.loads(row[0])
        except (ValueError, TypeError, RecursionError):
            raise Problem(409, INVALID) from None
        require(isinstance(task, dict) and task.get("stationId") == sid
                and task.get("id") == item["taskId"] and valid_task_history(task))


def same_sample(original, item):
    if original.get("kind") != item.get("kind"):
        return False
    if item.get("kind") in snapshots.KINDS:
        return original["source"] == item["source"] and original["recordId"] == item["recordId"]
    return all(original[key] == item[key] for key in ("source", "deviceId", "date", "defectId", "taskId"))


def _check_entry(row, links=None):
    checksum = row.pop("checksum")
    require(checksum == digest([row, links]))
    require(row["role"] == "operator" and valid_actor(row["actorId"]))
    at = row["at"]
    require(at.endswith("+08:00") and datetime.fromisoformat(at).isoformat(timespec="seconds") == at)


def _rows(db, sid, table):
    order = {"attempts": "publicationId,version", "events": "sequence"}.get(table, "id")
    cursor = db.execute(f"SELECT * FROM exchange_{table} WHERE stationId=? ORDER BY {order}", (sid,))
    cursor.row_factory = sqlite3.Row
    for row in cursor:
        yield dict(row)


def _snapshot_value(db, sid, item, event, cache):
    if event:
        require(snapshots.elapsed(event["occurredAt"], item["at"]) == event["delaySeconds"])
        if event["kind"] != "energy":
            require(event["kind"] in snapshots.KINDS and event["recordId"] and event["recordVersion"]
                    and all(item[k] == v for k, v in snapshots.NO_DAY.items()))
            key = event["kind"], event["recordId"], event["recordVersion"]
            if key not in cache:
                cache[key] = snapshots.expected(db, sid, *key, historical=True)
            require(cache[key] == event["expectedValue"])
            return cache[key]
        require(all(event[k] is None for k in ("recordId", "recordVersion", "expectedValue")))
    check_links(db, sid, item)
    day = item["date"]
    require(valid_date(day))
    if day not in cache:
        cache[day] = day_values(db, sid, day)
    require(cache[day].get(item["dailyVersion"]) == item["dailyKwh"])
    return item["kwh"]


def _messages(db, sid):
    messages, cache, events = {}, {}, {}
    for sequence, event in enumerate(_rows(db, sid, "events"), 1):
        require(event["sequence"] == sequence)
        events[event["messageId"]] = event
    for item in _rows(db, sid, "messages"):
        event = events.pop(item["id"], None)
        _check_entry(item, event)
        require(re.fullmatch("m-[0-9a-f]{32}", item["id"]) and item["version"] == 1
                and item["source"] in SOURCES and valid_no(item["messageNo"]))
        value = _snapshot_value(db, sid, item, event, cache)
        fingerprint = item.pop("readingHash")
        if item["status"] == "rejected":
            require(item["correctsId"] is None and item["kwh"] is None and re.fullmatch("[0-9a-f]{64}", fingerprint))
            require(value is None or fingerprint != digest(value))
            item["reason"] = BAD_READING if value is None else snapshots.MISMATCH
        else:
            require(item["status"] == "accepted" and (isinstance(value, str) or valid_reading(value))
                    and fingerprint == digest(value))
            item["reason"] = None
        messages[item["id"]] = snapshots.message(item, event)
    require(not events)
    ordered = sorted((m for m in messages.values() if "sequence" in m), key=lambda m: m["sequence"])
    require(all(before["at"] <= after["at"] for before, after in zip(ordered, ordered[1:])))
    for item in messages.values():
        if item["correctsId"] is not None:
            original = messages.get(item["correctsId"])
            require(original and original["status"] == "rejected" and same_sample(original, item)
                    and original["at"] <= item["at"]
                    and ("sequence" not in item or original["sequence"] < item["sequence"]))
    return messages


def _subscriptions(db, sid):
    subscriptions = {}
    for sub in _rows(db, sid, "subscriptions"):
        _check_entry(sub)
        require(re.fullmatch("s-[0-9a-f]{32}", sub["id"]) and sub["version"] == 1
                and sub["source"] in SOURCES and sub["subscriber"] in SUBSCRIBERS)
        subscriptions[sub["id"]] = sub
    return subscriptions


def publication(item, history):
    left = MAX_RETRIES + 1 - item["version"] if item["status"] == "failed" else 0
    return dict(item, **history[-1], history=history, retriesLeft=left)


def _publications(db, sid, messages, subscriptions):
    attempts = defaultdict(list)
    for row in _rows(db, sid, "attempts"):
        attempts[row["publicationId"]].append(row)
    publications = {}
    for item in _rows(db, sid, "publications"):
        message, sub = messages.get(item["messageId"]), subscriptions.get(item["subscriptionId"])
        require(message and sub and message["status"] == "accepted" and message["source"] == sub["source"])
        history = attempts.pop(item["id"], [])
        require(re.fullmatch("p-[0-9a-f]{32}", item["id"]) and 1 <= len(history) <= 1 + MAX_RETRIES
                and len(history) == item["version"] and history[-1]["status"] == item["status"])
        last = max(message["at"], sub["at"])
        for version, entry in enumerate(history, 1):
            _check_entry(entry, [message["id"], sub["id"]])
            require(entry["version"] == version and entry["at"] >= last and
                    (entry["status"] == "failed" or version == len(history) and entry["status"] == "delivered"))
            last = entry["at"]
            entry.pop("publicationId")
            entry.pop("stationId")
            entry["reason"] = FAILED if entry["status"] == "failed" else None
        publications[item["id"]] = publication(item, history)
    require(not attempts)
    return publications


def read(db, sid):
    """展示、重放、重试和恢复共用同一组引用与历史检查。"""
    try:
        messages = _messages(db, sid)
        subscriptions = _subscriptions(db, sid)
        return messages, subscriptions, _publications(db, sid, messages, subscriptions)
    except (Problem, ValueError, TypeError, KeyError, AttributeError, RecursionError):
        raise Problem(409, INVALID) from None


def check_restore(db):
    """逐站包含停用的虚构测试站，不能因缺少上层记录漏查孤立的子表。"""
    try:
        registered = set(SCOPES["operator"])
        if has_table(db, "trial_stations"):
            registered.update(sid for (sid,) in db.execute("SELECT station FROM trial_stations")
                              if isinstance(sid, str) and re.fullmatch("T[0-9a-f]{12}", sid))
        for (sid,) in db.execute("""
                SELECT stationId FROM exchange_messages UNION SELECT stationId FROM exchange_subscriptions
                UNION SELECT stationId FROM exchange_publications UNION SELECT stationId FROM exchange_attempts
                UNION SELECT stationId FROM exchange_events
        """):
            require(sid in registered)
            read(db, sid)
    except (sqlite3.Error, Problem, ValueError, TypeError):
        raise Problem(409, INVALID) from None
