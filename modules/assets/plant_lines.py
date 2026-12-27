"""虚构线路本体独立存档。线路来自本站现有归属，档案不生成设备或点位。"""

import json

from domain import check, now, verify_version

from .register import _text
from .specifications import _LINE as _LINE_NAMES


_FIELDS = {
    "bayCode": ("设备间隔编码", 64), "name": ("设备名称", 80),
    "type": ("设备类型", 40), "model": ("设备型号", 80), "manufacturer": ("型号厂家", 80),
}
_KINDS = ("collector", "outgoing")


def initialize(db):
    db.execute("""
        CREATE TABLE IF NOT EXISTS assets_plant_lines(
            station TEXT NOT NULL, kind TEXT NOT NULL, line_name TEXT NOT NULL,
            version INTEGER NOT NULL, data TEXT NOT NULL, role TEXT NOT NULL, at TEXT NOT NULL,
            PRIMARY KEY(station, kind, line_name, version))
    """)


def _parameter_key(name):
    # 两种名称只在去重、合并和排序时共用一项，档案保留登记原文。
    return "线径大小" if name == "线径大小（mm²）" else name


def _line_parameters(rows, previous):
    check(isinstance(rows, list) and 1 <= len(rows) <= len(_LINE_NAMES),
          400, "请提供线路本体参数，无资料时省略参数列表")
    by_name = {}
    for row in rows:
        check(isinstance(row, dict) and row.keys() == {"name", "value"}, 400, "请核对线路参数字段")
        name, value = _parameter_key(row["name"]), row["value"]
        check(name in _LINE_NAMES and name not in by_name, 400, "请使用规定的线路参数名称且不要重复")
        check(isinstance(value, str) and value.strip() and value.isprintable() and len(value) <= 200,
              400, "线路参数值须为不超过 200 字的非空单行文本")
        by_name[name] = row
    for row in previous:
        by_name.setdefault(_parameter_key(row["name"]), row)
    return [by_name[name] for name in _LINE_NAMES if name in by_name]


def _profile(fields, old=None):
    check(isinstance(fields, dict) and fields.keys() - {"lineParameters"} == _FIELDS.keys() | {"runState"},
          400, "请核对线路档案字段")
    check(fields["runState"] in ("未登记", "在运", "停运", "检修"), 400, "请核对线路运行状态")
    values = {key: _text(fields[key], label, limit, required=key == "name")
              for key, (label, limit) in _FIELDS.items()}
    values["runState"] = fields["runState"]
    # 参数随本体档案登记，六项未变时不单独改参。旧表单只提交六项。
    if old:
        check(any(old[key] != value for key, value in values.items()), 400, "线路档案未修改")
        if "lineParameters" in old:
            values["lineParameters"] = old["lineParameters"]
    if "lineParameters" in fields:
        values["lineParameters"] = _line_parameters(fields["lineParameters"], values.get("lineParameters", ()))
    return values


def _line_keys(items):
    # 整站每台设备只取当前归属。同名集电、送出线路分开，方阵共用所属线路档案。
    for dev in items.values():
        target = dev["plantAssignment"]["target"]
        if target and target["kind"] in _KINDS:
            yield target["kind"], target["lineName"]


def _records(db, sid, items, *, without_members=False):
    rows = db.execute("""
        SELECT kind, line_name, version, data, role, at FROM assets_plant_lines AS r
        WHERE station=? AND version=(SELECT MAX(v.version) FROM assets_plant_lines AS v
            WHERE v.station=r.station AND v.kind=r.kind AND v.line_name=r.line_name)
        ORDER BY kind, line_name
    """, (sid,))
    return _directory(sid, items, rows, without_members=without_members)


def _directory(sid, items, rows, *, without_members=False):
    if without_members:
        current = set(_line_keys(items))
        return {(kind, name): _saved(sid, kind, name, version, data, role, at)
                for kind, name, version, data, role, at in rows if (kind, name) not in current}
    records = {(kind, name): dict(stationId=sid, kind=kind, lineName=name, version=0, profile=None)
               for kind, name in _line_keys(items)}
    for kind, name, version, data, _, _ in rows:
        if (kind, name) in records:
            records[kind, name].update(version=version, profile=json.loads(data))
    return records


def _saved(sid, kind, name, version, data, role, at):
    return dict(stationId=sid, kind=kind, lineName=name, version=version,
                profile=json.loads(data), role=role, at=at)


def _history(db, sid, query):
    check(query.keys() == {"view", "kind", "lineName"} and query["view"] == ["history"]
          and len(query["kind"]) == len(query["lineName"]) == 1, 400, "请按线路种类和原线路名查询历史")
    kind, name = query["kind"][0], query["lineName"][0]
    check(kind in _KINDS and name == name.strip() and 1 <= len(name) <= 40, 400, "请核对线路种类和原线路名")
    rows = db.execute("""
        SELECT kind, line_name, version, data, role, at FROM assets_plant_lines
        WHERE station=? AND kind=? AND line_name=? ORDER BY version DESC
    """, (sid, kind, name))
    return [_saved(sid, *row) for row in rows]


def handle(db, method, sid, query, role, body, items):
    if method == "GET" and query:
        if query == {"view": ["withoutMembers"]}:
            return list(_records(db, sid, items, without_members=True).values())
        return _history(db, sid, query)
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
    fields = _profile(body["profile"], current["profile"])
    result = db.execute("""
        INSERT INTO assets_plant_lines(station, kind, line_name, version, data, role, at)
        VALUES(?,?,?,?,?,?,?) ON CONFLICT DO NOTHING
    """, (sid, kind, name, current["version"] + 1, json.dumps(fields, ensure_ascii=False), role, now()))
    check(result.rowcount == 1, 409, "线路档案已变更，请刷新核对")
    return _records(db, sid, items)[kind, name]
