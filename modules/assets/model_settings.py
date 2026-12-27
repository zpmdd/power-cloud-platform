"""按站保存虚构型号的登记状态，不改变现役设备目录。"""

import json
from collections import defaultdict

from domain import Problem, check, now, verify_version

from . import register


# 与表单 String.trim 的空白集合一致，包含不换行空格、全角空格及 BOM。
_TRIM = ("\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007"
         "\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff")


def initialize(db):
    db.execute("""
        CREATE TABLE IF NOT EXISTS assets_model_settings(
            station TEXT NOT NULL, model TEXT NOT NULL, version INTEGER NOT NULL CHECK(version>0),
            snapshot TEXT NOT NULL, PRIMARY KEY(station, model, version))
    """)


def _known(value):
    return isinstance(value, str) and bool(value) and value == value.strip(_TRIM)


def _current(db, sid, items):
    # 原型号列表按设备筛选，登记设置只能核对本站未筛选的完整目录。
    groups = defaultdict(list)
    for did, device in items.items():
        check(device.get("stationId") == sid and device.get("id") == did and
              _known(did) and _known(device.get("model")), 409, "设备目录与本站不符或型号缺失，请核对")
        groups[device["model"]].append(device)

    latest = {model: json.loads(snapshot) for model, snapshot in db.execute("""
        SELECT model, snapshot FROM assets_model_settings AS s WHERE station=?
        AND version=(SELECT MAX(version) FROM assets_model_settings
                     WHERE station=s.station AND model=s.model)
    """, (sid,))}
    result = {}
    for model, devices in groups.items():
        saved = latest.get(model)
        row = dict(saved) if saved else dict(stationId=sid, model=model, status="pending", version=0,
                                             note="", reason="", at=None, role=None)
        row["deviceIds"] = [device["id"] for device in devices]
        # 同码设备必须全部吻合，也要与上次设置时的资料一致。冲突不能沿用首台的值。
        pairs = [(d.get("type"), d.get("manufacturer")) for d in devices]
        if saved:
            pairs.append((saved["type"], saved["manufacturer"]))
        if all(_known(value) for pair in pairs for value in pair) and len(set(pairs)) == 1:
            row["type"], row["manufacturer"] = pairs[0]
        else:
            row.update(type="", manufacturer="", status="conflict")
            row.pop("registeredManufacturerName", None)
        result[model] = row
    return result


def _revision(row, body, role):
    fields = {"version", "type", "manufacturer", "enabled", "note", "reason"}
    check(isinstance(body, dict) and body.keys() - {"registeredManufacturerName"} == fields,
          400, "请提交完整的型号设置、版本及原因")
    check(type(body["enabled"]) is bool and type(body["version"]) is int and body["version"] >= 0,
          400, "启用状态须为布尔值，版本须为非负整数")
    check(all(isinstance(body[key], str) for key in ("type", "manufacturer", "note", "reason")),
          400, "设备类型、厂家、型号备注和设置原因须为文本")
    note, reason = body["note"].strip(_TRIM), body["reason"].strip(_TRIM)
    check(len(note) <= 300, 400, "型号备注最多 300 字")
    check(reason and len(reason) <= 200, 400, "请填写不超过 200 字的设置原因")
    verify_version(body, row["version"])
    check(row["status"] != "conflict", 409, "本站同型号的类型或厂家资料冲突，暂不能设置")
    check(body["type"] == row["type"] and body["manufacturer"] == row["manufacturer"],
          409, "型号的设备类型或厂家已变化，请刷新后核对")
    status = "enabled" if body["enabled"] else "disabled"
    # 旧版只提交状态和备注。缺省沿用上版全称，普通厂家始终用于核对设备目录。
    previous = row.get("registeredManufacturerName", "")
    name = body.get("registeredManufacturerName", previous)
    check(isinstance(name, str), 400, "厂家工商登记全称须为文本")
    name = name.strip(_TRIM)
    check(len(name) <= 100 and not any(c in name for c in "\r\n\u2028\u2029"),
          400, "厂家工商登记全称须为不超过 100 字的单行文本")
    check(row["status"] != status or row["note"] != note or name != previous,
          400, "登记状态、厂家工商登记全称和备注均未修改")
    updated = dict(row, status=status, version=row["version"] + 1, note=note, reason=reason, at=now(), role=role)
    if "registeredManufacturerName" in body:
        updated["registeredManufacturerName"] = name
    return updated


def _save(db, row, body, role):
    updated = _revision(row, body, role)
    result = db.execute("""
        INSERT INTO assets_model_settings(station,model,version,snapshot)
        VALUES(?,?,?,?) ON CONFLICT(station,model,version) DO NOTHING
    """, (row["stationId"], row["model"], updated["version"], json.dumps(updated)))
    check(result.rowcount == 1, 409, "型号设置已变更，请刷新后核对")
    return updated


def _confirm(db, sid, did, body, role, settings):
    check(isinstance(body, dict) and body.keys() == {"version", "model", "settingVersion"},
          400, "请提交台账版本、登记型号及型号设置版本")
    check(_known(body["model"]) and type(body["version"]) is int and body["version"] > 0 and
          type(body["settingVersion"]) is int and body["settingVersion"] >= 0, 400, "型号或版本无效")
    setting = settings.get(body["model"])
    check(setting and did in setting["deviceIds"], 409, "登记型号与本站设备现役型号不符，请刷新后核对")
    check(setting["status"] == "enabled", 409, "该型号未启用或资料冲突，暂不能确认登记")
    check(setting["version"] == body["settingVersion"], 409, "型号设置已变更，请刷新后核对")
    return register.confirm_model(db, sid, did, body["version"], setting, role)


def handle(db, method, sid, tail, query, role, body, items):
    check(not query, 400, "型号登记接口不支持查询参数")
    if method == "PUT":
        check(role == "operator", 403, "仅本站运行员可设置或确认登记型号")
        if not db.in_transaction:
            db.begin_write()
    settings = _current(db, sid, items)
    if tail[0] == "register":
        if method == "PUT":
            check(tail[1] in items, 404, "本站没有该设备")
            return _confirm(db, sid, tail[1], body, role, settings)
    elif method == "GET" and len(tail) == 1:
        return list(settings.values())
    elif method == "GET" and len(tail) == 3 and tail[2] == "history":
        check(tail[1] in settings, 404, "本站没有该型号")
        return [json.loads(row[0]) for row in db.execute("""
            SELECT snapshot FROM assets_model_settings WHERE station=? AND model=? ORDER BY version DESC
        """, (sid, tail[1]))]
    elif method == "PUT" and len(tail) == 2:
        check(tail[1] in settings, 404, "本站没有该型号")
        return _save(db, settings[tail[1]], body, role)
    raise Problem(404, "型号登记路径不存在")
