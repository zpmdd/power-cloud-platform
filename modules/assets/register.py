"""电力云平台 · 已接入设备登记与独立手工台账，均不扩充设备目录。"""

import base64
import binascii
import csv
import hashlib
import io
import json
import re
import unicodedata
from collections import Counter
from datetime import date
from uuid import uuid4

from database import IntegrityError
from domain import Problem, check, devices, now, verify_version

from . import catalog, register_attachments, register_xlsx


_HEADER = ("设备编号", "版本", "资产编号", "投运日期", "登记日期", "运维单位", "备注")
_FIELDS = ("id", "version", "assetCode", "commissionedAt", "registeredAt", "organization", "note")
XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
_DATES = {
    "S1-D1": ("2025-06-01", "2025-06-03"),
    "S1-D3": ("2025-09-12", None),
    "S2-D5": ("2025-11-20", "2025-11-20"),
}


def initialize(db):
    db.execute("""
        CREATE TABLE IF NOT EXISTS assets_register_imports(
            station TEXT NOT NULL, id TEXT NOT NULL, preview TEXT NOT NULL,
            at TEXT NOT NULL, role TEXT NOT NULL, total INTEGER NOT NULL, imported INTEGER NOT NULL,
            PRIMARY KEY(station, id), UNIQUE(station, preview))
    """)
    db.execute("""
        CREATE TABLE IF NOT EXISTS assets_register(
            station TEXT NOT NULL, device TEXT NOT NULL, version INTEGER NOT NULL,
            active INTEGER NOT NULL DEFAULT 1, code_key TEXT NOT NULL, data TEXT NOT NULL,
            at TEXT, role TEXT, batch TEXT, line INTEGER,
            PRIMARY KEY(station, device, version),
            FOREIGN KEY(station, device) REFERENCES assets_positions(station, device),
            FOREIGN KEY(station, batch) REFERENCES assets_register_imports(station, id))
    """)
    db.execute("""
        CREATE UNIQUE INDEX IF NOT EXISTS assets_register_device
        ON assets_register(station, device) WHERE active=1
    """)
    db.execute("""
        CREATE UNIQUE INDEX IF NOT EXISTS assets_register_code
        ON assets_register(station, code_key) WHERE active=1
    """)
    db.execute("""
        CREATE INDEX IF NOT EXISTS assets_register_batch
        ON assets_register(station, batch, line) WHERE batch IS NOT NULL
    """)
    register_attachments.initialize(db)
    db.execute("""
        CREATE TABLE IF NOT EXISTS assets_register_manual(
            station TEXT NOT NULL, id TEXT NOT NULL, version INTEGER NOT NULL,
            active INTEGER NOT NULL DEFAULT 1, code_key TEXT NOT NULL,
            at TEXT NOT NULL, data TEXT NOT NULL,
            PRIMARY KEY(station, id, version))
    """)
    db.execute("""
        CREATE UNIQUE INDEX IF NOT EXISTS assets_manual_code
        ON assets_register_manual(station, code_key) WHERE active=1
    """)


def _key(value):
    return unicodedata.normalize("NFKC", value).casefold()


def storage_key(db, value):
    key = _key(value)
    # 64 字的兼容字符可展开为 1152 字。只压缩放不下的去重键，原编号完整存于 data。
    # 合法编号在规范化后禁止以等号开头，不会与普通键混用。
    if len(key) > 384:
        return "=" + hashlib.sha256(key.encode()).hexdigest()
    return key


def seed(db, dev):
    sid, did = dev["stationId"], dev["id"]
    commissioned, registered = _DATES.get(did, (None, None))
    code = f"DEMO-{did}"
    row = dict(id=did, stationId=sid, version=1, assetCode=code, commissionedAt=commissioned,
               registeredAt=registered, organization=f"示例运维单位 {sid}（虚构）", note="")
    db.execute("""
        INSERT INTO assets_register(station, device, version, code_key, data)
        VALUES(?,?,1,?,?) ON CONFLICT(station, device, version) DO NOTHING
    """, (sid, did, storage_key(db, code), json.dumps(row)))


def _records(db, sid):
    saved = {r["device"]: json.loads(r["data"]) for r in db.execute(
        "SELECT device, data FROM assets_register WHERE station=? AND active=1", (sid,))}
    return {dev["id"]: saved[dev["id"]] for dev in devices(sid)}


def _history(db, sid, did):
    return [dict(json.loads(r["data"]), at=r["at"], role=r["role"], batchId=r["batch"])
            for r in db.execute("""
                SELECT data, at, role, batch FROM assets_register
                WHERE station=? AND device=? AND version>1 ORDER BY version DESC
            """, (sid, did))]


def _batches(db, sid, batch_id=None):
    sql = """SELECT id, station AS stationId, at, role, total, imported,
                    total-imported AS unchanged FROM assets_register_imports WHERE station=?"""
    if batch_id is None:
        return [dict(r) for r in db.execute(sql + " ORDER BY pc_order DESC", (sid,))]
    item = db.execute(sql + " AND id=?", (sid, batch_id)).fetchone()
    check(item, 404, "本站没有该导入批次")
    rows = [dict(json.loads(r["data"]), line=r["line"]) for r in db.execute(
        "SELECT line, data FROM assets_register WHERE station=? AND batch=? ORDER BY line",
        (sid, batch_id))]
    return dict(item, rows=rows)


def _text(value, name, limit, required=False):
    check(isinstance(value, str), 400, f"{name}应为文本")
    value = value.strip()
    check(value or not required, 400, f"请填写{name}")
    check(len(value) <= limit, 400, f"{name}不能超过 {limit} 字")
    check("\ufffd" not in value and all(ch.isprintable() or (name == "备注" and ch in "\r\n")
                                      for ch in value),
          400, f"{name}包含不可显示字符")
    check(not _key(value).startswith(("=", "+", "-", "@")), 400, f"{name}不能以公式符号开头")
    return value


def _day(value, name):
    if value is None or value == "":
        return None
    try:
        check(isinstance(value, str) and re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value),
              400, f"{name}须为 YYYY-MM-DD 或留空")
        return date.fromisoformat(value).isoformat()
    except ValueError:
        raise Problem(400, f"{name}不是有效日期") from None


def _set_stopped_on(values, body, old):
    if values["runState"] != "停运":
        check("stoppedOn" not in body, 400, "仅停运时可填写停运日期")
        return
    # 仅旧表单省略此键时才沿用同号前一版的有效停运日，显式留空不能沿用。
    prior = old.get("stoppedOn") if old and old.get("runState") == "停运" else None
    try:
        stopped_on = _day(body.get("stoppedOn", prior), "停运日期")
    except Problem:
        stopped_on = None
    check(stopped_on, 400, "停运时须填写有效的停运日期（YYYY-MM-DD）")
    values["stoppedOn"] = stopped_on


def _validated(old, body):
    check(body.keys() == set(_FIELDS[1:]), 400, "请提交台账版本和完整登记字段")
    verify_version(body, old["version"])
    return dict(old, assetCode=_text(body["assetCode"], "资产编号", 64, required=True),
                commissionedAt=_day(body["commissionedAt"], "投运日期"),
                registeredAt=_day(body["registeredAt"], "登记日期"),
                organization=_text(body["organization"], "运维单位", 80),
                note=_text(body["note"], "备注", 300))


def _revision(old, body):
    """仅单笔修订可登记运行资料。省略整组和七列导入继续保留原快照。"""
    if "operating" not in body:
        return _validated(old, body)
    fields = dict(body)
    operating = fields.pop("operating")
    row = _validated(old, fields)
    check(isinstance(operating, dict) and operating.keys() - {"stoppedOn"} == {"rated", "quantity", "runState"},
          400, "请提交完整的台账运行资料")
    rated = _text(operating["rated"], "额定容量", 32)
    if rated:
        match = re.fullmatch(r"([0-9]{1,12}(?:\.[0-9]{1,6})?) *[kM]?(?:VA|W|Wh|Wp)", rated)
        check(match and float(match[1]) > 0, 400, "额定容量须为正数并带单位，如 20 MVA 或 50 kW")
    quantity = operating["quantity"]
    check(quantity is None or (type(quantity) is int and 1 <= quantity <= 999999999),
          400, "数量须为 1 至 999999999 的整数或留空")
    state = operating["runState"]
    check(state in ("未登记", "在运", "停运", "检修"), 400, "请选择台账运行状态")
    values = dict(rated=rated, quantity=quantity, runState=state)
    _set_stopped_on(values, operating, old.get("operating"))
    if old.get("operating") or rated or quantity or state != "未登记":
        row["operating"] = values
    return row


def _save(db, sid, changes, role, preview=None, total=None, *, at=None):
    """先释放本批旧编号，再写新版本，整批交换编号也不会留下半次修改。"""
    at = at or now()
    batch = uuid4().hex if preview else None
    if not db.in_transaction:
        db.begin_write()
    db.execute("SAVEPOINT assets_register_save")
    try:
        if batch:
            db.execute("""
                INSERT INTO assets_register_imports(station,id,preview,at,role,total,imported)
                VALUES(?,?,?,?,?,?,?)
            """, (sid, batch, preview, at, role, total, len(changes)))
        for _, row in changes:
            result = db.execute("""
                UPDATE assets_register SET active=0
                WHERE station=? AND device=? AND version=? AND active=1
            """, (sid, row["id"], row["version"]))
            check(result.rowcount == 1, 409, "设备台账已变更，请刷新")
        for line, row in changes:
            updated = dict(row, version=row["version"] + 1)
            db.execute("""
                INSERT INTO assets_register(station,device,version,code_key,data,at,role,batch,line)
                VALUES(?,?,?,?,?,?,?,?,?)
            """, (sid, row["id"], updated["version"], storage_key(db, row["assetCode"]),
                  json.dumps(updated), at, role, batch, line))
    except Exception as exc:
        db.execute("ROLLBACK TO assets_register_save")
        if isinstance(exc, IntegrityError):
            raise Problem(409, "台账编号或版本冲突，未写入任何变更，请刷新后重试") from exc
        raise
    finally:
        db.execute("RELEASE assets_register_save")
    return _batches(db, sid, batch) if batch else updated


def confirm_model(db, sid, did, version, setting, role):
    """沿用登记版本，后续普通修订和七列导入均保留本次确认时的资料。"""
    saved = db.execute("""
        SELECT data FROM assets_register WHERE station=? AND device=? AND active=1
    """, (sid, did)).fetchone()
    check(saved, 404, "本站没有该设备登记资料")
    old = json.loads(saved["data"])
    check(old["stationId"] == sid and old["id"] == did, 409, "登记资料与当前设备不符，请核对")
    check(old["version"] == version, 409, "设备台账已变更，请刷新后重新核对")
    previous = old.get("modelConfirmation")
    if previous and previous["model"] == setting["model"]:
        check(previous["settingVersion"] != setting["version"], 409, "已确认此版本的型号，请查看登记记录")
    confirmation = dict(model=setting["model"], type=setting["type"], manufacturer=setting["manufacturer"],
                        settingVersion=setting["version"], registerVersion=version + 1, at=now(), role=role)
    row = dict(old, modelConfirmation=confirmation)
    return _save(db, sid, [(None, row)], role, at=confirmation["at"])


def _csv(rows):
    out = io.StringIO(newline="")
    writer = csv.writer(out)
    writer.writerow(_HEADER)
    writer.writerows(rows)
    return out.getvalue()


def _export(sid, records, workbook):
    rows = ([row[key] for key in _FIELDS] for row in records.values())
    name = f"设备台账-{sid}（虚构样表）"
    if workbook:
        return "电力云平台-" + name + ".xlsx", XLSX_MIME, register_xlsx.write(_HEADER, rows)
    return name + ".csv", "text/csv", "\ufeff" + _csv(rows)


def _read_csv(text):
    reader = csv.reader(io.StringIO(text.removeprefix("\ufeff"), newline=""), strict=True)
    line = 1
    rows = []
    try:
        check(next(reader, None) == list(_HEADER), 400, "第 1 行表头不符，请保留样表列名和顺序")
        while True:
            line = reader.line_num + 1
            cells = next(reader, None)
            if cells is None:
                break
            if not cells:
                continue
            check(len(rows) < 100, 400, "每次最多导入 100 行设备资料")
            rows.append((line, [cell.strip() for cell in cells]))
    except csv.Error:
        raise Problem(400, f"第 {line} 行 CSV 格式错误，请检查引号和分隔符") from None
    check(rows, 400, "样表中没有设备资料")
    return rows


def _inspect(records, rows):
    ids = Counter(cells[0] for _, cells in rows)
    codes = Counter(_key(cells[2]) for _, cells in rows if len(cells) > 2 and cells[2])
    report = []
    candidates = {}
    for line, cells in rows:
        did = cells[0]
        code = cells[2] if len(cells) > 2 else ""
        errors = []
        report.append(dict(line=line, id=did, assetCode=code, changed=False, errors=errors))
        if did not in records:
            errors.append("请填写本站已有的设备编号")
        if did and ids[did] > 1:
            errors.append("文件内设备编号重复")
        if code and codes[_key(code)] > 1:
            errors.append("文件内资产编号重复")
        if len(cells) != len(_HEADER):
            errors.append(f"应有 {len(_HEADER)} 列，实际 {len(cells)} 列")
        elif not re.fullmatch(r"[1-9][0-9]{0,17}", cells[1]):
            errors.append("版本须为正整数")
        elif did in records:
            values = dict(zip(_FIELDS[1:], cells[1:]))
            values["version"] = int(cells[1])
            try:
                row = _validated(records[did], values)
                if not errors:
                    candidates[did] = row
            except Problem as exc:
                errors.append(str(exc))

    # 部分行导入时，未参与本批的设备仍保留原编号。
    occupied = {_key(row["assetCode"]) for did, row in records.items() if did not in candidates}
    changes = []
    for item in report:
        did = item["id"]
        if item["errors"]:
            continue
        row = candidates[did]
        if _key(row["assetCode"]) in occupied:
            item["errors"].append("资产编号已被本站其他设备占用")
        elif row != records[did]:
            item["changed"] = True
            item["nextVersion"] = row["version"] + 1
            changes.append((item["line"], row))
    return report, changes


def _csv_bytes(text):
    check(isinstance(text, str) and text.strip(), 400, "请选择非空 CSV 文件")
    try:
        raw = text.encode("utf-8")
    except UnicodeError:
        raise Problem(400, "请使用 UTF-8 编码的 CSV 文件") from None
    check(len(raw) <= 24 * 1024, 400, "CSV 文件不能超过 24 KiB")
    check("\ufffd" not in text, 400, "请检查 CSV 文件的 UTF-8 编码")
    return raw


def _workbook_bytes(encoded):
    check(isinstance(encoded, str) and encoded, 400, "请选择非空 Excel 样表")
    try:
        raw = base64.b64decode(encoded, validate=True)
    except (ValueError, binascii.Error):
        raise Problem(400, "Excel 样表编码错误，请重新选择文件") from None
    check(base64.b64encode(raw).decode("ascii") == encoded, 400, "Excel 样表编码错误，请重新选择文件")
    check(0 < len(raw) <= 256 * 1024, 400, "Excel 样表不能为空或超过 256 KiB")
    return raw


def _import(db, sid, records, body, role, workbook):
    preview = body.get("preview")
    check(type(preview) is bool, 400, "请指定预检或确认操作")
    fields = {"preview", "xlsx" if workbook else "csv"}
    if not preview:
        fields.add("previewId")
    check(body.keys() == fields, 400, "请按所选样表的格式预检后再确认")
    raw = _workbook_bytes(body["xlsx"]) if workbook else _csv_bytes(body["csv"])
    # 预检绑定本站、格式与整份原件。沿用旧版 CSV 的摘要算法。
    digest = hashlib.sha256(sid.encode() + (b"\0xlsx\0" if workbook else b"\0") + raw).hexdigest()
    if not preview:
        check(isinstance(body["previewId"], str) and body["previewId"], 400, "请先通过预检")
        check(body["previewId"] == digest, 409, "文件或站点发生变化，请重新预检")
    if workbook:
        values = register_xlsx.read(raw, _HEADER)
        # 保留工作表原行号。备注中出现换行时，不能按 CSV 物理行重新编号。
        text = _csv(cells for _, cells in values)
        check(len(text.encode("utf-8")) <= 24 * 1024, 400, "七列数据超过 24 KiB，请拆分后预检")
    else:
        values = _read_csv(body["csv"])
    rows, changes = _inspect(records, values)
    invalid = sum(bool(row["errors"]) for row in rows)
    valid = len(rows) - invalid
    if preview:
        return dict(stationId=sid, total=len(rows), valid=valid, invalid=invalid,
                    changed=len(changes), unchanged=valid - len(changes), rows=rows,
                    previewId=digest if changes and not invalid else None)
    check(not invalid and changes, 409, "文件已导入或本站台账已变化，请重新预检")
    return _save(db, sid, changes, role, preview=digest, total=len(rows))


def handle(db, method, sid, tail, query, role, body):
    check(not query, 400, "登记资料接口不支持查询参数")
    if tail[:1] == ["manual"]:
        from . import register_manual
        return register_manual.handle(db, method, sid, tail[1:], role, body)
    if tail[1:2] == ["attachments"]:
        return register_attachments.handle(db, method, sid, tail, role, body)
    if method == "GET" and tail[:1] == ["imports"] and len(tail) <= 2:
        return _batches(db, sid, tail[1] if len(tail) == 2 else None)
    if method == "GET" and len(tail) == 2 and tail[1] == "impact":
        from . import register_impact
        return register_impact.read(db, sid, tail[0], role)
    if method == "GET" and tail == ["ratings"]:
        # 只取设备型号明确给出的额定容量。独立读取，不改变登记版本、修订历史及样表。
        result = []
        for dev in devices(sid):
            for item in catalog.details(dev["model"], [])["parameters"]:
                if item["name"] == "额定容量":
                    result.append(dict(stationId=sid, id=dev["id"], model=dev["model"],
                                       value=item["value"], unit=item["unit"]))
                    break
        return result
    records = _records(db, sid)
    if method == "GET":
        if not tail:
            return list(records.values())
        if tail in (["export"], ["export.xlsx"]):
            return _export(sid, records, workbook=tail[0] == "export.xlsx")
        if len(tail) == 1 or (len(tail) == 2 and tail[1] == "history"):
            check(tail[0] in records, 404, "本站没有该设备")
            return records[tail[0]] if len(tail) == 1 else _history(db, sid, tail[0])
    if method == "PUT" and len(tail) == 1:
        check(role == "operator", 403, "仅运行员可修订设备台账")
        check(tail[0] in records, 404, "本站没有该设备")
        old = records[tail[0]]
        row = _revision(old, body)
        check(row != old, 400, "登记资料未修改")
        return _save(db, sid, [(None, row)], role)
    if method == "POST" and tail in (["import"], ["import.xlsx"]):
        check(role == "operator", 403, "仅运行员可预检或导入设备台账")
        return _import(db, sid, records, body, role, workbook=tail[0] == "import.xlsx")
    raise Problem(404, "登记资料路径不存在")
