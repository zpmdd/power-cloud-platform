"""只取演练所需的编号、当版字段和版本，不复制原业务正文。"""

import json
import re
from datetime import datetime

from domain import Problem, check, devices, task_history_view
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


def _task(raw, sid, key):
    try:
        task = json.loads(raw)
    except (TypeError, ValueError, RecursionError):
        raise Problem(409, "本站巡检工单无法核对") from None
    _valid(isinstance(task, dict) and task.get("stationId") == sid and task.get("id") == key)
    return task


def _inspection(raw, sid, key, version):
    task = _task(raw, sid, key)
    view = task_history_view(task, version)
    _valid(view is not None)
    if view.get("withdrawn"):
        return None  # 撤派版不作新的关联对象，原引用仍按撤派前的当版取值。
    return view["version"], view["status"]


def _historical_refs(tasks, energy, versions):
    # 电量仅存原号。巡检只列实际被引用的旧版，值取自原单，不能用消息正文补齐。
    ids, rows = [], []
    for task in tasks:
        if not task.get("withdrawn"):
            continue
        key = task["id"]
        if key in energy:
            ids.append(key)
        for version in sorted(versions.get(key, ())):
            view = task_history_view(task, version)
            _valid(view is not None and not view.get("withdrawn"))
            rows.append(dict(recordId=key, recordVersion=view["version"], value=view["status"]))
    if ids or rows:
        return dict(energy=ids, inspection=rows)


def can_retain_inspection(db, sid, task):
    """撤派前只核本单引用。旧无时间电量仍依赖旧清单，不能让关联号从中消失。"""
    key = task["id"]
    energy = db.execute("""
            SELECT e.kind,e.recordId,e.recordVersion,e.expectedValue
            FROM exchange_messages m LEFT JOIN exchange_events e
              ON e.stationId=m.stationId AND e.messageId=m.id
            WHERE m.stationId=? AND m.taskId=?""", (sid, key))
    inspections = db.execute("""
            SELECT m.id,e.recordVersion,e.expectedValue
            FROM exchange_events e LEFT JOIN exchange_messages m
              ON m.stationId=e.stationId AND m.id=e.messageId
            WHERE e.stationId=? AND e.kind='inspection' AND e.recordId=?""", (sid, key))
    return _compatible_task_refs(task, energy, inspections)


def _compatible_task_refs(task, energy, inspections):
    if any(tuple(row) != ("energy", None, None, None) for row in energy):
        return False
    for message, version, value in inspections:
        if not message or type(version) is not int or value != "assigned":
            return False
        view = task_history_view(task, version)
        if not view or view.get("withdrawn") or view["status"] != value:
            return False
    return True


def withdrawn_task_refs(db, sid, role, messages, candidates):
    """只给本站总览核旧引用，原号不回填到新关联选项。"""
    energy, versions = set(), {}
    for item in messages:
        if item["kind"] == "energy" and item["taskId"] is not None:
            energy.add(item["taskId"])
        elif item["kind"] == "inspection":
            versions.setdefault(item["recordId"], set()).add(item["recordVersion"])
    active = {row["recordId"] for row in candidates if row["kind"] == "inspection"}
    keys = sorted((energy | versions.keys()) - active)
    if not keys:
        return None

    from inspection import withdrawal_reader

    read = withdrawal_reader(db, sid, role, keys[0] if len(keys) == 1 else None)

    def retained():
        for key in keys:
            row = db.execute("SELECT data FROM tasks WHERE station=? AND id=?", (sid, key)).fetchone()
            _valid(row)
            yield read(key, _task(row[0], sid, key))["task"]

    return _historical_refs(retained(), energy, versions)


def _rows(db, sid, kind, key, version):
    # 新推送取最新行，重放和恢复直接取当时的版本。
    if kind == "inspection":
        for tid, raw in db.execute("SELECT id,data FROM tasks WHERE station=? AND (? IS NULL OR id=?)",
                                   (sid, key, key)):
            reference = _inspection(raw, sid, tid, version)
            if reference is not None:
                yield tid, *reference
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
