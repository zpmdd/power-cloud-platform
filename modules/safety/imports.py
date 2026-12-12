"""独立隐患登记。仅处理虚构样表，预检和确认复用同一套行校验。"""
import csv
import hashlib
import io
import json
import re
from uuid import uuid4

from domain import Problem, check
from . import _day, _insert, _register


HEADER = ("站点编号", "项目部", "隐患位置", "隐患内容", "整改责任人", "发现日期", "整改期限")
FIELDS = ("stationId", "project", "location", "description", "owner", "foundDate", "dueDate")
MAX_ROWS = 20
MAX_BYTES = 16 * 1024


def _template(sid):
    project = "示例一部（虚构）" if sid == "S1" else "示例二部（虚构）"
    output = io.StringIO(newline="")
    writer = csv.writer(output)
    writer.writerow(HEADER)
    writer.writerow((sid, project, "示例区A（虚构）", "标识字迹模糊（虚构）", "示例组A（虚构）",
                     "2026-11-30", "2026-12-05"))
    writer.writerow((sid, project, "示例区B（虚构）", "资料标签缺失（虚构）", "示例组B（虚构）",
                     "2026-12-01", "2026-12-06"))
    return f"{sid}-独立隐患登记虚构样表.csv", "text/csv", "\ufeff" + output.getvalue()


def _digest(sid, text):
    check(isinstance(text, str) and text.strip(), 400, "请选择非空 CSV 文件")
    try:
        data = text.encode("utf-8")
    except UnicodeError:
        raise Problem(400, "请使用 UTF-8 编码的 CSV 文件") from None
    check(len(data) <= MAX_BYTES, 400, "CSV 文件不能超过 16 KiB")
    check("\ufffd" not in text, 400, "请使用 UTF-8 编码的 CSV 文件")
    return hashlib.sha256(b"safety-hazards-v1\0" + sid.encode() + b"\0" + data).hexdigest()


def _read_csv(text):
    reader = csv.reader(io.StringIO(text.removeprefix("\ufeff"), newline=""), strict=True)
    line, count = 1, 0
    try:
        check(next(reader, None) == list(HEADER), 400, "第 1 行表头不符，请使用独立隐患登记样表")
        while True:
            line = reader.line_num + 1
            cells = next(reader, None)
            if cells is None:
                break
            if not cells or (len(cells) == 1 and not cells[0].strip()):
                continue
            count += 1
            check(count <= MAX_ROWS, 400, f"第 {line} 行超出限制，每次最多导入 20 条隐患")
            yield line, [value.strip() for value in cells]
    except csv.Error:
        raise Problem(400, f"第 {line} 行 CSV 格式错误，请检查引号和分隔符") from None
    check(count, 400, "独立隐患登记样表中没有数据行")


def _row(sid, line, cells, today):
    errors = []
    row = dict.fromkeys(FIELDS, "")
    row.update(line=line, errors=errors)
    if len(cells) != len(FIELDS):
        errors.append(f"应有 {len(FIELDS)} 列，实际 {len(cells)} 列")
        return row
    for key, label, value in zip(FIELDS, HEADER, cells):
        if not value:
            errors.append(f"{label}不能为空")
        elif len(value) > 1000 or re.search(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\ufeff]", value):
            errors.append(f"{label}格式无效")
        elif key == "location" and not re.fullmatch(r"示例区[A-Z0-9]{1,12}（虚构）", value):
            errors.append("隐患位置仅允许样表中的虚构区域代号")
        elif key == "owner" and not re.fullmatch(r"示例组[A-Z0-9]{1,12}（虚构）", value):
            errors.append("整改责任人仅允许样表中的虚构组代号")
        else:
            row[key] = value
    if row["stationId"] and row["stationId"] != sid:
        errors.append("站点编号与当前站点不符，不能跨站登记")
    dates = {}
    for key in ("foundDate", "dueDate"):
        if row[key]:
            try:
                dates[key] = _day(row, key)
            except Problem as exc:
                errors.append(f"{exc}，请使用 YYYY-MM-DD")
    if "foundDate" in dates:
        if dates["foundDate"] > today:
            errors.append("发现日期不能晚于今天")
        if "dueDate" in dates and dates["dueDate"] < dates["foundDate"]:
            errors.append("整改期限不能早于发现日期")
    return row


def _key(item):
    # 改派、延期和销号都不改变隐患身份。只在查重时统一跨平台换行。
    return tuple((item.get(k) or "").strip().replace("\r\n", "\n").replace("\r", "\n")
                 for k in ("project", "location", "description", "foundDate"))


def _inspect(db, sid, text, at, digest):
    rows = [_row(sid, line, cells, at[:10]) for line, cells in _read_csv(text)]
    groups = {}
    for row in rows:
        key = _key(row)
        if row["stationId"] == sid and all(key):
            groups.setdefault(key, []).append(row)
    for group in groups.values():
        if len(group) > 1:
            for row in group:
                other = group[1] if row is group[0] else group[0]
                row["errors"].append(f"与第 {other['line']} 行隐患重复")
    if groups:
        records = db.execute("SELECT data FROM safety_records WHERE station=? AND kind='hazards'",
                             (sid,))
        for record in records:
            for row in groups.pop(_key(json.loads(record[0])), ()):
                row["errors"].append("本站已登记相同隐患，请勿重复导入")
            if not groups:
                break
    invalid = sum(bool(row["errors"]) for row in rows)
    return dict(stationId=sid, total=len(rows), valid=len(rows) - invalid, invalid=invalid,
                rows=rows, previewId=None if invalid else digest)


def _save_batch(db, sid, rows, at, request_id, digest):
    # 写事务归调用方。即使上层捕获异常，也不能留下部分成功的登记或回执。
    db.execute("SAVEPOINT safety_hazard_import")
    try:
        hazards = []
        for row in rows:
            body = {key: row[key] for key in FIELDS[1:]}
            entry = _register(sid, uuid4().hex, body, at)
            check(_insert(db, "hazards", entry), 409, f"第 {row['line']} 行编号冲突，请重试")
            hazards.append(entry)
        result = dict(stationId=sid, imported=len(hazards), hazards=hazards)
        db.execute("INSERT INTO safety_hazard_imports (station, requestId, digest, response) "
                   "VALUES (?, ?, ?, ?)",
                   (sid, request_id, digest, json.dumps(result, ensure_ascii=False)))
        return result
    except Exception:
        db.execute("ROLLBACK TO safety_hazard_import")
        raise
    finally:
        db.execute("RELEASE safety_hazard_import")


def handle_import(db, method, sid, query, role, body, at):
    check(not query, 400, "独立隐患导入不支持查询参数")
    if method == "GET":
        return _template(sid)
    check(method == "POST", 404, "导入资源不存在")
    check(role == "operator", 403, "仅本站运行员可导入隐患")
    check(isinstance(body, dict) and type(body.get("preview")) is bool, 400, "请选择预检或确认")
    fields = {"csv", "preview"} if body["preview"] else {"csv", "preview", "previewId", "requestId"}
    check(body.keys() == fields, 400, "请按独立隐患样表预检后再确认")
    text = body["csv"]
    digest = _digest(sid, text)
    if body["preview"]:
        return _inspect(db, sid, text, at, digest)

    request_id = body["requestId"]
    check(isinstance(request_id, str) and re.fullmatch(r"[a-zA-Z0-9_-]{1,128}", request_id),
          400, "导入请求号无效")
    check(isinstance(body["previewId"], str) and body["previewId"], 400, "请先完成整批预检")
    check(body["previewId"] == digest, 409, "文件或站点已变化，请重新预检")
    if not db.in_transaction:
        db.execute("BEGIN IMMEDIATE")
    saved = db.execute("SELECT digest, response FROM safety_hazard_imports "
                       "WHERE station=? AND requestId=?", (sid, request_id)).fetchone()
    if saved:
        check(saved[0] == digest, 409, "请求号已用于其他文件，请重新预检并使用新请求号")
        return json.loads(saved[1])
    report = _inspect(db, sid, text, at, digest)
    for row in report["rows"]:
        if row["errors"]:
            raise Problem(409, f"第 {row['line']} 行{row['errors'][0]}，整批未登记，请重新预检")
    return _save_batch(db, sid, report["rows"], at, request_id, digest)
