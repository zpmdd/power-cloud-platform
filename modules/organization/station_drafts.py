"""按本站和部门独立留存虚构选站草案，仅供核对。"""
import json
from datetime import datetime, timedelta

from domain import Problem, check, now, verify_version


def initialize(db):
    db.execute("""
        CREATE TABLE IF NOT EXISTS organization_station_drafts(
            station TEXT NOT NULL, department_id TEXT NOT NULL, version INTEGER NOT NULL CHECK(version > 0),
            at TEXT NOT NULL, draft TEXT NOT NULL, PRIMARY KEY(station, department_id, version)
        )
    """)


def _valid_ids(values):
    return (isinstance(values, list)
            and all(isinstance(v, str) and v and v == v.strip() for v in values)
            and len(values) == len(set(values)))


def _selection(data, status):
    covered, selected = data["coveredStationIds"], data["stationIds"]
    check(_valid_ids(covered) and _valid_ids(selected), status, "电站编号无效或重复，请核对")
    covered, selected = set(covered), set(selected)
    check(selected <= covered, status, "所选电站须在草案覆盖范围内")
    return covered, selected


def read(db, sid, department_id, organization_version, candidates):
    check(type(organization_version) is int and organization_version > 0, 409, "组织目录版本无效，请核对")
    check(_valid_ids(candidates) and sid in candidates, 409, "候选电站目录不完整，请刷新后核对")
    result = dict(stationId=sid, departmentId=department_id, fictional=True, applied=False,
                  organizationVersion=organization_version, candidateStationIds=candidates)
    row = db.execute("""
        SELECT version,at,draft FROM organization_station_drafts
        WHERE station=? AND department_id=? ORDER BY version DESC LIMIT 1
    """, (sid, department_id)).fetchone()
    if row is None:
        return dict(result, version=0, savedAt=None, partial=False, draft=None)

    # 旧版未提供覆盖依据时不能把空白当作未选，更不能据此覆盖原件。
    problem = "已存电站草案资料不完整，请核实原件"
    try:
        draft = json.loads(row["draft"])
        offset = datetime.fromisoformat(row["at"]).utcoffset()
    except (TypeError, ValueError):
        raise Problem(409, problem) from None
    check(isinstance(draft, dict) and draft.keys() == {"coveredStationIds", "stationIds"}
          and type(row["version"]) is int and row["version"] > 0 and offset == timedelta(hours=8), 409, problem)
    covered, selected = _selection(draft, 409)
    check(sid in covered, 409, "已存电站草案缺少本站覆盖依据，请核实原件")
    visible = dict(coveredStationIds=[s for s in candidates if s in covered],
                   stationIds=[s for s in candidates if s in selected])
    return dict(result, version=row["version"], savedAt=row["at"],
                partial=len(visible["coveredStationIds"]) != len(covered), draft=visible)


def save(db, current, body):
    check(body.keys() == {"organizationVersion", "version", "coveredStationIds", "stationIds"},
          400, "请提供组织版本、草案版本、完整覆盖范围和所选电站")
    check(type(body["organizationVersion"]) is int and body["organizationVersion"] > 0
          and type(body["version"]) is int and body["version"] >= 0, 400, "组织或草案版本无效")
    check(body["organizationVersion"] == current["organizationVersion"], 409, "组织目录已变更，请刷新后核对")
    verify_version(body, current["version"])
    check(not current["partial"], 409, "仅可核对部分站点，不能覆盖已存草案")
    covered, selected = _selection(body, 400)
    candidates = current["candidateStationIds"]
    check(covered == set(candidates), 409, "候选电站范围已变更，请刷新后核对")
    # 读取和保存均按当前目录排序，候选扩充也需要一次明确保存。
    draft = dict(coveredStationIds=candidates, stationIds=[s for s in candidates if s in selected])
    check(draft != current["draft"], 400, "部门电站草案没有变化")
    version, at = current["version"] + 1, now()
    inserted = db.execute("""
        INSERT INTO organization_station_drafts(station,department_id,version,at,draft)
        VALUES(?,?,?,?,?) ON CONFLICT(station,department_id,version) DO NOTHING
    """, (current["stationId"], current["departmentId"], version, at, json.dumps(draft)))
    check(inserted.rowcount == 1, 409, "电站草案版本已变更，请刷新后核对")
    return dict(current, version=version, savedAt=at, draft=draft)
