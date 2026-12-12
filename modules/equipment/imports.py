"""安全工器具 CSV 导入。预检不落库，确认时在写事务内重验整批。"""
import csv
import hashlib
import io
import json
import re
from uuid import uuid4

from domain import Problem, check
from . import _get, _save, _tool


HEADER = ("项目部", "名称", "编号", "规格型号", "出厂编号", "存放位置",
          "台账状态", "检验周期（月）", "上次校验日期", "备注")
FIELDS = ("project", "name", "code", "model", "serialNumber", "location",
          "status", "cycleMonths", "lastCheckDate", "remarks")
STATUSES = {"在库": "stored", "送检": "testing", "报废": "retired"}
MAX_ROWS = 100
MAX_BYTES = 24 * 1024


def _template():
    output = io.StringIO(newline="")
    writer = csv.writer(output)
    writer.writerow(HEADER)
    writer.writerow(("示例一部（虚构）", "护目镜（虚构）", "SAMPLE-01", "样例甲", "X-01",
                     "示例柜一", "在库", 6, "2026-05-31", "虚构导入样例"))
    writer.writerow(("示例一部（虚构）", "面罩（虚构）", "SAMPLE-02", "样例乙", "",
                     "示例柜二", "送检", 12, "", "虚构导入样例"))
    return ("工器具虚构样表.csv", "text/csv", "\ufeff" + output.getvalue())


def _read_csv(text):
    reader = csv.reader(io.StringIO(text.removeprefix("\ufeff"), newline=""), strict=True)
    rows = []
    line = 1
    try:
        check(next(reader, None) == list(HEADER), 400, "首行表头不符，请按虚构样表的列名和顺序填写")
        while True:
            line = reader.line_num + 1
            cells = next(reader, None)
            if cells is None:
                break
            if not cells:
                continue
            check(len(rows) < MAX_ROWS, 400, f"每次最多导入 {MAX_ROWS} 条记录")
            rows.append((line, [cell.strip() for cell in cells]))
    except csv.Error:
        raise Problem(400, f"第 {line} 行 CSV 格式错误，请检查引号和分隔符") from None
    check(rows, 400, "样表中没有数据行")
    return rows


def _inspect(db, sid, text, at):
    check(isinstance(text, str) and text.strip(), 400, "请选择非空 CSV 文件")
    try:
        content = text.encode("utf-8")
    except UnicodeError:
        raise Problem(400, "请使用 UTF-8 编码的 CSV 文件") from None
    check(len(content) <= MAX_BYTES, 400, "CSV 文件不能超过 24 KiB")
    rows = _read_csv(text)
    # 先收集全部行号，即使某一行的其它字段错误，也能提示所有同号行。
    numbers = {}
    for line, cells in rows:
        if len(cells) >= 3 and cells[2]:
            numbers.setdefault(cells[2].casefold(), []).append(line)
    existing = set()
    if numbers:
        marks = ",".join("?" for _ in numbers)
        existing = {r[0] for r in db.execute(
            "SELECT codeKey FROM equipment_records WHERE station=? AND kind='tools' "
            f"AND codeKey IN ({marks})", (sid, *numbers))}
    report, tools = [], []
    duplicates = 0
    for line, cells in rows:
        data = dict(zip(FIELDS, cells))
        code = data.get("code", "")
        errors = []
        key = code.casefold()
        conflict = numbers.get(key, [])
        if len(conflict) > 1:
            other = conflict[1] if conflict[0] == line else conflict[0]
            errors.append(f"与第 {other} 行编号重复")
        if key in existing:
            errors.append("本站台账已存在该编号")
        if errors:
            duplicates += 1
        row = dict(line=line, code=code, name=data.get("name", ""), project=data.get("project", ""),
                   errors=errors)
        if len(cells) != len(HEADER):
            errors.append(f"应有 {len(HEADER)} 列，实际 {len(cells)} 列")
        else:
            data["status"] = STATUSES.get(data["status"], "")
            months = data["cycleMonths"]
            data["cycleMonths"] = int(months) if re.fullmatch("[0-9]{1,3}", months) else None
            data["lastCheckDate"] = data["lastCheckDate"] or None
            try:
                check(data["status"], 400, "台账状态须为在库、送检或报废")
                tool = _tool(sid, uuid4().hex, data, at)
                row.update({k: tool[k] for k in (*FIELDS, "nextCheckDate")})
                if not errors:
                    tools.append(tool)
            except Problem as exc:
                errors.append(str(exc))
        report.append(row)
    # 版本只绑定站点及预检原文。权限、字段和重号必须在确认时再次校验。
    version = hashlib.sha256(sid.encode() + b"\0" + content).hexdigest() if len(tools) == len(rows) else None
    return dict(stationId=sid, total=len(rows), valid=len(tools), invalid=len(rows) - len(tools),
                duplicates=duplicates, rows=report, version=version), tools


def _confirm(db, sid, at, report, tools):
    batch_id = uuid4().hex
    rows = [dict(line=row["line"], toolId=tool["id"], **tool["history"][0])
            for row, tool in zip(report["rows"], tools)]
    batch = dict(stationId=sid, id=batch_id, version=1, role="operator", at=at,
                 total=len(rows), imported=len(rows), rows=rows)
    # 外层服务拥有事务。保存点保证调用方捕获异常后也不会留下半批记录。
    if not db.in_transaction:
        db.execute("BEGIN IMMEDIATE")
    db.execute("SAVEPOINT equipment_import")
    try:
        for tool in tools:
            _save(db, "tools", tool, new=True)
        _save(db, "imports", batch, new=True)
    except Exception:
        db.execute("ROLLBACK TO equipment_import")
        raise
    finally:
        db.execute("RELEASE equipment_import")
    return batch


def handle_imports(db, method, sid, tail, query, role, body, at):
    check(not query, 400, "导入接口不支持查询参数")
    if method == "GET":
        if tail == ["template"]:
            return _template()
        if not tail:
            summaries = []
            for row in db.execute("SELECT data FROM equipment_records "
                                  "WHERE station=? AND kind='imports' ORDER BY rowid DESC", (sid,)):
                batch = json.loads(row[0])
                del batch["rows"]
                summaries.append(batch)
            return dict(stationId=sid, items=summaries)
        if len(tail) == 1:
            return _get(db, sid, "imports", tail[0])
    if method == "POST" and tail in (["preview"], ["confirm"]):
        check(role == "operator", 403, "仅运行员可导入工器具")
        confirm = tail == ["confirm"]
        fields = {"csv", "version"} if confirm else {"csv"}
        check(isinstance(body, dict) and body.keys() == fields, 400, "请按样表预检后再确认")
        if confirm:
            check(isinstance(body["version"], str) and re.fullmatch("[a-f0-9]{64}", body["version"]),
                  400, "请先完成整批预检")
        report, tools = _inspect(db, sid, body["csv"], at)
        if not confirm:
            return report
        check(report["version"] == body["version"], 409, "文件或本站台账已变化，未入库，请重新预检")
        return _confirm(db, sid, at, report, tools)
    raise Problem(404, "导入资源不存在")
