"""不安全事件与工器具 CSV 导入。预检不落库，确认时在写事务内重验整批。"""
import csv
import hashlib
import io
import json
import re
from uuid import uuid4

from domain import Problem, check
from . import _event, _get, _save, _tool


TOOL_HEADER = ("项目部", "名称", "编号", "规格型号", "出厂编号", "存放位置",
               "台账状态", "检验周期（月）", "上次校验日期", "备注")
TOOL_FIELDS = ("project", "name", "code", "model", "serialNumber", "location",
               "status", "cycleMonths", "lastCheckDate", "remarks")
STATUSES = {"在库": "stored", "送检": "testing", "报废": "retired"}
EVENT_HEADER = ("项目部", "事件类型", "发生时间", "事件描述")
EVENT_FIELDS = ("project", "type", "occurredAt", "description")
EVENT_CODES = {"人身": "person", "设备": "equipment", "火灾": "fire",
               "环境": "environment", "未遂": "nearMiss", "其他": "other"}
MAX_ROWS = 100
MAX_BYTES = 24 * 1024


def _template(events):
    output = io.StringIO(newline="")
    writer = csv.writer(output)
    if events:
        name = "不安全事件虚构样表.csv"
        writer.writerow(EVENT_HEADER)
        writer.writerow(("示例一部（虚构）", "设备", "2026-11-23 08:15", "资料柜标签褪色（虚构）"))
        writer.writerow(("示例一部（虚构）", "环境", "2026-11-24 09:30", "档案室墙角有水迹（虚构）"))
    else:
        name = "工器具虚构样表.csv"
        writer.writerow(TOOL_HEADER)
        writer.writerow(("示例一部（虚构）", "护目镜（虚构）", "SAMPLE-01", "样例甲", "X-01",
                         "示例柜一", "在库", 6, "2026-05-31", "虚构导入样例"))
        writer.writerow(("示例一部（虚构）", "面罩（虚构）", "SAMPLE-02", "样例乙", "",
                         "示例柜二", "送检", 12, "", "虚构导入样例"))
    return (name, "text/csv", "\ufeff" + output.getvalue())


def _read_csv(text, *headers):
    reader = csv.reader(io.StringIO(text.removeprefix("\ufeff"), newline=""), strict=True)
    rows = []
    line = 1
    try:
        header = tuple(next(reader, ()))
        check(header in headers, 400, "首行表头不符，请按虚构样表的列名和顺序填写")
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
    return rows, len(header)


def _inspect_tools(db, sid, rows, at):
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
        data = dict(zip(TOOL_FIELDS, cells))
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
        if len(cells) != len(TOOL_HEADER):
            errors.append(f"应有 {len(TOOL_HEADER)} 列，实际 {len(cells)} 列")
        else:
            data["status"] = STATUSES.get(data["status"], "")
            months = data["cycleMonths"]
            data["cycleMonths"] = int(months) if re.fullmatch("[0-9]{1,3}", months) else None
            data["lastCheckDate"] = data["lastCheckDate"] or None
            try:
                check(data["status"], 400, "台账状态须为在库、送检或报废")
                tool = _tool(sid, uuid4().hex, data, at)
                row.update({k: tool[k] for k in (*TOOL_FIELDS, "nextCheckDate")})
                if not errors:
                    tools.append(tool)
            except Problem as exc:
                errors.append(str(exc))
        report.append(row)
    return report, tools, duplicates


def _event_key(event):
    # 事件没有业务编号。按登记时规范化的四个字段比对，后续状态变化不影响查重。
    return tuple(event[key] for key in EVENT_FIELDS)


def _inspect_events(db, sid, rows, at, columns):
    report, parsed = [], []
    lines = {}
    for line, cells in rows:
        data = dict(zip(EVENT_FIELDS, cells))
        row = dict(line=line, project=data.get("project", ""), typeLabel=data.get("type", ""),
                   occurredAt=data.get("occurredAt", ""), description=data.get("description", ""),
                   errors=[])
        report.append(row)
        if len(cells) != columns:
            row["errors"].append(f"应有 {columns} 列，实际 {len(cells)} 列")
            continue
        if columns > len(EVENT_HEADER) and cells[-1]:
            row["foundAt"] = cells[-1]
            data["foundAt"] = cells[-1].replace(" ", "T", 1)
        try:
            check(data["type"] in EVENT_CODES, 400, "事件类型须为" + "、".join(EVENT_CODES))
            data["type"] = EVENT_CODES[data["type"]]
            data["occurredAt"] = data["occurredAt"].replace(" ", "T", 1)
            event = _event(sid, uuid4().hex, data, at)
        except Problem as exc:
            row["errors"].append(str(exc))
            continue
        row.update(type=event["type"], occurredAt=event["occurredAt"], status=event["status"])
        if "foundAt" in event:
            row["foundAt"] = event["foundAt"]
        key = _event_key(event)
        lines.setdefault(key, []).append(line)
        parsed.append((row, event, key))

    existing = set()
    if parsed:
        for record in db.execute("SELECT data FROM equipment_records WHERE station=? AND kind='events'", (sid,)):
            key = _event_key(json.loads(record[0]))
            if key in lines:
                existing.add(key)
    events = []
    for row, event, key in parsed:
        matches = lines[key]
        if len(matches) > 1:
            other = matches[1] if matches[0] == row["line"] else matches[0]
            row["errors"].append(f"与第 {other} 行事件重复")
        if key in existing:
            row["errors"].append("本站已登记相同事件")
        if not row["errors"]:
            events.append(event)
    return report, events, len(parsed) - len(events)


def _inspect(db, sid, text, at, events):
    check(isinstance(text, str) and text.strip(), 400, "请选择非空 CSV 文件")
    try:
        content = text.encode("utf-8")
    except UnicodeError:
        raise Problem(400, "请使用 UTF-8 编码的 CSV 文件") from None
    check(len(content) <= MAX_BYTES, 400, "CSV 文件不能超过 24 KiB")
    if events:
        rows, columns = _read_csv(text, EVENT_HEADER, EVENT_HEADER + ("发现时间",))
        report, records, duplicates = _inspect_events(db, sid, rows, at, columns)
    else:
        rows, _ = _read_csv(text, TOOL_HEADER)
        report, records, duplicates = _inspect_tools(db, sid, rows, at)
    # 保留工器具原版本算法，事件预检另加类别标记。
    version = None
    if len(records) == len(rows):
        scope = b"\0events\0" if events else b"\0"
        version = hashlib.sha256(sid.encode() + scope + content).hexdigest()
    return dict(stationId=sid, total=len(rows), valid=len(records), invalid=len(rows) - len(records),
                duplicates=duplicates, rows=report, version=version), records


def _confirm(db, sid, at, batch_kind, report, records):
    events = batch_kind == "event-imports"
    rows = []
    for row, record in zip(report["rows"], records):
        if events:
            snapshot = {k: record[k] for k in (*EVENT_FIELDS, "status", "completedAt", "version")}
            if "foundAt" in record:
                snapshot["foundAt"] = record["foundAt"]
            rows.append(dict(line=row["line"], eventId=record["id"], **snapshot))
        else:
            rows.append(dict(line=row["line"], toolId=record["id"], **record["history"][0]))
    batch = dict(stationId=sid, id=uuid4().hex, version=1, role="operator", at=at,
                 total=len(rows), imported=len(rows), rows=rows)
    # 外层服务拥有事务。保存点保证调用方捕获异常后也不会留下半批记录。
    db.execute("SAVEPOINT equipment_import")
    try:
        for record in records:
            _save(db, "events" if events else "tools", record, new=True)
        _save(db, batch_kind, batch, new=True)
    except Exception:
        db.execute("ROLLBACK TO equipment_import")
        raise
    finally:
        db.execute("RELEASE equipment_import")
    return batch


def handle_imports(db, method, sid, tail, query, role, body, at):
    check(not query, 400, "导入接口不支持查询参数")
    batch_kind, tail = tail[0], tail[1:]
    events = batch_kind == "event-imports"
    if method == "GET":
        if tail == ["template"]:
            return _template(events)
        if not tail:
            summaries = []
            for row in db.execute("SELECT data FROM equipment_records "
                                  "WHERE station=? AND kind=? ORDER BY rowid DESC", (sid, batch_kind)):
                batch = json.loads(row[0])
                del batch["rows"]
                summaries.append(batch)
            return dict(stationId=sid, items=summaries)
        if len(tail) == 1:
            return _get(db, sid, batch_kind, tail[0])
    if method == "POST" and tail in (["preview"], ["confirm"]):
        check(role == "operator", 403, "仅运行员可导入" + ("不安全事件" if events else "工器具"))
        confirm = tail == ["confirm"]
        fields = {"csv", "version"} if confirm else {"csv"}
        check(isinstance(body, dict) and body.keys() == fields, 400, "请按样表预检后再确认")
        if confirm:
            check(isinstance(body["version"], str) and re.fullmatch("[a-f0-9]{64}", body["version"]),
                  400, "请先完成整批预检")
            if not db.in_transaction:
                db.execute("BEGIN IMMEDIATE")
        report, records = _inspect(db, sid, body["csv"], at, events)
        if not confirm:
            return report
        check(report["version"] == body["version"], 409, "文件或本站台账已变化，未入库，请重新预检")
        return _confirm(db, sid, at, batch_kind, report, records)
    raise Problem(404, "导入资源不存在")
