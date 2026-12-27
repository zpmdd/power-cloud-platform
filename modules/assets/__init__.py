"""电力云平台 · 虚构设备台账与站内示意图。"""

from collections import Counter, defaultdict

from domain import Problem, station_allowed, station_by_id, STATIONS, check, devices, note, now, verify_version
from modules.sites import station_attributes, station_capacities

from . import (catalog, model_groups, model_reference, model_settings, plant_assignments,
               plant_branch_names, plant_lines, position_history, position_records, register,
               register_manual, specifications)


# 虚构区域按父节点在前排列。所有点都相对同一张站内示意图。
_AREAS = (
    ("A1", None, "发电区"),
    ("A11", "A1", "一号方阵"),
    ("A12", "A1", "二号方阵"),
    ("A2", None, "升压区"),
    ("A3", None, "观测区"),
)
_LAYOUT = {
    "D1": ("A11", 0.16, 0.22),
    "D2": ("A11", 0.36, 0.22),
    "D3": ("A12", 0.16, 0.58),
    "D4": ("A12", 0.36, 0.58),
    "D5": ("A2", 0.66, 0.28),
    "D6": ("A2", 0.86, 0.28),
    "D7": ("A3", None, None),
    "D8": ("A2", None, None),
}
# 厂家和部件均为虚构样例。类型、型号及告警状态始终取自 devices。
_CATALOG = {
    "逆变器": ("示例电气甲（虚构）", (("功率模块", "PM"), ("散热风扇", "FN"))),
    "箱变": ("示例电气乙（虚构）", (("低压柜", "LV"), ("温控器", "TC"))),
    "主变": ("示例电气乙（虚构）", (("套管", "BS"), ("油温表", "OT"))),
    "气象站": ("示例仪表丙（虚构）", (("辐照计", "IR"), ("风速仪", "WS"))),
    "SVG": ("示例电气甲（虚构）", (("功率单元", "PU"), ("控制板", "CB"))),
}


def initialize(db):
    db.execute("""
        CREATE TABLE IF NOT EXISTS assets_positions(
            station TEXT NOT NULL, device TEXT NOT NULL, area TEXT NOT NULL,
            x REAL, y REAL, locked INTEGER NOT NULL DEFAULT 0 CHECK(locked IN (0,1)),
            version INTEGER NOT NULL DEFAULT 1, updated_at TEXT,
            PRIMARY KEY(station, device),
            CHECK((x IS NULL AND y IS NULL AND locked=0) OR
                  (x IS NOT NULL AND y IS NOT NULL AND x BETWEEN 0 AND 1 AND y BETWEEN 0 AND 1)))
    """)
    db.execute("""
        CREATE TABLE IF NOT EXISTS assets_components(
            station TEXT NOT NULL, id TEXT NOT NULL, device TEXT NOT NULL,
            name TEXT NOT NULL, model TEXT NOT NULL, serial TEXT NOT NULL,
            PRIMARY KEY(station, id),
            FOREIGN KEY(station, device) REFERENCES assets_positions(station, device))
    """)
    catalog.initialize(db)
    position_history.initialize(db)
    position_records.initialize(db)
    plant_assignments.initialize(db)
    plant_branch_names.initialize(db)
    plant_lines.initialize(db)
    model_groups.initialize(db)
    register.initialize(db)
    specifications.initialize(db)
    model_settings.initialize(db)
    seed_stations(db, STATIONS)


def seed_stations(db, stations):
    for station in stations:
        sid = station["id"]
        for dev in devices(sid):
            did = dev["id"]
            area, x, y = _LAYOUT.get(did.removeprefix(sid + "-"), (None, None, None))
            db.execute("""
                INSERT INTO assets_positions(station, device, area, x, y)
                VALUES(?,?,?,?,?) ON CONFLICT(station, device) DO NOTHING
            """, (sid, did, f"{sid}-{area}" if area else sid, x, y))
            catalog.seed_binding(db, dev)
            register.seed(db, dev)
            for i, (name, code) in enumerate(_CATALOG.get(dev["type"], ("", ()))[1], 1):
                cid = f"{did}-C{i}"
                db.execute("""
                    INSERT INTO assets_components(station, id, device, name, model, serial)
                    VALUES(?,?,?,?,?,?) ON CONFLICT(station, id) DO NOTHING
                """, (sid, cid, did, name, f"DEMO-{code}", f"DEMO-{cid}"))


def _station_assets(db, station):
    """按本站设备关联台账，区域保留直属设备和含下级的设备数。"""
    sid = station["id"]
    areas = {sid: dict(id=sid, name=station["name"], parentId=None,
                       children=[], deviceIds=[], deviceCount=0)}
    for code, parent, name in _AREAS:
        aid = f"{sid}-{code}"
        pid = f"{sid}-{parent}" if parent else sid
        areas[aid] = dict(id=aid, name=name, parentId=pid,
                          children=[], deviceIds=[], deviceCount=0)
        areas[pid]["children"].append(areas[aid])

    parts = defaultdict(list)
    for row in db.execute("""
            SELECT station AS stationId, id, device AS deviceId, name, model,
                   serial AS serialNumber
            FROM assets_components WHERE station=? ORDER BY id""", (sid,)):
        part = dict(row)
        model_reference.part_info(part)
        parts[row["deviceId"]].append(part)
    # 从设备出发，按主键取其最新绑定，避免逐条扫描历史版本。
    positions = {r["device"]: r for r in db.execute("""
        SELECT p.*, b.model_class, b.version AS binding_version
        FROM assets_positions AS p JOIN assets_bindings AS b
          ON b.pc_order=(SELECT pc_order FROM assets_bindings
                      WHERE station=p.station AND device=p.device
                      ORDER BY version DESC LIMIT 1)
        WHERE p.station=?
    """, (sid,))}
    records = position_records.latest(db, sid)
    assignments = plant_assignments.latest(db, sid)
    items = {}
    for dev in devices(sid):
        did = dev["id"]
        pos = positions[did]
        aid = pos["area"]
        areas[aid]["deviceIds"].append(did)
        path = []
        node = aid
        while node:
            areas[node]["deviceCount"] += 1
            path.append(node)
            node = areas[node]["parentId"]
        marked = pos["x"] is not None
        items[did] = dict(
            dev, **model_reference.device_info(dev), areaId=aid, areaName=areas[aid]["name"], areaPath=path[::-1],
            bayCode=f"{sid}-BAY-{did.removeprefix(sid + '-')}",
            binding=dict(modelClassId=pos["model_class"], version=pos["binding_version"]),
            plantAssignment=assignments.get(did, dict(version=0, target=None)),
            manufacturer=_CATALOG.get(dev["type"], ("", ()))[0],
            componentCount=len(parts[did]), components=parts[did],
            marked=marked, locked=bool(pos["locked"]), version=pos["version"],
            positionRecord=records.get(did, dict(version=0, longitude=None, latitude=None, operation=None)),
            position=dict(x=pos["x"], y=pos["y"]) if marked else None,
            updatedAt=pos["updated_at"])
    return areas, items


_FILTERS = {"areaId", "modelClassId", "type", "model", "manufacturer",
            "status", "marked", "locked", "q"}


def _matches(item, keyword, fields):
    return any(keyword in item[field].casefold() for field in fields)


def _filter(db, sid, items, areas, query, components=False):
    allowed = {"areaId", "deviceId", "q"} if components else _FILTERS
    check(query.keys() <= allowed, 400, "筛选字段无效")
    filters = {}
    for key, values in query.items():
        check(len(values) == 1 and 0 < len(values[0].strip()) <= 100, 400, "筛选值无效")
        filters[key] = values[0].strip()
    aid = filters.pop("areaId", None)
    check(not aid or aid in areas, 404, "区域不存在")
    class_id = filters.pop("modelClassId", None)
    if class_id:
        classes = catalog.model_classes(db, sid)
        check(class_id in classes, 404, "模型分类不存在")
        selected = {class_id} | {key for key, item in classes.items()
                                 if item["parentId"] == class_id}
    did = filters.pop("deviceId", None)
    check(not did or did in items, 404, "设备不存在")
    keyword = filters.pop("q", "").casefold()
    check(filters.get("status", "normal") in ("normal", "warning"), 400, "设备状态无效")
    for field in ("marked", "locked"):
        if field in filters:
            check(filters[field] in ("true", "false"), 400, "标注筛选值无效")
            filters[field] = filters[field] == "true"

    result = []
    for dev in items.values():
        if (aid and aid not in dev["areaPath"]) or (did and did != dev["id"]):
            continue
        if class_id and dev["binding"]["modelClassId"] not in selected:
            continue
        if components:
            result.extend(part for part in dev["components"] if _matches(
                part, keyword, ("name", "model", "serialNumber", "id", "deviceId")))
        elif all(dev[key] == value for key, value in filters.items()) and _matches(
                dev, keyword, ("id", "name", "type", "model", "manufacturer", "areaName", "bayCode")):
            result.append({k: v for k, v in dev.items() if k != "components"})
    return result


def _stats(db, station, rows):
    def counts(key):
        return dict(Counter(row[key] for row in rows))

    marked = sum(row["marked"] for row in rows)
    return dict(stationId=station["id"], capacityMW=station["capacityMW"], total=len(rows),
                stationName=station["name"], **station_attributes(station["id"], db),
                **station_capacities(station["id"]),
                componentCount=sum(row["componentCount"] for row in rows),
                marked=marked, unmarked=len(rows) - marked, locked=sum(row["locked"] for row in rows),
                byStatus={"normal": 0, "warning": 0, **counts("status")},
                byModelClass=dict(Counter(row["binding"]["modelClassId"] for row in rows)),
                byType=counts("type"), byModel=counts("model"), byArea=counts("areaId"))


def _models(rows):
    models = {}
    for row in rows:
        model = row["model"]
        entry = models.setdefault(model, dict(model=model, type=row["type"],
                                            manufacturer=row["manufacturer"],
                                            deviceCount=0, deviceIds=[]))
        entry["deviceIds"].append(row["id"])
        entry["deviceCount"] += 1
    for entry in models.values():
        entry.update(model_reference.model_info(entry["model"], entry["type"]))
    return models


def _types(rows):
    groups = defaultdict(list)
    for model in _models(rows).values():
        groups[model["type"]].append(model)
    return [dict(type=kind, models=[m["model"] for m in models],
                 deviceCount=sum(m["deviceCount"] for m in models))
            for kind, models in groups.items()]


def _update_position(db, station, dev, body, role):
    check(body.keys() <= {"x", "y", "locked", "version", "reason"}, 400, "仅接受相对位置、锁定状态及清除原因")
    verify_version(body, dev["version"])
    locked = body.get("locked", dev["locked"])
    check(type(locked) is bool, 400, "锁定状态无效")
    if "x" in body or "y" in body:
        check("x" in body and "y" in body, 400, "请同时提供 x 和 y")
        check(not dev["locked"], 409, "请先解锁位置")
        x, y = body["x"], body["y"]
        if x is not None or y is not None:
            check(all(type(v) in (int, float) and 0 <= v <= 1 for v in (x, y)),
                  400, "相对位置须在 0 到 1 之间")
    else:
        check("locked" in body, 400, "请提供位置或锁定状态")
        pos = dev["position"]
        x, y = (pos["x"], pos["y"]) if pos else (None, None)
    check(x is not None or not locked, 400, "未标注的位置不能锁定")
    clearing = "x" in body and x is None
    check(not clearing or dev["marked"], 409, "当前设备尚未标注，请刷新核对")
    check(clearing or "reason" not in body, 400, "仅清除标注时可填写原因")
    reason = note(body, "reason", required=False)
    check(len(reason) <= 200, 400, "清除原因最多 200 字")
    if not db.in_transaction:
        db.begin_write()
    db.execute("SAVEPOINT assets_position_save")
    try:
        result = db.execute("""
            UPDATE assets_positions SET x=?, y=?, locked=?, version=version+1, updated_at=?
            WHERE station=? AND device=? AND version=? AND area=? AND locked=?
        """, (x, y, locked, now(), dev["stationId"], dev["id"], dev["version"], dev["areaId"], dev["locked"]))
        check(result.rowcount == 1, 409, "记录已变更，请刷新")
        saved = _station_assets(db, station)[1][dev["id"]]
        expected = dict(x=x, y=y) if x is not None else None
        check(saved["position"] == expected and saved["locked"] == locked, 409, "标注保存结果不符，请刷新")
        position_history.append(db, dev, saved, role, reason or None)
        return _detail(db, saved)
    except Exception:
        db.execute("ROLLBACK TO assets_position_save")
        raise
    finally:
        db.execute("RELEASE assets_position_save")


def _detail(db, dev):
    return dict(dev, **catalog.details(dev["model"], [dev["id"]]), **specifications.details(db, dev))


def handle(db, method, sid, tail, query, role, body):
    check(station_allowed(db, role, sid), 403, "无该站权限")
    station = station_by_id(db, sid)
    if tail[:1] == ["model-settings"] or (len(tail) == 3 and tail[0] == "register" and tail[2] == "model"):
        _, items = _station_assets(db, station)
        return model_settings.handle(db, method, sid, tail, query, role, body, items)
    if tail[:1] == ["register"]:
        return register.handle(db, method, sid, tail[1:], query, role, body)
    if tail[:1] == ["model-classes"]:
        return model_groups.handle(db, method, sid, tail[1:], query, role, body, catalog.model_classes(db, sid))
    if tail == ["plant-branch-names"]:
        if method == "PUT" and not db.in_transaction:
            db.begin_write()
        _, items = _station_assets(db, station)
        return plant_branch_names.handle(db, method, sid, query, role, body, items)
    areas, items = _station_assets(db, station)
    if tail == ["plant-lines"]:
        return plant_lines.handle(db, method, sid, query, role, body, items)
    if len(tail) == 3 and tail[1] == "specifications":
        check(not query, 400, "此路径不支持筛选")
        check(tail[0] in items, 404, "设备不存在")
        return specifications.handle(db, method, items[tail[0]], tail[2], role, body)
    if method == "GET":
        if not tail or tail in (["stats"], ["types"], ["models"], ["components"]):
            rows = _filter(db, sid, items, areas, query, components=tail == ["components"])
            if tail == ["stats"]:
                stats = _stats(db, station, rows)
                if not query or (query.keys() == {"areaId"} and query["areaId"][0].strip() == sid):
                    stats["manualModules"] = register_manual.module_summary(register_manual.active_rows(db, sid))
                return stats
            if tail == ["types"]:
                return _types(rows)
            if tail == ["models"]:
                return list(_models(rows).values())
            return rows
        check(not query, 400, "此路径不支持筛选")
        if tail == ["areas"]:
            return areas[sid]
        if len(tail) == 1:
            check(tail[0] in items, 404, "设备不存在")
            return _detail(db, items[tail[0]])
        if len(tail) == 3 and tail[1] == "plant-assignment":
            check(tail[0] in items, 404, "设备不存在")
            if tail[2] == "history":
                return plant_assignments.history(db, sid, tail[0])
            if tail[2] == "impact":
                return plant_assignments.impact(items[tail[0]], items)
        if len(tail) == 3 and tail[1:] == ["position", "history"]:
            check(tail[0] in items, 404, "设备不存在")
            return position_history.history(db, sid, tail[0])
        if len(tail) == 3 and tail[1:] == ["binding", "history"]:
            check(tail[0] in items, 404, "设备不存在")
            return catalog.binding_history(db, sid, tail[0])
        if tail[:1] == ["models"] and (len(tail) == 2 or tail[2:] == ["attachments", "sheet"]):
            models = _models(items.values())
            check(tail[1] in models, 404, "型号不存在")
            model = models[tail[1]]
            detail = catalog.details(model["model"], model["deviceIds"])
            if len(tail) == 4:
                check(model["attachments"], 404, "型号没有该附件")
                return model_reference.data_sheet(sid, model, detail["parameters"])
            return dict(model, **detail)
        if len(tail) == 2 and tail[0] == "components":
            for dev in items.values():
                for part in dev["components"]:
                    if part["id"] == tail[1]:
                        return part
            raise Problem(404, "部件不存在")
    if method == "PUT" and len(tail) == 2 and tail[1] == "plant-assignment":
        check(not query, 400, "修改不支持查询参数")
        check(tail[0] in items, 404, "设备不存在")
        change = plant_assignments.save(db, items[tail[0]], body, role, items)
        saved = _station_assets(db, station)[1][tail[0]]
        current = saved["plantAssignment"]
        check(current["version"] == change["version"] and current["target"] == change["target"]
              and current.get("released") == change.get("released") and saved["areaId"] == change["areaId"],
              409, "设备归属保存结果不符，请刷新核对")
        return dict(_detail(db, saved), plantAssignmentChange=change)
    if method == "PUT" and len(tail) == 2 and tail[1] in ("position", "binding", "position-record"):
        check(role == "operator", 403, "无模型分类绑定权限" if tail[1] == "binding" else "无标注权限")
        check(not query, 400, "修改不支持查询参数")
        check(tail[0] in items, 404, "设备不存在")
        if tail[1] == "position":
            return _update_position(db, station, items[tail[0]], body, role)
        if tail[1] == "position-record":
            position_records.save(db, items[tail[0]], body, role)
        else:
            catalog.change_binding(db, items[tail[0]], body, role)
        return _detail(db, _station_assets(db, station)[1][tail[0]])
    raise Problem(404, "资源不存在")
