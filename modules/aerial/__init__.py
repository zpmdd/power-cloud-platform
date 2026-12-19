"""站内航巡虚构演练，只接收手工记录，无设备通信。"""

import json
import re
import sqlite3
from collections import OrderedDict
from datetime import datetime
from uuid import uuid4

from domain import STATIONS, Problem, check, now, report_snapshot, station_allowed

from . import planning, rules


_INVALID = "航巡演练记录、关联或回执历史不一致"


def initialize(db):
    db.execute("""
        CREATE TABLE IF NOT EXISTS aerial_records (
            stationId TEXT NOT NULL, id TEXT NOT NULL, kind TEXT NOT NULL, code TEXT NOT NULL,
            version INTEGER NOT NULL, digest TEXT NOT NULL,
            PRIMARY KEY(stationId,id), UNIQUE(stationId,kind,code))""")
    db.execute("""
        CREATE TABLE IF NOT EXISTS aerial_history (
            stationId TEXT NOT NULL, serial INTEGER NOT NULL, id TEXT NOT NULL,
            version INTEGER NOT NULL, messageId TEXT, request TEXT NOT NULL, snapshot TEXT NOT NULL,
            PRIMARY KEY(stationId,serial), UNIQUE(stationId,id,version), UNIQUE(stationId,messageId),
            FOREIGN KEY(stationId,id) REFERENCES aerial_records(stationId,id))""")


def _json(data):
    return json.dumps(data, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False)


def _valid(condition):
    check(condition, 409, _INVALID)


class _Station:
    """按站内写入顺序重放，先前任务应按它登记时的设备关系复核。"""

    def __init__(self, sid):
        self.sid = sid
        self.serial = 0
        self.current = {}
        self.history = {}
        self.heads = {}
        self.codes = set()
        self.messages = {}
        self.generated = {}
        self.alerts = OrderedDict()
        self.active = {}

    def _alerts(self, item):
        key = item["id"]
        for kind in ("lowBattery", "offline"):
            alarm = self.active.get((key, kind))
            if kind in item["activeAlerts"] and not alarm:
                aid = f"{key}:{kind}:{item['version']}"
                self.active[key, kind] = self.alerts[aid] = dict(
                    id=aid, stationId=self.sid, simulation=True, kind=item["kind"], targetId=key,
                    type=kind, status="active", openedVersion=item["version"], openedAt=item["at"],
                    recoveredVersion=None, recoveredAt=None)
            elif kind not in item["activeAlerts"] and alarm:
                del self.active[key, kind]
                alarm.update(status="recovered", recoveredVersion=item["version"], recoveredAt=item["at"])
                self.alerts.move_to_end(alarm["id"])

    def append(self, key, kind, action, data, role, actor_id, at, stored=None):
        if kind in ("template", "plan"):
            item = planning.change(self, key, kind, action, data, role, actor_id, at, stored)
        elif action == "generate":
            item = planning.generate(self, key, data, role, actor_id, at, stored)
        else:
            item = rules.apply(self.current, self.sid, key, kind, action, data, role, actor_id, at)
            if action == "arrival" and stored is None:
                planning.verify_arrival(item)
        if item["action"] == "register":
            check((kind, item["code"]) not in self.codes, 409, "本站已有同类编码")
            self.codes.add((kind, item["code"]))
        if item["messageId"]:
            _valid(item["messageId"] not in self.messages)
            self.messages[item["messageId"]] = (data, item)
        if action == "telemetry":
            self._alerts(item)
        self.serial += 1
        previous = self.heads[key][-1] if key in self.heads else None
        digest = report_snapshot([previous, self.serial, item])
        self.heads[key] = (kind, item["code"], item["version"], digest)
        self.current.pop(key, None)
        self.current[key] = item
        self.history.setdefault(key, []).append(item)
        return item

    def replay(self, db):
        rows = db.execute("""
            SELECT serial,id,version,messageId,request,snapshot FROM aerial_history
            WHERE stationId=? ORDER BY serial""", (self.sid,))
        for serial, key, version, message, request, snapshot in rows:
            _valid(type(serial) is int and serial == self.serial + 1 and rules.valid_id(key))
            stored = json.loads(snapshot)
            kind, action, at = stored["kind"], stored["action"], stored["at"]
            role, actor_id = stored["role"], stored["actorId"]
            _valid(at.endswith("+08:00") and datetime.fromisoformat(at).isoformat(timespec="seconds") == at)
            # 计划任务保留原任务的公开动作，按已存的输入区分两种新增回执。
            fields = json.loads(request)
            if kind == "task" and action == "register" and "planId" in fields:
                action = "generate"
            elif kind == "task" and action == "receipt" and "deviceId" in fields:
                action = "arrival"
            rules.authorize(role, action, actor_id)
            data = rules.normalize(kind, action, fields)
            _valid(request == _json(data) and message == data.get("messageId"))
            expected = self.append(key, kind, action, data, role, actor_id, at, stored)
            _valid(type(version) is int and version == expected["version"] and snapshot == _json(expected))
        heads = db.execute("""
            SELECT id,kind,code,version,digest FROM aerial_records WHERE stationId=?""", (self.sid,))
        count = 0
        for key, kind, code, version, digest in heads:
            _valid(type(version) is int and self.heads.get(key) == (kind, code, version, digest))
            count += 1
        _valid(count == len(self.heads))

    def read(self, tail):
        if not tail:
            return dict(stationId=self.sid, simulation=True, lowBatteryThreshold=rules.LOW_BATTERY,
                        **{name: self.read([name]) for name in ("nests", "drones", "tasks", "alerts")})
        if tail == ["alerts"]:
            return list(reversed(self.alerts.values()))
        kind = rules.COLLECTIONS.get(tail[0])
        check(kind, 404, "航巡演练路径不存在")
        if len(tail) == 1:
            return [r for r in reversed(self.current.values()) if r["kind"] == kind]
        item = rules.find(self.current, kind, tail[1])
        if len(tail) == 2:
            return item
        check(tail[2:] == ["history"], 404, "航巡演练路径不存在")
        return self.history[tail[1]]


def _load(db, sid):
    state = _Station(sid)
    try:
        state.replay(db)
    except (Problem, TypeError, KeyError, ValueError, AttributeError, RecursionError, OverflowError):
        raise Problem(409, _INVALID) from None
    return state


def completed_tasks(db, sid):
    """只返回已完成任务。供影像登记核对原设备范围，手工任务仍用旧字段。"""
    return [{k: item[k] for k in ("id", "code", "name", "deviceIds") if k in item}
            for item in _load(db, sid).read(["tasks"]) if item["status"] == "completed"]


def check_restore(db):
    """只读检查每个站的两侧记录、历史状态、回执与关联，保留停用演练站的历史。"""
    try:
        known = {s["id"] for s in STATIONS}
        if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='trial_stations'").fetchone():
            known.update(s for s, in db.execute("SELECT station FROM trial_stations")
                         if isinstance(s, str) and re.fullmatch(r"T[0-9a-f]{12}", s))
        for sid, in db.execute("SELECT stationId FROM aerial_records UNION SELECT stationId FROM aerial_history"):
            _valid(sid in known)
            _load(db, sid)
    except sqlite3.DatabaseError:
        raise Problem(409, _INVALID) from None


def _save(db, state, item, data):
    sid, key, version = state.sid, item["id"], item["version"]
    digest = state.heads[key][-1]
    db.execute("SAVEPOINT aerial_write")
    try:
        if version == 1:
            saved = db.execute("""
                INSERT INTO aerial_records(stationId,id,kind,code,version,digest)
                VALUES(?,?,?,?,?,?)""", (sid, key, item["kind"], item["code"], version, digest))
        else:
            saved = db.execute("""
                UPDATE aerial_records SET version=?,digest=? WHERE stationId=? AND id=? AND version=?""",
                (version, digest, sid, key, version - 1))
        check(saved.rowcount == 1, 409, "记录已变更，请刷新")
        saved = db.execute("""
            INSERT INTO aerial_history(stationId,serial,id,version,messageId,request,snapshot)
            VALUES(?,?,?,?,?,?,?)""", (sid, state.serial, key, version, item["messageId"], _json(data), _json(item)))
        _valid(saved.rowcount == 1)
    except Exception:
        db.execute("ROLLBACK TO aerial_write")
        raise
    finally:
        db.execute("RELEASE aerial_write")


def handle(db, method, sid, tail, query, role, body, *, actor_id=None):
    check(station_allowed(db, role, sid), 403, "无该站权限")
    if method == "GET" and tail == ["planning"]:
        return planning.overview(_load(db, sid), query)
    check(not query, 400, "航巡演练不接受查询参数")
    if method == "GET":
        return _load(db, sid).read(tail)
    check(role != "manager", 403, "管理者仅可查阅")
    check(method == "POST", 405, "航巡演练仅支持查询或录入回执")
    check(tail and tail[0] in rules.COLLECTIONS, 404, "航巡演练路径不存在")
    kind = rules.COLLECTIONS[tail[0]]
    if len(tail) == 1:
        action, key = "register", uuid4().hex
    elif kind == "plan" and len(tail) == 3 and tail[2] == "tasks":
        kind, action, key = "task", "generate", uuid4().hex
    else:
        action = len(tail) == 3 and rules.ACTIONS[kind].get(tail[2])
        check(action, 404, "航巡演练路径不存在")
        key = tail[1]
    rules.authorize(role, action, actor_id)
    if action == "generate":
        check(isinstance(body, dict) and "planId" not in body, 400, "计划编号仅从路径读取")
        body = dict(body, planId=tail[1])
    data = rules.normalize(kind, action, body)
    # 服务已经持有写事务。独立调用时也先取得写锁，最终提交或回滚始终交给调用方。
    if not db.in_transaction:
        db.execute("BEGIN IMMEDIATE")
    state = _load(db, sid)
    if action == "generate":
        planning.day_value(data["date"])
        saved = state.generated.get((data["planId"], data["date"]))
        if saved:
            request, item = saved
            check(item["actorId"] == actor_id and request == data, 409, "本期已登记任务，请刷新")
            return item
    saved = state.messages.get(data.get("messageId"))
    if saved:
        request, item = saved
        check(item["kind"] == kind and item["id"] == key
              and item["actorId"] == actor_id and item["role"] == role and request == data,
              409, "消息号已用于不同回执")
        return item
    item = state.append(key, kind, action, data, role, actor_id, now())
    _save(db, state, item, data)
    return item
