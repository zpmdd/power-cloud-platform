"""手工档案仅在本站台账中生效，不生成设备、点位或型号关联。"""

import json
import re
from uuid import uuid4

from database import IntegrityError
from domain import Problem, check, now, verify_version

from .register import _day, _text, storage_key


_FIELDS = {
    "name": ("设备名称", 80), "type": ("设备类型", 40),
    "model": ("设备型号", 80), "manufacturer": ("厂家", 80),
    "organization": ("运维单位", 80), "bayCode": ("设备间隔编码", 64),
    "assetCode": ("内部资产编号", 64), "rated": ("额定容量", 32),
    "runState": ("运行状态", 8),
}


def _validated(body, old=None):
    expected = set(_FIELDS) | {"quantity"}
    if old:
        expected.add("version")
        verify_version(body, old["version"])
    check(body.keys() - {"stoppedOn"} == expected, 400, "请按手工台账表单提交完整资料")
    values = {key: _text(body[key], label, limit, required=key in ("name", "type", "assetCode"))
              for key, (label, limit) in _FIELDS.items()}
    check(values["runState"] in ("未登记", "在运", "停运", "检修"), 400, "请选择运行状态")
    if values["runState"] == "停运":
        # 旧表单未传日期时只沿用同号上一停运版的有效日期，显式留空不能沿用。
        prior = old.get("stoppedOn") if old and old["runState"] == "停运" else None
        try:
            stopped_on = _day(body.get("stoppedOn", prior), "停运日期")
        except Problem:
            stopped_on = None
        check(stopped_on, 400, "停运时须填写有效的停运日期（YYYY-MM-DD）")
        values["stoppedOn"] = stopped_on
    else:
        check("stoppedOn" not in body, 400, "仅停运时可填写停运日期")
    quantity = body["quantity"]
    check(quantity is None or (type(quantity) is int and 1 <= quantity <= 999999999),
          400, "数量须为 1 至 999999999 的整数或留空")
    values["quantity"] = quantity
    if values["rated"]:
        match = re.fullmatch(r"([0-9]{1,12}(?:\.[0-9]{1,6})?) *(?:[kM]?(?:VA|W|Wh|Wp))", values["rated"])
        check(match and float(match[1]) > 0, 400, "额定容量须为正数并带单位，如 20 MVA 或 50 kW")
    if old:
        check(any(old.get(key) != value for key, value in values.items()), 400, "手工台账资料未修改")
    return values


def _entry(sid, mid, version, at, raw):
    row = json.loads(raw)
    check(row["stationId"] == sid and row["id"] == mid and row["source"] == "manual"
          and row["version"] == version and row["at"] == at, 409, "手工档案与登记版本不符，请核对")
    return row


def _current(db, sid, mid):
    rows = db.execute("""
        SELECT version, at, data FROM assets_register_manual WHERE station=? AND id=? AND active=1
    """, (sid, mid)).fetchall()
    check(rows, 404, "本站没有该手工档案")
    check(len(rows) == 1, 409, "手工档案当前版不唯一，请核对")
    return _entry(sid, mid, *rows[0])


def _history(db, sid, mid):
    rows = db.execute("""
        SELECT version, active, at, data FROM assets_register_manual
        WHERE station=? AND id=? ORDER BY version DESC
    """, (sid, mid)).fetchall()
    check(rows, 404, "本站没有该手工档案")
    entries = []
    for i, (version, active, at, raw) in enumerate(rows):
        row = _entry(sid, mid, version, at, raw)
        check(version == len(rows) - i and active == int(i == 0)
              and (i == 0 or "retirement" not in row),
              409, "手工档案版本记录不符，请核对")
        entries.append(row)
    return entries


def _retirement_fields(body, old):
    verify_version(body, old["version"])
    check(body.keys() == {"version", "reason", "confirmed"} and body["confirmed"] is True,
          400, "请核对并确认手工档案退役留档")
    reason = _text(body["reason"], "退役原因", 200, required=True)
    return dict(old, retirement=dict(beforeVersion=old["version"], reason=reason))


def _save(db, sid, role, body, old=None, *, retire=False):
    check(not old or "retirement" not in old, 409, "该手工档案已退役留档，请查看退役清单")
    fields = _retirement_fields(body, old) if retire else _validated(body, old)
    mid = old["id"] if old else "M-" + uuid4().hex
    row = dict(fields, source="manual", stationId=sid, id=mid, role=role, at=now(),
               version=old["version"] + 1 if old else 1)
    if not db.in_transaction:
        db.begin_write()
    db.execute("SAVEPOINT assets_manual_save")
    try:
        if old:
            result = db.execute("""
                UPDATE assets_register_manual SET active=0
                WHERE station=? AND id=? AND version=? AND active=1
            """, (sid, mid, old["version"]))
            check(result.rowcount == 1, 409, "手工台账已变更，请刷新后核对")
        db.execute("""
            INSERT INTO assets_register_manual(station, id, version, code_key, at, data)
            VALUES(?,?,?,?,?,?)
        """, (sid, mid, row["version"], storage_key(db, row["assetCode"]), row["at"], json.dumps(row)))
        if retire:
            check(_history(db, sid, mid)[:2] == [row, old], 409, "退役留档与原记录不符，请刷新核对")
    except Exception as exc:
        db.execute("ROLLBACK TO assets_manual_save")
        if isinstance(exc, IntegrityError):
            raise Problem(409, "本站手工台账的内部资产编号重复或版本已变更，请刷新核对") from exc
        raise
    finally:
        db.execute("RELEASE assets_manual_save")
    return row


def _latest_rows(db, sid):
    # active 表示每个登记号的最新版，退役后仍占用内部资产编号。
    for mid, version, at, raw in db.execute("""
        SELECT id, version, at, data FROM assets_register_manual
        WHERE station=? AND active=1 ORDER BY at DESC, id
    """, (sid,)):
        yield _entry(sid, mid, version, at, raw)


def _by_status(rows, *, retired):
    return (row for row in rows if ("retirement" in row) == retired)


def active_rows(db, sid):
    return _by_status(_latest_rows(db, sid), retired=False)


def module_summary(rows):
    """仅汇总组件登记数，缺项时不把部分数量当作整站合计。"""
    records = recorded = total = 0
    for row in rows:
        if row["type"] != "组件":
            continue
        records += 1
        quantity = row.get("quantity")
        if quantity is not None:
            recorded += 1
            total += quantity
    return dict(records=records, recorded=recorded, quantity=total if records and recorded == records else None)


def handle(db, method, sid, tail, role, body):
    if method == "GET":
        if not tail:
            return list(active_rows(db, sid))
        if tail == ["retired"]:
            return list(_by_status(_latest_rows(db, sid), retired=True))
        if len(tail) == 1:
            return _current(db, sid, tail[0])
        if tail[1:] == ["history"]:
            return _history(db, sid, tail[0])
    if method == "POST" and tail[1:] == ["retire"]:
        check(role == "operator", 403, "仅运行员可办理手工台账退役留档")
        return _save(db, sid, role, body, _current(db, sid, tail[0]), retire=True)
    if (method == "POST" and not tail) or (method == "PUT" and len(tail) == 1):
        check(role == "operator", 403, "仅运行员可新增或修订手工台账")
        old = _current(db, sid, tail[0]) if tail else None
        return _save(db, sid, role, body, old)
    raise Problem(404, "手工台账路径不存在")
