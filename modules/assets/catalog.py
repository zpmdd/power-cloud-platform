"""电力云平台 · 虚构型号参数、维护档案和站内模型分类。"""

from domain import check, now, verify_version

from . import model_groups


# 参数按型号取值，调整模型树中的归属不会改写设备型号或参数。
_PARAMETERS = {
    "DEMO-01": (("额定功率", 100, "kW"), ("交流电压", 400, "V")),
    "DEMO-02": (("额定功率", 125, "kW"), ("交流电压", 400, "V")),
    "DEMO-03": (("额定功率", 250, "kW"), ("交流电压", 800, "V")),
    "DEMO-04": (("额定功率", 300, "kW"), ("交流电压", 800, "V")),
    "DEMO-05": (("额定容量", 2500, "kVA"), ("高压侧电压", 35, "kV")),
    "DEMO-06": (("额定容量", 50, "MVA"), ("高压侧电压", 110, "kV")),
    "DEMO-07": (("采样周期", 30, "s"), ("测温分辨率", 0.1, "℃")),
    "DEMO-08": (("额定无功容量", 10, "Mvar"), ("额定电压", 35, "kV")),
}

# 只读维护记录与模型分类变更分别呈现。没有记录的设备返回空数组。
_MAINTENANCE = (
    ("S1-D1", "2026-11-18T09:00:00+08:00", "设备标识复查", "已核对间隔编码"),
    ("S1-D1", "2026-10-08T14:30:00+08:00", "散热风扇维护", "维护记录已归档"),
    ("S1-D3", "2026-11-12T10:00:00+08:00", "功率模块复查", "已核对部件序列号"),
    ("S1-D7", "2026-11-09T15:00:00+08:00", "仪表维护", "已补充仪表校验记录"),
    ("S2-D1", "2026-11-11T13:00:00+08:00", "设备标识维护", "已更新设备标牌"),
    ("S2-D5", "2026-11-20T08:30:00+08:00", "温控器复查", "已核对温控器型号"),
)

_CLASSES = {
    "逆变器": ("INV", "组串式逆变器", "集中式逆变器"),
    "箱变": ("BOX", "预装式箱变", "组合式箱变"),
    "主变": ("TR", "双绕组主变", "三绕组主变"),
    "气象站": ("MET", "综合气象站", "辐照观测站"),
    "SVG": ("SVG", "集中补偿 SVG", "分区补偿 SVG"),
}


def details(model, device_ids):
    parameters = [dict(name=name, value=value, unit=unit)
                  for name, value, unit in _PARAMETERS.get(model, ())]
    records = [dict(id=f"{did}-M-{at[:10]}", deviceId=did, at=at, title=title, result=result)
               for did, at, title, result in _MAINTENANCE if did in device_ids]
    records.sort(key=lambda row: row["at"], reverse=True)
    return dict(parameters=parameters, maintenanceRecords=records)


def model_classes(db, sid):
    classes = {}
    for kind, (code, first, second) in _CLASSES.items():
        root = f"{sid}-MC-{code}"
        classes[root] = dict(id=root, name=kind + "通用", type=kind, parentId=None)
        for suffix, name in (("A", first), ("B", second)):
            key = f"{root}-{suffix}"
            classes[key] = dict(id=key, name=name, type=kind, parentId=root)
    return model_groups.include_custom(db, sid, classes)


def initialize(db):
    # 版本 1 表示初始归属。之后只追加新版本，同一份记录提供当前绑定与变更历史。
    db.execute("""
        CREATE TABLE IF NOT EXISTS assets_bindings(
            station TEXT NOT NULL, device TEXT NOT NULL, version INTEGER NOT NULL,
            model_class TEXT NOT NULL, reason TEXT, role TEXT, at TEXT,
            PRIMARY KEY(station, device, version),
            FOREIGN KEY(station, device) REFERENCES assets_positions(station, device))
    """)


def seed_binding(db, dev):
    sid = dev["stationId"]
    code = _CLASSES[dev["type"]][0]
    suffix = "B" if dev["model"] in ("DEMO-03", "DEMO-04") else "A"
    db.execute("""
        INSERT INTO assets_bindings(station, device, version, model_class)
        VALUES(?,?,1,?) ON CONFLICT(station, device, version) DO NOTHING
    """, (sid, dev["id"], f"{sid}-MC-{code}-{suffix}"))


def change_binding(db, dev, body, role):
    check(isinstance(body, dict) and body.keys() - {"catalogVersion"} == {"modelClassId", "version", "reason"},
          400, "请提供模型分类、绑定版本和变更原因")
    binding = dev["binding"]
    verify_version(body, binding["version"])
    reason = body["reason"]
    check(isinstance(reason, str) and reason.strip() and len(reason) <= 1000,
          400, "请填写不超过 1000 字的变更原因")
    target = body["modelClassId"]
    check(isinstance(target, str) and target.strip(), 400, "请选择模型分类")
    sid = dev["stationId"]
    classes = model_classes(db, sid)
    category = classes.get(target)
    check(category, 404, "模型分类不存在")
    current = classes.get(binding["modelClassId"])
    check(current, 409, "当前绑定未在本站模型目录中，请核对")
    if current["custom"] or category["custom"] or "catalogVersion" in body:
        model_groups.check_catalog(body, category["catalogVersion"])
    check(category["type"] == dev["type"], 400, "模型分类与设备类型不符")
    check(binding["modelClassId"] != target, 400, "该设备已绑定此分类")
    result = db.execute("""
        INSERT INTO assets_bindings(station, device, version, model_class, reason, role, at)
        VALUES(?,?,?,?,?,?,?) ON CONFLICT(station, device, version) DO NOTHING
    """, (sid, dev["id"], binding["version"] + 1, target, reason.strip(), role, now()))
    check(result.rowcount == 1, 409, "绑定已变更，请刷新")


def binding_history(db, sid, did):
    return [dict(row) for row in db.execute("""
        SELECT b.device AS deviceId, prev.model_class AS beforeModelClassId,
               b.model_class AS modelClassId, b.version, b.reason, b.role, b.at
        FROM assets_bindings AS b JOIN assets_bindings AS prev
          ON prev.station=b.station AND prev.device=b.device AND prev.version=b.version-1
        WHERE b.station=? AND b.device=? ORDER BY b.version DESC
    """, (sid, did))]
