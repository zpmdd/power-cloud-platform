"""本机虚构历史资料的逐版摘录，不参与审核或归档判定。"""
from domain import check, note

from .timestamps import local_time


def initialize(db):
    db.execute("""
        CREATE TABLE IF NOT EXISTS defects_historical_results (
            stationId TEXT NOT NULL, defectId TEXT NOT NULL, version INTEGER NOT NULL,
            qualified INTEGER CHECK(qualified IN (0,1)),
            completedLate INTEGER CHECK(completedLate IN (0,1)), note TEXT NOT NULL,
            PRIMARY KEY (stationId, defectId, version),
            FOREIGN KEY (stationId, defectId, version)
                REFERENCES defects_history(stationId, defectId, version))""")
    # 单独摘录标记时不写合格、逾期结果，避免覆盖已有统计依据。
    db.execute("""
        CREATE TABLE IF NOT EXISTS defects_department_marks (
            stationId TEXT NOT NULL, defectId TEXT NOT NULL, version INTEGER NOT NULL,
            marked INTEGER CHECK(marked IN (0,1)), note TEXT NOT NULL,
            PRIMARY KEY (stationId, defectId, version),
            FOREIGN KEY (stationId, defectId, version)
                REFERENCES defects_history(stationId, defectId, version))""")


def prepare(body):
    if "historicalResult" not in body:
        return None
    data = body["historicalResult"]
    check(isinstance(data, dict) and data.keys() == {"qualified", "completedLate", "sourceNote"},
          400, "请核对本机虚构原始资料字段")
    values = data["qualified"], data["completedLate"]
    check(all(value is None or type(value) is bool for value in values),
          400, "请按资料明确填写结果或选择未登记")
    return tuple(None if value is None else int(value) for value in values) + (note(data, "sourceNote"),)


def prepare_mark(body):
    if "departmentMark" not in body:
        return None
    data = body["departmentMark"]
    check(isinstance(data, dict) and data.keys() == {"value", "sourceNote"},
          400, "请核对部门标记及来源说明")
    value = data["value"]
    check(value is None or type(value) is bool, 400, "部门标记请选择是、否或未登记")
    return (None if value is None else int(value), note(data, "sourceNote"))


def save(db, sid, did, version, values, mark=None):
    if values is not None:
        db.execute("""
            INSERT INTO defects_historical_results
                (stationId,defectId,version,qualified,completedLate,note) VALUES (?,?,?,?,?,?)""",
            (sid, did, version, *values))
    if mark is not None:
        db.execute("""
            INSERT INTO defects_department_marks
                (stationId,defectId,version,marked,note) VALUES (?,?,?,?,?)""",
            (sid, did, version, *mark))


def _result(row):
    return {key: None if row[key] is None else bool(row[key]) for key in ("qualified", "completedLate")}


def attach_step(event):
    source = event.pop("sourceNote")
    mark_source = event.pop("markSource", None)
    marked = event.pop("marked", None)
    if mark_source and event["action"] == "progress":
        event["departmentMark"] = dict(value=None if marked is None else bool(marked), sourceNote=mark_source)
    if source and event["action"] == "progress":
        event["historicalResult"] = dict(_result(event), sourceNote=source)
    del event["qualified"], event["completedLate"]


def apply_event(item, event):
    # 退回前的摘录只供回看。同轮以最近一次完整摘录为准，普通进展不覆盖。
    if event["action"] == "return":
        item.pop("historicalResult", None)
    elif 1 < event["version"] <= item["version"] - 2:
        item["historicalResult"] = dict(_result(event), version=event["version"], recordedAt=event["at"])


def month_qualification(month, items):
    """只汇总当月报缺、同月归档的有效记录。已登记零条合格和没有登记分开传递。"""
    completed = recorded = qualified = 0
    for item in items:
        if item["status"] != "archived" or item["elapsedSeconds"] is None:
            continue
        end = local_time(item["archivedAt"])
        if not end or end.date().isoformat()[:7] != month:
            continue
        completed += 1
        result = item.get("historicalResult")
        if not result or type(result["qualified"]) is not bool:
            continue
        at = local_time(result["recordedAt"])
        if at and local_time(item["reportedAt"]) <= at <= end:
            recorded += 1
            qualified += int(result["qualified"])
    return dict(month=month, completed=completed, recorded=recorded,
                qualified=qualified if recorded else None)


def attach_report(db, sid, items):
    archived = {item["id"]: item for item in items if item["status"] == "archived" and item["archivedAt"]}
    ids = list(archived)
    for start in range(0, len(ids), 128):
        batch = ids[start:start + 128]
        marks = ",".join("?" for _ in batch)
        rows = db.execute(f"""
            SELECT h.defectId,h.action,h.version,h.at,r.qualified,r.completedLate
            FROM defects_history h LEFT JOIN defects_historical_results r
              ON r.stationId=h.stationId AND r.defectId=h.defectId AND r.version=h.version
            WHERE h.stationId=? AND h.defectId IN ({marks})
              AND (h.action='return' OR (h.action='progress' AND r.version IS NOT NULL))
            ORDER BY h.defectId,h.version""", (sid, *batch))
        for row in rows:
            apply_event(archived[row["defectId"]], row)
