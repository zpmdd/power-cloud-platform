"""普通原单在首次处理前的文字订正。原报缺和每次订正均按原版本保留。"""
import json
from collections import defaultdict

from domain import check, note

from .timestamps import local_time


def initialize(db):
    db.execute("""
        CREATE TABLE IF NOT EXISTS defects_report_corrections (
            stationId TEXT NOT NULL, defectId TEXT NOT NULL, version INTEGER NOT NULL,
            snapshot TEXT NOT NULL,
            PRIMARY KEY (stationId, defectId, version),
            FOREIGN KEY (stationId, defectId, version)
                REFERENCES defects_history(stationId, defectId, version))""")


def fields(item):
    return dict(description=item["description"], location=item["location"] or "")


def prepare(item, body):
    before = fields(item)
    after = dict(description=note(body, "description"), location=note(body, "location", required=False))
    reason = note(body, "reason")
    check(before != after, 400, "请修改缺陷描述或位置")
    return dict(before=before, after=after), reason


def attach(event):
    raw = event.pop("snapshot")
    if event["action"] != "correct":
        return
    try:
        change = json.loads(raw)
    except (TypeError, ValueError):
        return
    # 缺少前后值的历史仍可查阅，不能据它继续订正。
    if isinstance(change, dict) and all(
            isinstance(change.get(key), dict) and isinstance(change[key].get("description"), str)
            and isinstance(change[key].get("location"), str) for key in ("before", "after")):
        event["correction"] = change


def eligible(item, history):
    if (item["status"] != "reported" or item.get("imageryId") or item.get("startedAt")
            or not item["deviceId"] or not item["categoryId"] or not history
            or len(history) != item["version"] or history[0]["at"] != item["reportedAt"]):
        return False
    current = fields(item)
    for version in range(item["version"], 0, -1):
        step = history[version - 1]
        if (step["version"] != version or step["role"] != "operator" or step["status"] != "reported"
                or not step["note"] or local_time(step["at"]) is None):
            return False
        if version == 1:
            return step["action"] == "report" and step["note"] == current["description"]
        change = step.get("correction")
        if step["action"] != "correct" or not change or change["after"] != current:
            return False
        current = change["before"]
    return False


def candidates(db, sid, items):
    """在清单的同次读取中批量核对，避免逐单获取详情或图片。"""
    pending = [row for row in items if row["status"] == "reported"]
    for start in range(0, len(pending), 128):
        batch = pending[start:start + 128]
        marks = ",".join("?" for _ in batch)
        history = defaultdict(list)
        for row in db.execute(f"""
            SELECT h.defectId,h.version,h.action,h.status,h.role,h.at,h.note,c.snapshot
            FROM defects_history h LEFT JOIN defects_report_corrections c
              ON c.stationId=h.stationId AND c.defectId=h.defectId AND c.version=h.version
            WHERE h.stationId=? AND h.defectId IN ({marks})
            ORDER BY h.defectId,h.version""", (sid, *(item["id"] for item in batch))):
            event = dict(row)
            attach(event)
            history[event["defectId"]].append(event)
        for item in batch:
            if eligible(item, history[item["id"]]):
                yield item["id"]


def save(db, sid, did, version, change):
    db.execute("""
        INSERT INTO defects_report_corrections (stationId,defectId,version,snapshot)
        VALUES (?,?,?,?)""", (sid, did, version, json.dumps(change, ensure_ascii=False)))
