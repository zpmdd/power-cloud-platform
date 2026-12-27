"""厂站派生分支的显示名。分支始终由本站设备的原归属生成。"""

import json

from domain import check, now, verify_version
from modules import report_encoding

from .model_groups import _text


def initialize(db):
    db.execute("""
        CREATE TABLE IF NOT EXISTS assets_plant_branch_names(
            station TEXT NOT NULL, branch_id TEXT NOT NULL, version INTEGER NOT NULL CHECK(version>0),
            snapshot TEXT NOT NULL, PRIMARY KEY(station, branch_id, version))
    """)


def _id(sid, path):
    # 保留各段边界。分支无成员后再出现，仍按相同的站、种类和原路径取回历版。
    return "branch-" + report_encoding.snapshot([sid, path])


def _paths(sid, items):
    # 整站归属已由 plant_assignments.latest 核对。只有完整的集电方阵才能派生上级线路。
    for item in items.values():
        assignment = item.get("plantAssignment")
        if item["stationId"] != sid or not assignment or not assignment.get("target") or not assignment.get("version"):
            continue
        target = assignment["target"]
        # 树端按字符串的 UTF-16 长度核对归属，整站资料未通过时只显示原分区。
        check(all(isinstance(value, str) and len(value.encode("utf-16-le")) <= 80 for value in target.values()),
              409, "厂站归属与目录名称长度不符，请核对")
        kind = target["kind"]
        if kind == "primary" and target.get("voltageKv"):
            yield target, f'{target["voltageKv"]} kV 设备'
        elif kind == "collector" and target.get("lineName") and target.get("arrayName"):
            yield dict(kind=kind, lineName=target["lineName"]), target["lineName"]
            yield target, target["arrayName"]
        elif kind == "outgoing" and target.get("lineName"):
            yield target, target["lineName"]


def _directory(sid, items, saved):
    rows = {}
    for path, original in _paths(sid, items):
        key = _id(sid, path)
        rows[key] = dict(stationId=sid, id=key, path=path, originalName=original, displayName=original,
                         previousDisplayName=None, version=0, reason=None, role=None, at=None)
    for row in saved:
        key = row["id"]
        if key in rows:
            check(rows[key]["path"] == row["path"], 409, "分支原路径不一致，请核对")
            rows[key] = row
    return rows


def _records(db, sid, path=None):
    if path is None:
        rows = db.execute("""
            SELECT branch_id, version, snapshot FROM assets_plant_branch_names AS r
            WHERE station=? AND version=(SELECT MAX(v.version) FROM assets_plant_branch_names AS v
                WHERE v.station=r.station AND v.branch_id=r.branch_id)
        """, (sid,))
    else:
        rows = db.execute("""
            SELECT branch_id, version, snapshot FROM assets_plant_branch_names
            WHERE station=? AND branch_id=? ORDER BY version DESC
        """, (sid, _id(sid, path)))
    for key, version, raw in rows:
        row = json.loads(raw)
        check(isinstance(row, dict) and row.get("stationId") == sid and isinstance(row.get("path"), dict)
              and row.get("id") == key == _id(sid, row["path"]) and row.get("version") == version
              and (path is None or path == row["path"]),
              409, "分支显示名记录与原路径或版本不一致，请核对")
        yield row


def _history(db, sid, query):
    check(query.get("view") == ["history"] and all(len(values) == 1 for values in query.values()),
          400, "请按原路径查询分支显示名历史")
    path = {key: values[0] for key, values in query.items() if key != "view"}
    shapes = {"primary": ({"kind", "voltageKv"},), "outgoing": ({"kind", "lineName"},),
              "collector": ({"kind", "lineName"}, {"kind", "lineName", "arrayName"})}
    check(path.keys() in shapes.get(path.get("kind"), ()) and all(0 < len(v) <= 40 for v in path.values()),
          400, "请核对分支种类和完整原路径")
    return list(_records(db, sid, path))


def handle(db, method, sid, query, role, body, items):
    if method == "GET" and query:
        return _history(db, sid, query)
    check(not query, 400, "修改分支显示名不接受查询参数")
    check(method in ("GET", "PUT"), 404, "分支显示名请求无效")
    rows = _directory(sid, items, _records(db, sid))
    if method == "GET":
        return list(rows.values())
    check(role == "operator", 403, "仅本站运行员可修改厂站分支显示名")
    fields = {"id", "path", "version", "displayName", "reason", "confirmed"}
    check(isinstance(body, dict) and body.keys() == fields and body["confirmed"] is True
          and isinstance(body["id"], str), 400, "请核对分支原路径、版本并确认")
    current = rows.get(body["id"])
    check(current and current["path"] == body["path"], 409, "本站厂站分支已变化，请刷新目录")
    verify_version(body, current["version"])
    name = _text(body["displayName"], "分支显示名", 40)
    reason = _text(body["reason"], "变更原因", 200)
    check(name != current["displayName"], 400, "分支显示名未修改")
    updated = dict(current, version=current["version"] + 1, previousDisplayName=current["displayName"],
                   displayName=name, reason=reason, role=role, at=now())
    result = db.execute("""
        INSERT INTO assets_plant_branch_names(station, branch_id, version, snapshot)
        VALUES(?,?,?,?) ON CONFLICT DO NOTHING
    """, (sid, updated["id"], updated["version"], json.dumps(updated, ensure_ascii=False)))
    check(result.rowcount == 1, 409, "分支显示名已变更，请刷新核对")
    return updated
