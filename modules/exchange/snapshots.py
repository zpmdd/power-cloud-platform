"""只取演练所需的编号、当版字段和版本，不复制原业务正文。"""

import json
import re
from datetime import datetime

from domain import TRANSITIONS, Problem, check, devices, valid_task_history
from modules.assets.catalog import model_classes
from modules.defects import withdrawals

KINDS = ("station", "device", "defect", "inspection")
THRESHOLD = 300
MISMATCH = "推送值与本站记录的指定版本不一致"
# 旧消息主表的电量列有非空约束。无日报使用不可能成为有效日报的保留组合。
NO_DAY = dict(deviceId="", date="", dailyVersion=0, dailyKwh=-1, kwh=None, defectId=None, taskId=None)


def elapsed(occurred, received):
    try:
        if isinstance(occurred, str):
            start = datetime.fromisoformat(occurred)
            if occurred.endswith("+08:00") and start.isoformat(timespec="seconds") == occurred:
                seconds = int((datetime.fromisoformat(received) - start).total_seconds())
                check(seconds >= 0, 400, "发生时间不得晚于服务端接收时间")
                return seconds
    except ValueError:
        pass
    raise Problem(400, "请填写东八区整秒发生时间")


def _valid(ok):
    check(ok, 409, "本站关联记录或版本历史不完整，请核对")


def _inspection(raw, sid, key, version):
    try:
        task = json.loads(raw)
    except (TypeError, ValueError, RecursionError):
        raise Problem(409, "本站巡检工单无法核对") from None
    _valid(isinstance(task, dict) and task.get("stationId") == sid and task.get("id") == key)
    if version is not None:
        # 工单只存当前状态和动作序列。只用原来那一段动作重建历史版。
        _valid(isinstance(task.get("history"), list) and 1 <= version <= len(task["history"]))
        history = task["history"][:version]
        _valid(isinstance(history[-1], dict))
        action = history[-1].get("action")
        _valid(isinstance(action, str) and (action == "assign" or action in TRANSITIONS))
        status = "assigned" if action == "assign" else TRANSITIONS[action][2]
        task = dict(task, history=history, version=version, status=status)
    _valid(valid_task_history(task))
    return task["version"], task["status"]


def _rows(db, sid, kind, key, version):
    # 新推送取最新行，重放和恢复直接取当时的版本。
    if kind == "inspection":
        for tid, raw in db.execute("SELECT id,data FROM tasks WHERE station=? AND (? IS NULL OR id=?)",
                                   (sid, key, key)):
            yield tid, *_inspection(raw, sid, tid, version)
        return
    if kind == "defect":
        active = f" AND {withdrawals.ACTIVE}" if version is None else ""
        for did, current, status, rev, snapshot, count in db.execute(f"""
                SELECT d.id,d.version,d.status,h.version,h.status,
                    (SELECT COUNT(*) FROM defects_history p WHERE p.stationId=d.stationId
                     AND p.defectId=d.id AND p.version BETWEEN 1 AND h.version)
                FROM defects_records d
                LEFT JOIN defects_history h ON d.stationId=h.stationId AND d.id=h.defectId
                    AND h.version=COALESCE(?,d.version)
                WHERE d.stationId=? AND (? IS NULL OR d.id=?){active}""", (version, sid, key, key)):
            _valid(count == rev and snapshot in ("reported", "submitted", "returned", "archived")
                   and (version is not None or (current, status) == (rev, snapshot)))
            yield did, rev, snapshot
        return
    if kind == "station":
        for station, rev, status, count in db.execute("""
                SELECT station,version,status,(SELECT COUNT(*) FROM sites_versions p
                    WHERE p.station=s.station AND p.version BETWEEN 1 AND s.version)
                FROM sites_versions s WHERE station=? AND (? IS NULL OR version=?)
                ORDER BY version DESC LIMIT 1""", (sid, version, version)):
            _valid(count == rev and status in ("active", "inactive"))
            if key is None or key == station:
                yield station, rev, status
        return
    types = {dev["id"]: dev["type"] for dev in devices(sid)}
    classes = model_classes(db, sid) if version is None else None
    for did, rev, model, count in db.execute("""
            SELECT b.device,b.version,b.model_class,(SELECT COUNT(*) FROM assets_bindings p
                WHERE p.station=b.station AND p.device=b.device AND p.version BETWEEN 1 AND b.version)
            FROM assets_bindings b
            WHERE b.station=? AND (? IS NULL OR b.device=?) AND b.version=COALESCE(?,(
                SELECT MAX(v.version) FROM assets_bindings v WHERE v.station=b.station AND v.device=b.device))
            """, (sid, key, key, version)):
        _valid(count == rev and did in types and isinstance(model, str) and model.startswith(sid + "-MC-")
               and re.fullmatch(r"[A-Za-z0-9_-]{1,80}", model))
        if classes is not None:
            _valid(model in classes and classes[model]["type"] == types[did])
        yield did, rev, model


def candidates(db, sid, kind=None, key=None, version=None):
    tables = dict(station="sites_versions", device="assets_bindings", defect="defects_records", inspection="tasks")
    present = db.tables() - {"pc_storage"}
    result = []
    for group in (kind,) if kind else KINDS:
        if tables[group] not in present:
            continue
        for rid, rev, value in _rows(db, sid, group, key, version):
            _valid(isinstance(rid, str) and re.fullmatch("[a-zA-Z0-9_-]{1,80}", rid)
                   and type(rev) is int and rev > 0)
            result.append(dict(kind=group, recordId=rid, recordVersion=rev, value=value))
    return sorted(result, key=lambda row: (row["kind"], row["recordId"]))


def expected(db, sid, kind, key, version, *, historical=False):
    rows = candidates(db, sid, kind, key, version if historical else None)
    check(len(rows) == 1, 404, "本站没有相应的推送记录")
    check(rows[0]["recordVersion"] == version, 409, "推送记录版本已变更，请刷新")
    return rows[0]["value"]


def message(item, event):
    """从同一对已校验的回执和时间记录生成写回执及查询内容。"""
    row = dict(item)
    if event:
        row.update(kind=event["kind"], sequence=event["sequence"], occurredAt=event["occurredAt"],
                   receivedAt=item["at"], delaySeconds=event["delaySeconds"], delayed=event["delaySeconds"] > THRESHOLD)
        if event["kind"] != "energy":
            for name in NO_DAY:
                row.pop(name)
            row.update(recordId=event["recordId"], recordVersion=event["recordVersion"],
                       expectedValue=event["expectedValue"],
                       value=event["expectedValue"] if item["status"] == "accepted" else None)
    return row
