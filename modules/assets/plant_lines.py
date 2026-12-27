"""虚构线路本体独立存档。线路来自本站现有归属，档案不生成设备或点位。"""

import json

from domain import check, now, verify_version

from .register import _text


_FIELDS = {
    "bayCode": ("设备间隔编码", 64), "name": ("设备名称", 80),
    "type": ("设备类型", 40), "model": ("设备型号", 80), "manufacturer": ("型号厂家", 80),
}


def initialize(db):
    db.execute("""
        CREATE TABLE IF NOT EXISTS assets_plant_lines(
            station TEXT NOT NULL, kind TEXT NOT NULL, line_name TEXT NOT NULL,
            version INTEGER NOT NULL, data TEXT NOT NULL, role TEXT NOT NULL, at TEXT NOT NULL,
            PRIMARY KEY(station, kind, line_name, version))
    """)


def _profile(fields):
    check(isinstance(fields, dict) and fields.keys() == _FIELDS.keys() | {"runState"},
          400, "请核对线路档案字段")
    check(fields["runState"] in ("未登记", "在运", "停运", "检修"), 400, "请核对线路运行状态")
    values = {key: _text(fields[key], label, limit, required=key == "name")
              for key, (label, limit) in _FIELDS.items()}
    return dict(values, runState=fields["runState"])


def _records(db, sid, items):
    # 只按当前有效的归属建目录。同名集电、送出线路分开，方阵共用所属线路档案。
    records = {}
    for dev in items.values():
        target = dev["plantAssignment"]["target"]
        if target and target["kind"] in ("collector", "outgoing"):
            kind, name = target["kind"], target["lineName"]
            records[kind, name] = dict(stationId=sid, kind=kind, lineName=name, version=0, profile=None)
    rows = db.execute("""
        SELECT kind, line_name, version, data FROM assets_plant_lines AS r
        WHERE station=? AND version=(SELECT MAX(v.version) FROM assets_plant_lines AS v
            WHERE v.station=r.station AND v.kind=r.kind AND v.line_name=r.line_name)
    """, (sid,))
    for kind, name, version, data in rows:
        if (kind, name) in records:
            records[kind, name].update(version=version, profile=json.loads(data))
    return records


def handle(db, method, sid, query, role, body, items):
    check(not query, 400, "线路档案不接受筛选条件")
    check(method in ("GET", "PUT"), 404, "线路档案请求无效")
    records = _records(db, sid, items)
    if method == "GET":
        return list(records.values())
    check(role == "operator", 403, "仅本站运行员可登记线路档案")
    check(body.keys() == {"kind", "lineName", "version", "profile", "confirmed"} and body["confirmed"] is True,
          400, "请核对并确认本机虚构线路档案")
    kind, name = body["kind"], body["lineName"]
    check(isinstance(kind, str) and isinstance(name, str) and (kind, name) in records,
          409, "本站线路归属已变化，请刷新目录")
    current = records[kind, name]
    verify_version(body, current["version"])
    fields = _profile(body["profile"])
    check(fields != current["profile"], 400, "线路档案未修改")
    result = db.execute("""
        INSERT INTO assets_plant_lines(station, kind, line_name, version, data, role, at)
        VALUES(?,?,?,?,?,?,?) ON CONFLICT DO NOTHING
    """, (sid, kind, name, current["version"] + 1, json.dumps(fields, ensure_ascii=False), role, now()))
    check(result.rowcount == 1, 409, "线路档案已变更，请刷新核对")
    return _records(db, sid, items)[kind, name]
